import {sourceSearchable} from './paths.js';
import {sourceAbortError} from './source-queue.js';

// Leave room for base64url, the original flag and UTF-8 episode IDs.
export const MAX_EPISODE_ID = 300000;
const MAX_SOURCES = 12, BATCH_SIZE = 3, DETAIL_TIMEOUT_MS = 12000;
const fail = (message, statusCode = 400) => Object.assign(new Error(message), {statusCode});
const year = value => String(value ?? '').match(/^(?:19|20)\d{2}$/)?.[0] || '';
const title = value => String(value ?? '').normalize('NFKC').replace(/\s+/gu, '').toLowerCase();

// Stable across client restarts. Neither ID is a capability: the subscription
// and the destination source are checked again when an episode is requested.
const pack = (prefix, fields) => prefix + Buffer.from(JSON.stringify(fields)).toString('base64url');
function unpack(id, prefix, size) {
    if (typeof id === 'string' && id.startsWith(prefix)) {
        try {
            const fields = JSON.parse(Buffer.from(id.slice(prefix.length), 'base64url').toString());
            if (Array.isArray(fields) && fields.length === size && fields.every(v => typeof v === 'string')) return fields;
        } catch { /* Reject malformed or stale client IDs below. */ }
    }
    throw fail('导航条目已失效，请刷新片单后重试');
}

export function navigationCards(result) {
    const cards = list => list.map(item => {
        const name = String(item?.vod_name ?? '').trim();
        return name && name.length <= 200 ? {...item, vod_id: pack('cn1.', [name, year(item.vod_year)])} : item;
    });
    return {...result, ...(Array.isArray(result.list) && {list: cards(result.list)}),
        ...(Array.isArray(result.banner) && {banner: cards(result.banner)})};
}

// A searchable catalog can return the same ID from home and search. Tag the
// search result so opening it goes straight to the script, even after a restart.
const SEARCH_ID = 'cs1.';
export function searchCardId(id) {
    return id.startsWith(SEARCH_ID) ? id.slice(SEARCH_ID.length) : undefined;
}

export function searchCards(result) {
    if (!Array.isArray(result?.list)) return result;
    return {...result, list: result.list.map(item => {
        const id = String(item?.vod_id ?? '');
        return id.trim() ? {...item, vod_id: SEARCH_ID + id} : item;
    })};
}

export function navigationEpisode(store, sub, id) {
    const [source, flag, play] = unpack(id, 'cp1.', 3);
    const instance = store.state.instances.find(item => item.id === source);
    if (!sub.instances.includes(source) || !sourceSearchable(store.state, instance)) throw fail('该线路已停用或不在当前订阅中', 403);
    if (!play.trim() || play.length > 50000) throw fail('剧集无效');
    return {resolved: store.resolve(source), flag, play};
}

function linesFor(instance, vod, includeSource = true) {
    const flags = String(vod.vod_play_from || '').split('$$$');
    return String(vod.vod_play_url || '').split('$$$').flatMap((line, i) => {
        const flag = flags[i] || '';
        const episodes = [];
        for (const raw of line.split('#')) {
            const at = raw.indexOf('$');
            const name = at > 0 ? raw.slice(0, at) : '正片';
            const play = raw.slice(at + 1);
            if (!play.trim() || play.length > 50000) continue;
            const encoded = pack('cp1.', [instance.id, flag, play]);
            if (encoded.length <= MAX_EPISODE_ID) episodes.push(name + '$' + encoded);
        }
        if (!episodes.length) return [];
        const label = includeSource ? instance.name.replace(/\$/g, '＄') + ' · ' + (flag || '线路 ' + (i + 1)) : flag;
        return [{label, episodes: episodes.join('#')}];
    });
}

function withLines(vod, id, lines) {
    return {...vod, vod_id: id, vod_play_from: lines.map(line => line.label).join('$$$'),
        vod_play_url: lines.map(line => line.episodes).join('$$$')};
}

// Clients without native indexs support request /detail on the catalog itself.
// Only resolve the clicked title, in subscription order, never the entire shelf.
export async function navigationDetail(request, store, sub, execute, ids, origin) {
    const candidates = [...new Set(sub.instances)].map(id => store.state.instances.find(item => item.id === id))
        .filter(item => sourceSearchable(store.state, item)).slice(0, MAX_SOURCES);
    const signal = AbortSignal.any([request.sourceSignal, AbortSignal.timeout(DETAIL_TIMEOUT_MS)]);
    const cancelled = new Promise(resolve => signal.addEventListener('abort', resolve, {once: true}));
    const scopedRequest = () => Object.assign(Object.create(request), {activity: {...request.activity}, sourceSignal: signal});
    const list = [];
    for (const id of ids) {
        if (signal.aborted) break;
        const searchId = searchCardId(id);
        if (searchId !== undefined) {
            if (!origin || !sub.instances.includes(origin.instance.id) || !sourceSearchable(store.state, origin.instance))
                throw fail('该源已停用或不在当前订阅中', 403);
            if (!searchId.trim() || searchId.includes(',')) throw fail('影片 ID 无效');
            const result = await execute(scopedRequest(), origin, {ac: 'detail', ids: searchId}, sub);
            if (!Array.isArray(result?.list)) throw fail('源没有返回有效的影片详情', 502);
            for (const vod of result.list) list.push(withLines(vod, id, linesFor(origin.instance, vod, false)));
            continue;
        }
        if (!candidates.length) throw fail('此订阅没有可搜索的播放源', 422);
        const [name, release] = unpack(id, 'cn1.', 2);
        const keyTitle = title(name);
        if (!keyTitle || name.length > 200 || release !== year(release)) throw fail('导航片名或年份无效');
        const matches = vod => title(vod?.vod_name) === keyTitle &&
            (!release || !year(vod.vod_year) || year(vod.vod_year) === release);
        const find = async instance => {
            const scoped = scopedRequest();
            const resolved = store.resolve(instance.id);
            const result = await execute(scoped, resolved, {wd: name, pg: 1}, sub);
            if (!Array.isArray(result?.list) || signal.aborted) return;
            const items = result.list.filter(v => matches(v) && String(v.vod_id ?? '').trim());
            const item = items.find(v => release && year(v.vod_year) === release) || items[0];
            const key = String(item?.vod_id ?? '');
            if (!key || key.length > 10000 || signal.aborted) return;
            const detail = await execute(scoped, resolved, {ac: 'detail', ids: key}, sub);
            if (!Array.isArray(detail?.list) || signal.aborted) return;
            const vod = detail.list.find(matches);
            if (!vod) return;
            const lines = linesFor(instance, vod);
            if (lines.length) return {vod, lines};
        };
        // Limit fan-out and keep completed results even when a peer times out.
        const hits = [];
        for (let i = 0; i < candidates.length && !hits.length && !signal.aborted; i += BATCH_SIZE) {
            const batch = candidates.slice(i, i + BATCH_SIZE).map(async (instance, position) => {
                const hit = await find(instance);
                if (hit && !signal.aborted) hits[position] = hit;
            });
            await Promise.race([Promise.allSettled(batch), cancelled]);
        }
        if (request.sourceSignal.aborted) throw sourceAbortError(request.sourceSignal);
        const lines = hits.flatMap(hit => hit.lines);
        if (!lines.length) continue;
        const {vod} = hits.find(Boolean);
        list.push({...withLines(vod, id, lines), vod_name: name, vod_year: release || vod.vod_year});
    }
    if (!list.length && signal.aborted) throw sourceAbortError(signal);
    if (!list.length) throw fail('当前订阅未找到匹配的播放线路，请按片名搜索或切换源', 422);
    return {list};
}
