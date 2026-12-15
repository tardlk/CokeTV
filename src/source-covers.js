import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {LRUCache} from 'lru-cache';
import {guardedHttp} from './outbound.js';
import {sourceAvailable} from './paths.js';
import {createFallbackPosters} from './poster-image.js';

const digest = value => createHash('sha256').update(String(value)).digest('hex');
const fail = (message, statusCode = 403) => Object.assign(new Error(message), {statusCode});
const UA = 'Mozilla/5.0';
// The web UI recognizes the pixel image and renders its own title card.
const PLACEHOLDER = {type: 'image/png', bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')};
const DEFERRED = {...PLACEHOLDER};
const missingImage = image => image === DEFERRED || image === PLACEHOLDER;
const cleanUrl = value => {
    try { if (typeof value !== 'string' || value.length > 8192) return ''; const u = new URL(value); return ['http:','https:'].includes(u.protocol) && !u.username && !u.password ? u.href : ''; }
    catch { return ''; }
};
function imageLocation(pic) {
    const [url, referer] = String(pic || '').split('@Referer=');
    return {url: cleanUrl(url), ...(cleanUrl(referer) ? {referer: cleanUrl(referer)} : {})};
}
export function coverDescriptor(item) {
    if (typeof item?.vod_pic_fallback !== 'string' || !item.vod_pic_fallback.trim() || item.vod_pic_fallback.length > 1000) return null;
    if (typeof item.vod_name !== 'string' || item.vod_name.length > 500 || String(item.vod_id ?? '').length > 1000) return null;
    if (String(item.vod_year || '').length > 32) return null;
    return {id: String(item.vod_id ?? ''), name: item.vod_name, year: String(item.vod_year || ''),
        ref: item.vod_pic_fallback, ...imageLocation(item.vod_pic)};
}
export function rasterType(bytes) {
    const b = Buffer.from(bytes);
    if (b.length >= 10 && b.subarray(0,3).toString('hex') === 'ffd8ff') return 'image/jpeg';
    if (b.length >= 24 && b.subarray(0,8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
    if (b.length >= 13 && /^GIF8[79]a/.test(b.subarray(0,6).toString())) return 'image/gif';
    if (b.length >= 16 && b.subarray(0,4).toString() === 'RIFF' && b.subarray(8,12).toString() === 'WEBP') return 'image/webp';
    return '';
}
const fileHash = file => { try { return digest(readFileSync(file)); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };

// All caches are bounded and process-local. Catalog queries only mint an opaque
// descriptor; no image/metadata request happens until a client asks for its cover.
export function createSourceCovers({store, runner, playback, contextFor, guard, catalogGuard = guard, request = guardedHttp, now = Date.now,
    budgetMs = 8000, imageTimeout = 1500, primaryTimeout = 1200, catalogTimeout = 2500, maxJobs = 8, maxPending = 64,
    maxImageBytes = 2 * 1024 * 1024, maxBytes = 32 * 1024 * 1024, maxEntries = 512} = {}) {
    const images = new LRUCache({max: maxEntries, maxSize: maxBytes, sizeCalculation: v => v.bytes.length, ttl: 3600000});
    const choices = new LRUCache({max: 1024, ttl: 7 * 86400000});
    const failures = new LRUCache({max: 2048, ttl: 5 * 60000});
    const fallbackPoster = createFallbackPosters();
    const pending = new Map(), controllers = new Set(), queue = [];
    let active = 0, closed = false;
    const scope = resolved => digest(JSON.stringify([resolved.instance.id, resolved.instance.params,
        fileHash(resolved.file), fileHash(store.sourceEnvPath(resolved.instance.id)), fileHash(path.join(store.runtime, 'config/env.json'))]));
    const resolve = source => {
        if (!store.state.instances.some(i => i.id === source && sourceAvailable(store.state, i))) throw fail('封面所属源已停用或删除');
        return store.resolve(source);
    };
    const subScope = sub => sub ? {id: sub.id, hash: digest(sub.token)} : undefined;
    const authorize = payload => {
        const resolved = resolve(payload.source);
        if (payload.scope !== scope(resolved)) throw fail('封面信息已更新，请刷新目录');
        if (payload.subscription && !store.state.subscriptions.some(s => s.id === payload.subscription.id && s.enabled &&
            s.instances.includes(payload.source) && digest(s.token) === payload.subscription.hash)) throw fail('封面订阅已失效');
        return resolved;
    };
    const enter = signal => new Promise((yes, no) => {
        const job = {yes, no, signal};
        job.abort = () => {const i = queue.indexOf(job); if (i >= 0) queue.splice(i,1); no(signal.reason);};
        if (signal.aborted) return no(signal.reason);
        if (active < maxJobs) {active++; return yes();}
        queue.push(job); signal.addEventListener('abort', job.abort, {once:true});
    });
    const leave = () => {
        active--;
        const job = queue.shift();
        if (job) {job.signal.removeEventListener('abort',job.abort); active++; job.yes();}
    };
    const untilAborted = async (load, signal) => {
        signal.throwIfAborted();
        let rejectAbort;
        const aborted = new Promise((_, reject) => {rejectAbort = () => reject(signal.reason); signal.addEventListener('abort',rejectAbort,{once:true});});
        try {return await Promise.race([Promise.resolve().then(() => {signal.throwIfAborted(); return load(signal);}),aborted]);}
        finally {signal.removeEventListener('abort',rejectAbort);}
    };
    const bounded = async (load, ms, parent) => {
        const controller = new AbortController(), signal = AbortSignal.any([parent,controller.signal]);
        const timer = setTimeout(() => controller.abort(new DOMException('封面请求超时','TimeoutError')),Math.max(1,ms));
        try {return await untilAborted(load,signal);}
        finally {clearTimeout(timer);}
    };
    const fetchImage = async (candidate, ms, signal, scopeKey, check = guard) => {
        const url = cleanUrl(candidate.url);
        if (!url) return null;
        const headers = {'User-Agent':UA, ...(cleanUrl(candidate.referer) ? {Referer:cleanUrl(candidate.referer)} : {})};
        const key = digest(JSON.stringify([scopeKey,url,headers]));
        if (failures.has(key)) return null;
        try {
            const value = await bounded(async child => {
                const response = await request({url, headers, responseType:'arraybuffer', timeout:ms, signal:child, maxRedirects:3, maxContentLength:maxImageBytes},check);
                const bytes = Buffer.from(response.data || []), type = rasterType(bytes);
                if (response.status !== 200 || !bytes.length || bytes.length > maxImageBytes || !type) throw new Error('封面不是有效图片');
                return {bytes,type};
            },ms,signal);
            failures.delete(key); return value;
        } catch {if (!signal.aborted) failures.set(key,true); return null;}
    };
    const load = async (requestContext, resolved, descriptor, key, scopeKey, signal) => {
        const started = now(); let result, outcome = 'placeholder', deferred = false;
        const cachedChoice = choices.get(key);
        const first = cachedChoice || {url:descriptor.url,referer:descriptor.referer};
        // Only a stored, ordinary Emby original uses the catalog's existing
        // egress policy. Public tickets and script candidates always use guard.
        result = descriptor.catalogOriginal ? await fetchImage(first,catalogTimeout,signal,scopeKey,catalogGuard)
            : await fetchImage(first,primaryTimeout,signal,scopeKey);
        if (result) outcome = cachedChoice ? 'fallback' : 'primary';
        else if (descriptor.ref) {
            choices.delete(key);
            // The source action only returns candidates. HTTP verification stays
            // outside its serial worker. Runner limits execution after the job
            // starts; the overall cover deadline also limits time in its queue.
            let candidates = [];
            try {
                const response = await untilAborted(child => runner.run({engine:resolved.script.engine,file:resolved.file,instanceId:resolved.instance.id},
                    {ac:'action',action:'imageCandidates',value:JSON.stringify({id:descriptor.ref,name:descriptor.name,year:descriptor.year})},
                    {...contextFor(requestContext,resolved.instance,resolved.script),signal:child,coverLookup:true}),signal);
                const data = typeof response === 'string' ? JSON.parse(response) : response;
                const seen = new Set([first.url]);
                candidates = (Array.isArray(data?.candidates) ? data.candidates : []).slice(0,12).flatMap(v => {
                    const url = cleanUrl(v?.url); if (!url || seen.has(url)) return []; seen.add(url);
                    return [{url,...(cleanUrl(v.referer) ? {referer:cleanUrl(v.referer)} : {})}];
                }).slice(0,6);
            } catch {deferred = true;}
            let cursor = 0, winner;
            const stop = new AbortController(), candidateSignal = AbortSignal.any([signal,stop.signal]);
            const worker = async () => {
                while (!candidateSignal.aborted && cursor < candidates.length) {
                    const candidate = candidates[cursor++];
                    const image = await fetchImage(candidate,imageTimeout,candidateSignal,scopeKey);
                    if (image && !winner) {winner={candidate,image}; stop.abort();}
                }
            };
            await Promise.all([worker(),worker()]);
            if (winner) {result=winner.image; choices.set(key,winner.candidate); outcome='fallback';}
        }
        if (!result && (deferred || signal.aborted)) outcome = 'deferred';
        const image = result || (outcome === 'deferred' ? DEFERRED : PLACEHOLDER);
        if (!signal.aborted && !closed) images.set(key,image,{ttl:result ? 3600000 : image === DEFERRED ? 3000 : 60000});
        runner.log({source:resolved.instance.id,category:'image',event:'cover.resolve',outcome,durationMs:now()-started,
            message:`封面${outcome==='primary'?'原图':outcome==='fallback'?'回退成功':outcome==='deferred'?'暂未完成':'暂无可用图片'} · ${now()-started} ms`});
        return image;
    };
    const get = async (requestContext, resolved, descriptor, scopeKey) => {
        const key = digest(JSON.stringify([scopeKey,descriptor,requestContext.protocol,requestContext.headers?.host]));
        const cached = images.get(key); if (cached) return cached;
        if (pending.has(key)) return pending.get(key);
        if (closed || pending.size >= maxPending) return DEFERRED;
        const controller = new AbortController(); controllers.add(controller);
        const timer = setTimeout(() => controller.abort(new DOMException('封面总预算结束','TimeoutError')),budgetMs);
        const task = (async () => {
            let entered = false;
            try {await enter(controller.signal); entered = true; return await load(requestContext,resolved,descriptor,key,scopeKey,controller.signal);}
            catch {return DEFERRED;}
            finally {if (entered) leave(); clearTimeout(timer); controllers.delete(controller); pending.delete(key);}
        })();
        pending.set(key,task); return task;
    };
    const send = (reply, image, output = image) => {
        const maxAge = image === DEFERRED ? 3 : missingImage(image) ? 60 : 3600;
        return reply.header('Cache-Control',`private, max-age=${maxAge}`)
            .header('X-Content-Type-Options','nosniff').header('Content-Security-Policy',"default-src 'none'").type(output.type).send(output.bytes);
    };
    return {
        url(resolved,item,base,subscription,webCover = false) {
            const descriptor = coverDescriptor(item); if (!descriptor) return '';
            if (!webCover && ['string', 'number'].includes(typeof item.vod_remarks)) descriptor.remark = String(item.vod_remarks).slice(0, 160);
            const token = playback.createCover(resolved.instance.id,descriptor,scope(resolved),subScope(subscription),webCover);
            return `${base}/watch/covers/${token}`;
        },
        async serve(request,reply) {
            const payload = playback.get(request.params.ticket);
            if (!payload || payload.kind !== 'cover') throw fail('封面链接已过期，请刷新目录');
            const resolved = authorize(payload);
            const {remark, ...descriptor} = payload.descriptor;
            const image = await get(request,resolved,descriptor,payload.scope);
            const output = !payload.webCover && missingImage(image) ? await fallbackPoster({...descriptor, remark}) : image;
            authorize(payload); return send(reply,image,output);
        },
        async serveItem(request,reply,resolved,item) {
            const descriptor = coverDescriptor(item) || {
                name:item.vod_name, year:item.vod_year, catalogOriginal:!item.vod_pic_fallback, ...imageLocation(item.vod_pic),
            };
            const before = scope(resolved);
            // No source action for ordinary URLs. Separate their cache from
            // externally issued tickets even when the upstream URL is identical.
            const image = descriptor.ref || descriptor.url
                ? await get(request,resolved,descriptor,descriptor.ref ? before : 'catalog:'+before)
                : PLACEHOLDER;
            const output = missingImage(image) ? await fallbackPoster(descriptor) : image;
            if (scope(resolve(resolved.instance.id)) !== before) throw fail('封面信息已更新，请刷新目录');
            return send(reply,image,output);
        },
        close() {closed=true; for (const c of controllers) c.abort(); images.clear(); choices.clear(); failures.clear();},
    };
}
