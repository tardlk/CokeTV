import {SOURCE_TIMEOUT} from './runtime-defaults.js';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import formbody from '@fastify/formbody';
import staticPlugin from '@fastify/static';
import compress from '@fastify/compress';
import fs from 'fs/promises';
import {createReadStream} from 'fs';
import {PassThrough} from 'node:stream';
import path from 'path';
import net from 'net';
import {pathToFileURL} from 'url';
import {randomBytes} from 'crypto';
import dotenv from 'dotenv';
import {Store, token} from './store.js';
import {Runner} from './runner.js';
import {ROOT, ENGINE_DIRS, EXTENSIONS, sourceAvailable, watchHomeSourceId, inside, validFilename} from './paths.js';
import {createAuth} from './auth.js';
import {buildSubscription, authorizedSubscription, uniqueSubscriptionByToken} from './subscriptions.js';
import {buildContext} from './context.js';
import {localToken, rewritePlaylist, streamMedia} from './media.js';
import {syntaxCheck, importBundle} from './sources.js';
import {sourceTemplate} from './source-templates.js';
import {createPlaybackSessions, playbackUrl, playbackHeaders, mediaType, childEgress, createChildMint} from './playback.js';
import {assertTargetAllowed} from './ssrf.js';
import {guardedHttp, httpResponseLimit} from './outbound.js';
import {decodeMediaTarget, decodeMediaHeaders, unwrapMediaProxy} from './media-params.js';
import {registerCatSubscriptions} from './cat-subscriptions.js';
import {NetdiskService} from './netdisk/service.js';
import {createContent} from './content.js';
import {registerEmby} from './emby/index.js';
import {checkUnsafeRequestOrigin, requestOrigin} from './origin.js';
import {VERSION} from './version.js';
import {createLogSink, inTestRunner, redactLogMessage} from './logging.js';
import {Backups} from './backups.js';
import {createActivityLog} from './activity.js';
import {sourceOperation} from './source-operation.js';
import {listenApp} from './listen.js';
import {createSourceExecutor} from './home-cache.js';
import {createHotBanner} from './hot-banner.js';
import {sourceAbortError, sourceRequestSignals} from './source-queue.js';
import {createSourceCovers} from './source-covers.js';
import {sourceImages} from './source-images.js';

dotenv.config();
const fail = (message, statusCode = 400) => Object.assign(new Error(message), {statusCode});
const checkString = (value, max = 200) => typeof value === 'string' && value.trim() && value.length <= max;
function validateEnvironment(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw fail('环境变量须为键值对象');
    if (Object.keys(values).length > 100 || JSON.stringify(values).length > 100000) throw fail('源环境变量超过限制');
    for (const [key, value] of Object.entries(values)) {
        if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) throw fail(`变量名无效：${key}`);
        if (!['string', 'number', 'boolean', 'object'].includes(typeof value) || value === null) throw fail(`变量值无效：${key}`);
    }
}

export async function createApp({directory, netdiskRequest, guangyaRequest, bannerRequest, coverRequest} = {}) {
    const store = await new Store(directory).init();
    // Tests keep only the in-memory ring unless they opt in with LOG_FILE:
    // asynchronous file writes race temp-directory cleanup and add no coverage
    // beyond tests/logging.test.js.
    const logFile = process.env.LOG_FILE === '0' ? false
        : process.env.LOG_FILE !== undefined ? process.env.LOG_FILE
        : inTestRunner() ? false : undefined;
    const logSink = createLogSink({
        directory: store.directory,
        file: logFile,
        maxBytes: Number(process.env.LOG_MAX_BYTES) || undefined,
        keep: Number(process.env.LOG_KEEP) || undefined,
        stdout: process.env.LOG_STDOUT === '0' ? false : undefined,
    });
    const runner = new Runner(store, {sink: logSink});
    const activity = createActivityLog(entry => runner.log(entry));
    runner.activity = activity;
    const backups = new Backups(store.directory, {
        keep: Number(process.env.BACKUP_KEEP) || 7,
        intervalMs: (Number(process.env.BACKUP_INTERVAL_HOURS) || 24) * 3600000,
        onLog: entry => runner.log(entry),
    });
    await backups.start();
    const auth = await createAuth(store);
    const netdisk = await NetdiskService.create(store.directory, netdiskRequest, guangyaRequest, record => runner.log(record));
    const executor = createSourceExecutor({store, runner, netdisk});
    const playback = createPlaybackSessions();
    // 派生票据（HLS 子清单/KEY/MAP/分片、源代理目标）只能继承父票据的 egress，
    // 永不提升：公开票据派生出的所有子能力仍是 public。
    const proxyMint = (headers, scope = {}) => createChildMint(playback, headers, scope);
    let catSubscriptions;
    const app = Fastify({logger: false, bodyLimit: 8 * 1024 * 1024, trustProxy: process.env.TRUST_PROXY === '1', routerOptions: {maxParamLength: 4096}});
    sourceRequestSignals(app);
    activity.hooks(app, request => request.headers['x-drpy-runtime'] === runner.internalKey);
    app.decorate('activity', activity);
    await app.register(formbody);
    await app.register(multipart, {limits: {fileSize: 16 * 1024 * 1024, files: 1}});
    // JSON/HTML/CSS/JS only; media streams have non-compressible content types
    // and are passed through untouched.
    await app.register(compress, {global: true, threshold: 1024, encodings: ['br', 'gzip']});
    app.decorate('store', store); app.decorate('runner', runner);
    app.decorate('netdisk', netdisk);
    app.decorate('backups', backups);
    app.setErrorHandler((error, request, reply) => {
        const status = error.statusCode || 500;
        runner.log({level: status >= 500 ? 'error' : 'warn', source: 'http', message: error.message,
            method: request.method, route: request.routeOptions?.url || '', status});
        reply.code(error.statusCode || 500).send({error: error.message, ...(error.importCode ? {code: error.importCode} : {})});
    });
    // 限流与鉴权失败计数。阈值可用 RATE_LIMIT_PER_MINUTE / ADMIN_AUTH_FAIL_PER_MINUTE 调整。
    // 注意：TRUST_PROXY=1 时 request.ip 取自 X-Forwarded-For，需确保前置反代可信且会覆写该头，
    // 否则攻击者可伪造 IP 绕过限流。
    const rateBuckets = new Map();
    const rateLimitPerMinute = Number(process.env.RATE_LIMIT_PER_MINUTE) || 1200;
    const adminFailLimit = Number(process.env.ADMIN_AUTH_FAIL_PER_MINUTE) || 20;
    const allowRequest = (key, max = rateLimitPerMinute) => {
        const now = Date.now();
        const bucket = rateBuckets.get(key);
        if (!bucket || now - bucket.start >= 60000) { rateBuckets.set(key, {start: now, count: 1}); return true; }
        bucket.count += 1;
        return bucket.count <= max;
    };
    const adminFailures = new Map();
    const adminFailureCount = key => {
        const bucket = adminFailures.get(key);
        return bucket && Date.now() - bucket.start < 60000 ? bucket.count : 0;
    };
    const recordAdminFailure = key => {
        const now = Date.now();
        const bucket = adminFailures.get(key);
        if (!bucket || now - bucket.start >= 60000) adminFailures.set(key, {start: now, count: 1});
        else bucket.count += 1;
        if (adminFailures.size > 20000) adminFailures.clear();
    };
    // 鉴权必须基于「匹配到的路由模式」，不能用原始请求 URL：Fastify 用解码后的路径
    // 做路由匹配，而 request.url 保留百分号编码与 absolute-form 形态，二者不一致会
    // 产生 `/ %61 dmin/state`、`GET http://host/admin/state` 等绕过路径（曾导致未授权 RCE）。
    // 注意 `/admin`（SPA 外壳，不带斜杠）刻意保持公开：管理页面本身要先加载出登录框。
    const ADMIN_ROUTES = /^\/admin\//;
    app.addHook('preHandler', async (request, reply) => {
        const route = request.routeOptions?.url || '';
        if (!ADMIN_ROUTES.test(route)) return;
        // 所有 /admin/* 的非安全方法统一做跨站来源校验（netdisk/emby 不再各自实现）。
        // 首次 setup 也覆盖：避免设密页被跨站自动提交，但不改变 first-writer 初始化模型。
        checkUnsafeRequestOrigin(request);
        if (route === '/admin/access/setup') return;
        const ip = request.ip || request.raw?.socket?.remoteAddress || 'local';
        // /admin/* 一并限流：密码校验（scrypt）再便宜也不该被未鉴权请求无限触发。
        if (!allowRequest(`admin:${ip}`)) return reply.code(429).send({error: '管理接口请求过于频繁，请稍后再试'});
        if (adminFailureCount(`adminfail:${ip}`) >= adminFailLimit) return reply.code(429).send({error: '访问密码尝试过于频繁，请稍后再试'});
        await auth.guard(request, reply);
        // 只在真正鉴权失败时计数，正常登录不受影响。
        if (reply.statusCode === 401) recordAdminFailure(`adminfail:${ip}`);
    });
    app.get('/access/status', async () => ({requiresSetup: auth.needsSetup()}));
    app.post('/admin/access/setup', async request => auth.setup(request));
    app.addHook('onClose', async () => { backups.close(); runner.close(); executor.close(); activity.close(); await logSink.flush(); });
    netdisk.register(app);
    const baseUrl = requestOrigin;
    const contextFor = (request, instance, script, extra) => ({...buildContext(baseUrl(request), instance, script, extra), signal: request.sourceSignal, activity: activity.bind(request, instance), sourceEnvPath: store.state.instances.some(s => s.id === instance.id) ? store.sourceEnvPath(instance.id) : null, localPort: app.server.address()?.port || Number(process.env.PORT) || 54058});
    // 默认出口取最严的 publicTargetGuard：任何忘记显式传 guard 的调用点都必须
    // 退化为公开出口，而不是悄悄获得 trusted。可信调用点显式传 trustedTargetGuard。
    const serveMedia = async (request, reply, target, headers, suppliedToken, mint, wrapUrl, guard = publicTargetGuard) => {
        const base = baseUrl(request);
        const parsed = new URL(target);
        const ownPort = app.server.address()?.port || Number(process.env.PORT) || 54058;
        const own = parsed.origin === new URL(base).origin || (['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) && Number(parsed.port) === ownPort);
        if (own) {
            const originalHost = parsed.host;
            // Native media loops back behind the proxy: remove the external mount.
            const mount = new URL(base).pathname.replace(/\/$/, '');
            if (wrapUrl && mount && parsed.pathname.startsWith(mount + '/')) parsed.pathname = parsed.pathname.slice(mount.length);
            if (suppliedToken) parsed.searchParams.set('token', suppliedToken);
            parsed.protocol = 'http:'; parsed.host = `127.0.0.1:${ownPort}`;
            headers = {...headers, host: originalHost};
            if (await auth.isAdmin(request)) headers.authorization = request.headers.authorization;
            if (request.headers['x-drpy-runtime'] === runner.internalKey) headers['x-drpy-runtime'] = runner.internalKey;
        }
        return streamMedia(parsed.href, headers, request, reply, {base, token: suppliedToken, mint, wrapUrl, guard});
    };
    // 代理出口 SSRF 策略：永久拒绝云元数据；内网/回环可按设置开关；可选白名单。
    const selfOrigins = () => {
        const port = app.server.address()?.port || Number(process.env.PORT) || 54058;
        return [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`];
    };
    // 出口分两类，权限边界不同（详见 SECURITY.md「出站信任边界」）：
    //  trustedTargetGuard —— 管理员、内部源运行时，以及服务端已绑定 URL 的能力票据。
    //    这些调用方本就有管理/源执行权限，按 allowPrivateTargets 决定能否访问 LAN，
    //    保持家庭 NAS 与现有源（网盘在内网）的兼容。
    const trustedTargetGuard = url => assertTargetAllowed(url, {
        allowPrivate: store.state.settings.allowPrivateTargets !== false,
        allowlist: store.state.settings.targetAllowlist || [],
        selfOrigins: selfOrigins(),
    });
    //  subscriptionTargetGuard —— 仅持有订阅 Token 且由调用方自行指定目标 URL。
    //    无论 allowPrivateTargets 如何，都不得访问任意私网/回环/链路本地地址；
    //    只豁免 CokeTV 自身精确 origin，用于既有的「订阅 → 自己的 /proxy/…」代理链
    //    （下游仍会再校验该 source 是否属于本订阅）。不许 127.0.0.1:其他端口。
    const subscriptionTargetGuard = url => assertTargetAllowed(url, {
        allowPrivate: false,
        allowlist: store.state.settings.targetAllowlist || [],
        selfOrigins: selfOrigins(),
    });
    //  publicTargetGuard —— 匿名 /watch 播放流程铸造的能力票据（含其派生的 HLS
    //    子清单/KEY/MAP/分片与源代理票据）使用它。无论 allowPrivateTargets 如何，
    //    一律不得访问私网/回环/链路本地；targetAllowlist 也**刻意不参与**——
    //    白名单只服务可信出口，不能把公开票据重新放行到内网。仅豁免 CokeTV 自身
    //    精确 origin，用于保留「能力票 → 自己的 /proxy/…」这条兼容链路（下游仍会
    //    按票据的 source 再校验）。metadata/link-local 的永久硬拦在其之前。
    const publicTargetGuard = url => assertTargetAllowed(url, {
        allowPrivate: false,
        allowlist: [],
        selfOrigins: selfOrigins(),
    });
    // 按**真实调用方身份**推导出口权限。身份对象统一为：
    //   {kind:'admin'} | {kind:'runtime'} | {kind:'ticket', ...票据} | {kind:'subscription', token}
    // 严禁「拿不到票据就推断为可信」——那正是匿名/订阅调用链被升级成 trusted 的根因。
    const egressForCaller = info => {
        if (info?.kind === 'admin' || info?.kind === 'runtime') return 'trusted';
        if (info?.kind === 'subscription') return 'subscription';
        if (info?.kind === 'ticket') return childEgress(info);
        return 'public';
    };
    // 三态 → guard 的显式映射。非法/缺省一律降级到 publicTargetGuard。
    const guardForEgress = egress => {
        if (egress === 'trusted') return trustedTargetGuard;
        if (egress === 'subscription') return subscriptionTargetGuard;
        return publicTargetGuard;
    };
    const guardFor = info => guardForEgress(egressForCaller(info));
    // 把调用方身份固化成显式 egress 后再交给 proxyMint，让派生票据继承同一权限。
    const scopeFor = info => ({...info, egress: egressForCaller(info)});
    // 兼容别名：Emby / 猫影视等由服务端绑定 URL 的可信媒体会话统一按可信出口处理
    // （本轮不改动其既有出口策略，见 SECURITY.md「出站信任边界」）。
    const targetGuard = trustedTargetGuard;
    // 调用方提供的出站请求头白名单：禁止改写 Host/Cookie/Authorization/转发头，
    // 否则 /mediaProxy 会变成「带自定义请求头的开放代理」。源能力票据绑定的头不受此限。
    const BLOCKED_PROXY_HEADERS = new Set(['host', 'cookie', 'authorization', 'proxy-authorization', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-drpy-runtime', 'connection', 'content-length', 'transfer-encoding']);
    const safeProxyHeaders = value => Object.fromEntries(Object.entries(playbackHeaders(value)).filter(([key]) => !BLOCKED_PROXY_HEADERS.has(key.toLowerCase())));
    // 「源返回」的头发往上游时用 playbackHeaders 的同口径净化：只屏蔽
    // host/x-drpy-runtime/connection/content-length 与换行，**保留 Cookie/Authorization**——
    // 站点登录媒体拉流普遍依赖它们。只有调用方传入的头才用上面的 safeProxyHeaders。
    const sanitizeSourceHeaders = value => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
        return playbackHeaders(value);
    };
    // 源执行 / 源代理入口的统一身份对象。必须显式区分调用方种类，
    // 否则下游无法判断该用哪一种出口（订阅绝不能被当成可信）。
    const authorize = async (request, id) => {
        if (request.headers['x-drpy-runtime'] === runner.internalKey) return {kind: 'runtime'};
        if (await auth.isAdmin(request)) return {kind: 'admin'};
        const ticket = playback.allows(request, id) ? playback.get(request.query.token) : null;
        // 票据展开在前：kind:'ticket' 必须覆盖票据payload 自带的 'proxy'/'media'。
        if (ticket) return {...ticket, kind: 'ticket', token: request.query.token, headers: ticket.headers || {}};
        const sub = authorizedSubscription(store.state, request.query.token || request.body?.token, id);
        if (!sub) throw fail('订阅访问凭证无效或该源不在订阅中', 403);
        return {kind: 'subscription', subscription: sub, token: sub.token};
    };
    // 需要凭据但无 URL 绑定的服务入口（图片、/http、webdav/ftp 网关）：不接受播放票。
    const authorizeService = async request => {
        if (request.headers['x-drpy-runtime'] === runner.internalKey) return {kind: 'runtime'};
        if (await auth.isAdmin(request)) return {kind: 'admin'};
        const sub = authorizedSubscription(store.state, request.query.token || request.body?.token);
        if (!sub) throw fail('访问凭证无效', 403);
        return {kind: 'subscription', subscription: sub, token: sub.token};
    };
    // 代理出口：管理员/内部运行时、订阅 Token，或一张恰好绑定到该 URL 的代理能力票。
    const authorizeProxy = async (request, target) => {
        const ticket = playback.get(request.query.token);
        if (ticket && ticket.kind === 'proxy' && target && ticket.url === target && netdisk.current(ticket.netdiskRevision) && (!ticket.source || store.state.instances.some(item => item.id === ticket.source && item.enabled))) return {...ticket, kind: 'ticket'};
        if (request.headers['x-drpy-runtime'] === runner.internalKey) return {kind: 'runtime'};
        if (await auth.isAdmin(request)) return {kind: 'admin'};
        const sub = authorizedSubscription(store.state, request.query.token || request.body?.token);
        if (sub) return {kind: 'subscription', token: sub.token};
        throw fail('媒体访问凭证无效或已过期', 403);
    };
    const sourceFor = request => {
        if (request.query.do && request.query.do !== 'dr3') throw fail('只支持 drpy3 源', 422);
        const engine = 'dr3';
        const result = store.resolve(request.params.module, engine);
        if (request.query.extend) {
            const instance = store.state.instances.find(s => s.scriptId === result.script.id && s.enabled && s.params === request.query.extend);
            if (instance) result.instance = instance;
        }
        return result;
    };
    const run = async (request, query, operation = 'api') => {
        const {script, instance, file} = sourceFor(request);
        const sub = await authorize(request, instance.id);
        activity.bind(request, instance, query, sub);
        const env = contextFor(request, instance, script, {token: sub?.token, proxyPath: request.params['*'] || ''});
        const result = await executor.execute({script, instance, file}, query, env, operation);
        if (sourceOperation(query, operation) === 'detail') activity.remember(instance.id, result);
        if (sourceOperation(query, operation) === 'play') {
            let media = result;
            if (typeof media === 'string') { try { media = JSON.parse(media); } catch { media = {url: media}; } }
            let local = false;
            try { local = new URL(media?.url, baseUrl(request)).origin === new URL(baseUrl(request)).origin; } catch {}
            if (typeof media?.url === 'string' && media.url.trim()) activity.playback(request, instance, query, Number(media.parse) === 1 || Number(media.jx) === 1 ? '等待客户端解析' : local ? 'NAS 转发' : '客户端直连');
            else activity.unresolved(request, instance, query);
        }
        const images = sourceImages(result,instance.id,baseUrl(request),playback,
            item => covers.url({script,instance,file},item,baseUrl(request),sub?.kind==='subscription'?sub.subscription:undefined));
        return {result:images, sub, instance, script, env};
    };

    // 安全响应头与公开接口限流（低危收敛 L1/L2）：/health 只回 {ok, version}，
    // 详细运行信息移到需鉴权的 /admin/health。
    app.addHook('onSend', async (request, reply, payload) => {
        reply.header('X-Content-Type-Options', 'nosniff');
        reply.header('Referrer-Policy', 'no-referrer');
        reply.header('X-Frame-Options', 'SAMEORIGIN');
        // 所有 /admin/* 响应统一 no-store：管理响应里含设置、订阅 Token、源 ENV、源参数与日志，
        // 不应依赖浏览器默认缓存策略（此前只覆盖 /admin/netdisk）。
        if (request.routeOptions?.url?.startsWith('/admin')) reply.header('Cache-Control', 'private, no-store');
        return payload;
    });
    const URL_PROXY_ROUTES = ['/unified-proxy/proxy', '/file-proxy/proxy', '/m3u8-proxy/playlist', '/m3u8-proxy/ts', '/m3u8-proxy/proxy'];
    const TICKET_RATE_ROUTES = new Set(['/mediaProxy', '/req/*', ...URL_PROXY_ROUTES]);
    const PUBLIC_RATE_PATHS = /^\/(?:cat\/|tvbox\/|s\/|watch\/|api\/|parse\/|image\/|json\/|webdav\/|ftp\/|mediaProxy$|req\/|m3u8-proxy\/|unified-proxy\/|file-proxy\/|proxy\/|subscription\/|config$|config\/)/;
    app.addHook('onRequest', async (request, reply) => {
        const route = request.routeOptions?.url || '';
        if (!PUBLIC_RATE_PATHS.test(route)) return;
        if (['GET', 'HEAD'].includes(request.method) && ['/cat/:id/:credential/media/:source/:ticket/:file', '/cat/:credential/media/:source/:ticket/:file'].includes(route) && catSubscriptions?.allowsMedia(request)) return;
        // 只豁免 GET/HEAD 媒体转发中绑定当前目标 URL 的 proxy 票据，保留 HLS 分片/key 的余量。
        // media 票据可驱动同源 /proxy/ 执行源逻辑（不绑定 URL），必须照常计入公开限流。
        if (['GET', 'HEAD'].includes(request.method) && TICKET_RATE_ROUTES.has(route)) {
            const ticket = playback.get(request.query.token);
            let target;
            try { target = route === '/req/*' ? decodeMediaTarget(request.params['*']) : decodeMediaTarget(request.query.url); } catch {}
            if (ticket?.kind === 'proxy' && target && ticket.url === target && netdisk.current(ticket.netdiskRevision) && (!ticket.source || store.state.instances.some(item => item.id === ticket.source && item.enabled))) return;
        }
        if (rateBuckets.size > 20000) rateBuckets.clear();
        if (!allowRequest(`public:${request.ip || request.raw?.socket?.remoteAddress || 'local'}`)) reply.code(429).send({error: '请求过于频繁，请稍后再试'});
    });
    app.get('/health', async () => ({ok: true, version: VERSION}));
    app.get('/admin/health', async () => ({ok: true, version: VERSION, memory: process.memoryUsage(), runtime: runner.status(), backups: await backups.status()}));
    app.get('/admin/state', async () => {
        await store.refreshEnvironment();
        return {...store.state, homeSourceId: watchHomeSourceId(store.state), runtime: runner.status()};
    });
    const hotBanner = createHotBanner({request: bannerRequest, onError: () => runner.log({level: 'warn', source: 'homepage', message: '热播轮播暂时不可用，保留有效缓存'})});
    app.get('/watch/banner', async (_request, reply) => {
        const {banner, remainingMs} = await hotBanner.get();
        reply.header('Cache-Control', `public, max-age=${Math.floor(remainingMs / 1000)}`);
        return {banner};
    });
    app.get('/watch/sources', async () => {
        const homeSourceId = watchHomeSourceId(store.state);
        return store.state.instances.filter(instance => sourceAvailable(store.state, instance)).map(instance => ({
            id: instance.id, name: instance.name, enabled: true, searchable: instance.searchable,
            filterable: instance.filterable, navigation: !!instance.navigation,
            ...(instance.id === homeSourceId ? {home: true} : {}),
            homeRevision: executor.revision(), script: {engine: 'dr3'},
        }));
    });
    // Aggregate search for navigation-style sources (e.g. a hot-list source that
    // links each item to the other enabled search sources). Only searchable,
    // non-navigation sources are queried; failures and timeouts are partial.
    const AGGREGATE_LIMIT = 12, AGGREGATE_TIMEOUT = 30000, AGGREGATE_CACHE_MS = 30000;
    const SEARCH_STREAM_TYPE = 'application/x-ndjson';
    const aggregateCache = new Map();
    async function aggregateSearch(request, selected, metadata, emitGroup) {
        const controller = new AbortController();
        const signal = AbortSignal.any([request.sourceSignal, controller.signal]);
        const abortMessage = () => signal.reason?.name === 'TimeoutError'
            ? '本轮搜索达到等待上限' : sourceAbortError(signal).message;
        let onAbort;
        const cancelled = new Promise(resolve => {
            onAbort = () => resolve(abortMessage());
            if (signal.aborted) onAbort();
            else signal.addEventListener('abort', onAbort, {once: true});
        });
        const timer = setTimeout(() => controller.abort(new DOMException('本轮搜索达到等待上限', 'TimeoutError')), AGGREGATE_TIMEOUT);
        try {
            const groups = await Promise.all(selected.map(async (instance, index) => {
                const script = store.state.scripts.find(item => item.id === instance.scriptId);
                const started = Date.now(), source = {id: instance.id, name: instance.name};
                const failed = error => ({source, results: [], pagecount: 0, error, took: Date.now() - started});
                const search = async () => {
                    if (!script) return failed('脚本不存在');
                    if (signal.aborted) return failed(abortMessage());
                    const scoped = Object.create(request);
                    scoped.activity = {...activity.context(request)};
                    scoped.sourceSignal = signal;
                    try {
                        // Runner applies the source execution limit after this job leaves the queue.
                        const result = await content.query(scoped, {script, instance, file: store.scriptPath(script)}, {wd: metadata.query, pg: metadata.page}, undefined, {webCover: true});
                        return {source, results: Array.isArray(result?.list) ? result.list.slice(0, 50) : [],
                            pagecount: Number(result?.pagecount) || 1, took: Date.now() - started};
                    } catch (error) { return failed(signal.aborted ? abortMessage() : error?.message || '源搜索失败'); }
                };
                const group = await Promise.race([search(), cancelled.then(failed)]);
                emitGroup(index, group);
                return group;
            }));
            return {...metadata, groups};
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
        }
    }
    app.get('/watch/search', {compress: false}, async (request, reply) => {
        const wd = request.query.wd;
        if (!checkString(wd, 200)) throw fail('搜索内容不能为空');
        const pg = Math.max(1, Math.min(100, Number(request.query.pg) || 1));
        const requested = typeof request.query.sources === 'string' && request.query.sources
            ? new Set(request.query.sources.split(',').map(value => value.trim()).filter(Boolean))
            : null;
        const candidates = store.state.instances.filter(instance => instance.enabled && instance.searchable && !instance.navigation &&
            sourceAvailable(store.state, instance) && (!requested || requested.has(instance.id)));
        const selected = candidates.slice(0, AGGREGATE_LIMIT);
        const cacheKey = `${wd}|${pg}|${candidates.map(instance => instance.id).join(',')}`;
        const cached = aggregateCache.get(cacheKey);
        const metadata = {query: wd, page: pg, truncated: candidates.length > selected.length, limit: AGGREGATE_LIMIT, timeoutMs: AGGREGATE_TIMEOUT};
        async function load(emitGroup = () => {}) {
            if (cached && Date.now() - cached.at < AGGREGATE_CACHE_MS) {
                cached.payload.groups.forEach((group, index) => emitGroup(index, group));
                return cached.payload;
            }
            const payload = await aggregateSearch(request, selected, metadata, emitGroup);
            if (!request.sourceSignal.aborted && payload.groups.every(group => !group.error)) {
                if (aggregateCache.size >= 50) aggregateCache.delete(aggregateCache.keys().next().value);
                aggregateCache.set(cacheKey, {at: Date.now(), payload});
            }
            return payload;
        }
        reply.header('Vary', 'Accept');
        if (request.headers.accept !== SEARCH_STREAM_TYPE) return load();
        const stream = new PassThrough();
        reply.type(SEARCH_STREAM_TYPE).header('Cache-Control', 'no-store, no-transform').header('X-Accel-Buffering', 'no');
        // Flush metadata immediately so that clients and reverse proxies can start reading.
        stream.write(JSON.stringify(metadata) + '\n');
        void load((index, group) => {
            if (!stream.destroyed && !request.sourceSignal.aborted) stream.write(JSON.stringify({index, group}) + '\n');
        }).then(() => {
            if (!stream.destroyed) stream.end('{"done":true}\n');
        }, error => stream.destroy(error));
        return reply.send(stream);
    });
    const watchSource = request => {
        if (!store.state.instances.some(instance => instance.id === request.params.id)) throw fail('源不存在', 404);
        const resolved = store.resolve(request.params.id);
        if (!resolved.instance.enabled) throw fail('此源已停用，请选择其他源', 409);
        return resolved;
    };
    const watchHandler = async (request, reply) => {
        const {instance, script, file} = watchSource(request);
        const {ac, t, pg = '1', wd, ids, ext} = request.query;
        let query = {};
        if (wd !== undefined) {
            if (!instance.searchable) throw fail('此源不支持搜索');
            if (!checkString(wd, 200)) throw fail('搜索内容不能为空');
            query = {wd, pg};
        } else if (ac === 'detail') {
            if (!checkString(ids, 10000)) throw fail('影片 ID 无效');
            query = {ac, ids};
        } else if (ac === 'list') query = {ac, t: t || '', pg, ...(ext ? {ext} : {})};
        if (!wd && !ac && request.query.homeRefresh === '1') query.homeRefresh = '1';
        const result = await content.query(request, {script, instance, file}, query, undefined, {webCover: true});
        if (request.homeCache) reply.header('X-CokeTV-Home-TTL', Math.floor(request.homeCache.remainingMs)).header('Cache-Control', 'no-store');
        return result;
    };
    app.get('/watch/sources/:id', watchHandler);
    app.get('/admin/watch/:id', watchHandler);
    const covers = createSourceCovers({store,runner,playback,contextFor,guard:publicTargetGuard,catalogGuard:trustedTargetGuard,request:coverRequest});
    app.addHook('onClose',async()=>covers.close());
    app.route({method:['GET','HEAD'],url:'/watch/covers/:ticket',handler:(request,reply)=>covers.serve(request,reply)});
    const content = createContent({store, runner, netdisk, contextFor, baseUrl, playback, activity, executor, covers});
    // 出口权限只看「铸造这条能力的调用链」：匿名 /watch 走公开出口；已鉴权的
    // 管理员或内部源运行时走可信出口（管理员用公开页面看 LAN 媒体属其自身意图）。
    const playHandler = async (request, options) => content.play(request, watchSource(request), request.body, {
        ...options,
        egress: (await auth.isAdmin(request) || request.headers['x-drpy-runtime'] === runner.internalKey) ? 'trusted' : 'public',
    });
    app.post('/watch/sources/:id/play', playHandler);
    app.post('/admin/watch/:id/play', playHandler);
    catSubscriptions = registerCatSubscriptions(app, {
        store, baseUrl, serveMedia, guardForEgress,
        execute: (request, resolved, query, sub) => content.query(request, resolved, query, sub),
        isNetdiskCurrent: revision => netdisk.current(revision),
        play: (request, resolved, body, subscription) => content.play(request, resolved, body, {native: true, subscription}),
    });
    app.route({method: ['GET', 'HEAD'], url: '/watch/media/:ticket', handler: async (request, reply) => {
        const session = playback.get(request.params.ticket);
        if (!session || session.kind !== 'media' || !netdisk.current(session.netdiskRevision) || !store.state.instances.some(item => item.id === session.source && item.enabled)) throw fail('播放链接已过期，请重新选择剧集', 403);
        activity.bind(request, store.state.instances.find(item => item.id === session.source));
        // 只抓服务端票据绑定的 URL 与请求头，绝不接受请求方传入的目标。
        // 出口权限同样只取自票据自身（匿名铸造的票据是 public），且派生票据继承它。
        return serveMedia(request, reply, session.url, session.headers || {}, request.params.ticket,
            proxyMint(session.headers || {}, session), undefined, guardForEgress(session.egress));
    }});
    const emby = await registerEmby(app, {store, content, baseUrl, serveMedia, isNetdiskCurrent: revision => netdisk.current(revision), targetGuard});
    if (emby?.db) {
        backups.setExtraFiles(async () => {
            const temporary = path.join(store.directory, 'backups', `.emby-${randomBytes(6).toString('hex')}.sqlite`);
            try {
                if (!(await emby.db.backupTo(temporary))) return [];
                return [{name: 'emby/emby.sqlite', path: temporary, cleanup: true}];
            } catch (error) {
                runner.log({level: 'warn', source: 'backup', message: `Emby 快照失败，已跳过：${error.message}`});
                return [];
            } finally {
                await fs.rm(temporary, {force: true}).catch(() => {});
            }
        });
    }
    // Destructive operations take a fresh snapshot first (throttled: one per
    // 10 minutes) so a mistaken delete still has a recent recovery point.
    const snapshotBeforeChange = async reason => {
        try {
            const {last} = await backups.status();
            if (!last || Date.now() - Date.parse(last.time) > 10 * 60000) await backups.create();
        } catch (error) {
            runner.log({level: 'warn', source: 'backup', message: `${reason}前快照失败：${error.message}`});
        }
    };
    const logLimit = value => Math.min(400, Math.max(1, Number(value) || 150));
    app.get('/admin/logs', async request => runner.logs.filter(entry => !request.query.source || entry.source === request.query.source).slice(-logLimit(request.query.limit)));
    app.get('/admin/logs/download', async (_, reply) => {
        activity.flush();
        await logSink.flush();
        let content = '';
        if (logSink.file) content = await fs.readFile(logSink.file, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
        if (!content) content = runner.logs.map(entry => redactLogMessage(JSON.stringify(entry))).join('\n');
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        return reply.header('Content-Disposition', `attachment; filename="coketv-logs-${stamp}.txt"`)
            .type('text/plain; charset=utf-8').send(content ? `${content.trimEnd()}\n` : '暂无日志\n');
    });
    app.get('/admin/backups', async () => backups.status());
    app.post('/admin/backups', async () => ({ok: true, backup: await backups.create()}));
    app.get('/admin/backups/:name', async (request, reply) => {
        const file = backups.locate(request.params.name);
        let stat;
        try { stat = await fs.stat(file); } catch (error) { if (error.code === 'ENOENT') throw fail('快照不存在', 404); throw error; }
        if (!stat.isFile()) throw fail('快照不存在', 404);
        return reply.header('Content-Disposition', `attachment; filename="${request.params.name}"`)
            .type('application/zip').send(createReadStream(file));
    });
    app.get('/admin/instances/:id/environment', async request => {
        await store.refreshEnvironment();
        return {values: await store.readSourceEnvironment(request.params.id), defaults: store.state.settings.env};
    });
    app.put('/admin/instances/:id/environment', async request => {
        const values = request.body?.values;
        validateEnvironment(values);
        await store.atomic(store.sourceEnvPath(request.params.id), JSON.stringify(values, null, 2), {mode: 0o600});
        await fs.chmod(store.sourceEnvPath(request.params.id), 0o600);
        runner.reset('源环境变量已更新');
        return {ok: true};
    });
    app.get('/admin/scripts/:id', async request => {
        const script = store.state.scripts.find(s => s.id === request.params.id);
        if (!script) throw fail('脚本不存在', 404);
        let revisions = [];
        try { revisions = (await fs.readdir(path.join(store.directory, 'revisions', script.id))).sort().reverse().slice(0, 20); } catch {}
        return {...script, code: await fs.readFile(store.scriptPath(script), 'utf8'), revisions};
    });
    app.post('/admin/scripts/create', async request => {
        const {type = 'dr3', name} = request.body || {};
        if (type !== 'dr3' || !checkString(name, 176)) throw fail('请选择类型并填写脚本名');
        const scriptName = name.trim();
        const file = scriptName + EXTENSIONS[type];
        validFilename(type, file);
        const code = sourceTemplate(type, scriptName);
        await syntaxCheck(type, file, code, store.state.settings);
        return store.saveScript(type, file, code, {createOnly: true});
    });
    app.post('/admin/scripts', async request => {
        const {engine = 'dr3', name, code} = request.body || {};
        validFilename(engine, name);
        if (typeof code !== 'string' || !code.trim()) throw fail('脚本内容不能为空');
        await syntaxCheck(engine, name, code, store.state.settings);
        const result = await store.saveScript(engine, name, code);
        runner.reset('脚本已更新');
        return result;
    });
    app.post('/admin/scripts/:id/migrate', async request => {
        const script = store.state.scripts.find(s => s.id === request.params.id);
        if (!script) throw fail('脚本不存在', 404);
        const {code, name = script.file.replace(/\.[^.]+$/, '') + '.js'} = request.body || {};
        if (typeof code !== 'string' || !code.trim()) throw fail('请填写 drpy3 脚本');
        await syntaxCheck('dr3', name, code, store.state.settings);
        await snapshotBeforeChange('迁移脚本');
        const result = await store.migrateScript(script.id, name, code);
        runner.reset('源已迁移到 drpy3');
        return result;
    });
    app.post('/admin/scripts/:id/restore', async request => {
        const script = store.state.scripts.find(s => s.id === request.params.id);
        if (!script) throw fail('脚本不存在', 404);
        const revision = request.body?.revision;
        if (!/^\d+-[a-f0-9]+\.txt$/.test(revision || '')) throw fail('版本无效');
        const code = await fs.readFile(inside(path.join(store.directory, 'revisions', script.id), revision), 'utf8');
        await syntaxCheck(script.engine, script.file, code, store.state.settings);
        await store.saveScript(script.engine, script.file, code); runner.reset();
        return {ok: true};
    });
    app.post('/admin/upload', async request => {
        const engine = 'dr3'; let file;
        for await (const part of request.parts()) {
            if (part.type === 'file') file = {name: part.filename, bytes: await part.toBuffer()};
            else if (part.fieldname === 'engine' && part.value !== engine) throw fail('只支持 drpy3 源');
        }
        if (!file) throw fail('请选择文件');
        let result;
        if (/\.zip$/i.test(file.name)) result = await importBundle(store, file.bytes);
        else {
            const code = file.bytes.toString('utf8');
            validFilename(engine, file.name, {library: true});
            await syntaxCheck(engine, file.name, code, store.state.settings);
            if (file.name.startsWith('_')) {
                await store.atomic(inside(store.runtime, `spider/${ENGINE_DIRS[engine]}/${file.name}`), code);
                result = {files: 1, library: true};
            } else result = await store.saveScript(engine, file.name, code);
        }
        runner.reset('源包已更新'); return result;
    });
    const instanceFields = body => {
        if (!checkString(body.name)) throw fail('站点名称不能为空');
        if (typeof body.params !== 'string' || body.params.length > 50000) throw fail('参数必须为文本，且小于 50KB');
        return {name: body.name.trim(), params: body.params, enabled: !!body.enabled};
    };
    app.put('/admin/instances/:id', async request => {
        const fields = instanceFields(request.body || {});
        const result = await store.mutate(state => {
            const instance = state.instances.find(s => s.id === request.params.id);
            if (!instance) throw fail('站点不存在', 404);
            if (fields.enabled && instance.migrationRequired) throw fail('请先迁移到 drpy3');
            Object.assign(instance, fields); return instance;
        });
        runner.reset('站点参数已更新'); return result;
    });
    app.put('/admin/instances/:id/home', async request => store.mutate(state => {
        const instance = state.instances.find(item => item.id === request.params.id);
        if (!instance) throw fail('站点不存在', 404);
        if (!sourceAvailable(state, instance)) throw fail('请先启用此站点', 409);
        state.homeSourceId = instance.id;
        return {homeSourceId: instance.id};
    }));
    app.post('/admin/instances/batch', async request => {
        const {ids, enabled} = request.body || {};
        if (!Array.isArray(ids) || typeof enabled !== 'boolean') throw fail('批量参数无效');
        await store.mutate(state => { for (const instance of state.instances) if (ids.includes(instance.id)) { if (enabled && instance.migrationRequired) throw fail('请先迁移到 drpy3'); instance.enabled = enabled; } });
        return {ok: true};
    });
    app.delete('/admin/scripts/batch', async request => {
        await snapshotBeforeChange('批量删除脚本');
        const result = await store.deleteScripts(request.body?.ids);
        if (result.deletedScripts) runner.reset('脚本及关联源已删除');
        return {ok: true, ...result};
    });
    app.delete('/admin/scripts/:id', async request => {
        await snapshotBeforeChange('删除脚本');
        const result = await store.deleteScripts([request.params.id]);
        if (result.deletedScripts) runner.reset('脚本及关联源已删除');
        return {ok: true, ...result};
    });
    app.post('/admin/verify/:id', async request => {
        const {script, instance, file} = store.resolve(request.params.id);
        const env = contextFor(request, instance, script);
        const step = request.body?.step || 'home';
        const queries = {home: {}, category: {ac: 'list', t: request.body?.value || '', pg: '1'},
            search: {wd: request.body?.value || '测试', pg: '1'}, detail: {ac: 'detail', ids: request.body?.value || ''},
            play: {play: request.body?.value || '', flag: request.body?.flag || ''}};
        if (!queries[step]) throw fail('验证步骤无效');
        const started = Date.now();
        try {
            const result = await runner.run({engine: script.engine, file, instanceId: instance.id}, queries[step], env);
            await store.mutate(state => { const item = state.instances.find(s => s.id === instance.id); if (item) item.lastCheck = {step, ok: true, time: new Date().toISOString(), cost: Date.now() - started}; });
            return {ok: true, cost: Date.now() - started, result};
        } catch (error) {
            await store.mutate(state => { const item = state.instances.find(s => s.id === instance.id); if (item) item.lastCheck = {step, ok: false, error: error.message, time: new Date().toISOString()}; });
            throw error;
        }
    });
    const subscriptionFields = (body, current) => {
        if (!checkString(body.name) || !Array.isArray(body.instances)) throw fail('订阅名称或源列表无效');
        if (body.description !== undefined && (typeof body.description !== 'string' || body.description.length > 2000)) throw fail('订阅描述无效');
        const fields = {name: body.name.trim(), description: body.description || '', enabled: !!body.enabled, instances: [...new Set(body.instances)].filter(id => store.state.instances.some(s => s.id === id))};
        // 未提交令牌时沿用原行为；既有导入令牌不因编辑其他字段而被重新限制。
        if (body.token !== undefined && body.token !== current?.token && !(body.token === '' && !current)) {
            if (typeof body.token !== 'string' || body.token.length < 1 || body.token.length > 200 || /[^A-Za-z0-9_-]/.test(body.token)) throw fail('访问令牌须为1–200位字母、数字、短横线或下划线');
            if (store.state.subscriptions.some(sub => sub.id !== current?.id && sub.token === body.token)) throw fail('访问令牌已被其他订阅使用，请换一个', 409);
            fields.token = body.token;
        }
        return fields;
    };
    app.post('/admin/subscriptions', async request => store.mutate(state => {
        const sub = {id: token().slice(0, 16), token: token(), ...subscriptionFields(request.body || {})};
        state.subscriptions.push(sub); return sub;
    }));
    app.put('/admin/subscriptions/:id', async request => store.mutate(state => {
        const sub = state.subscriptions.find(s => s.id === request.params.id);
        if (!sub) throw fail('订阅不存在', 404);
        Object.assign(sub, subscriptionFields(request.body || {}, sub)); return sub;
    }));
    app.post('/admin/subscriptions/:id/token', async request => store.mutate(state => {
        const sub = state.subscriptions.find(s => s.id === request.params.id);
        if (!sub) throw fail('订阅不存在', 404);
        sub.token = token(); return sub;
    }));
    app.delete('/admin/subscriptions/:id', async request => {
        await store.mutate(state => { state.subscriptions = state.subscriptions.filter(s => s.id !== request.params.id); }); return {ok: true};
    });
    app.get('/admin/subscriptions/:id/preview', async request => {
        const sub = store.state.subscriptions.find(s => s.id === request.params.id);
        if (!sub) throw fail('订阅不存在', 404);
        return buildSubscription(store.state, sub, baseUrl(request));
    });
    app.put('/admin/settings', async request => {
        const value = request.body || {};
        if (!value.env || Array.isArray(value.env) || typeof value.env !== 'object' || !Array.isArray(value.parses) || !Array.isArray(value.lives)) throw fail('运行配置须为合法 JSON 对象/数组');
        await store.mutate(state => { state.settings = {env: value.env, parses: value.parses, lives: value.lives, jsonPublic: value.jsonPublic === undefined ? state.settings.jsonPublic === true : value.jsonPublic === true, allowPrivateTargets: value.allowPrivateTargets === undefined ? state.settings.allowPrivateTargets !== false : value.allowPrivateTargets !== false, targetAllowlist: Array.isArray(value.targetAllowlist) ? value.targetAllowlist.filter(item => typeof item === 'string').slice(0, 200) : (state.settings.targetAllowlist || [])}; });
        await store.syncEnvironment(); runner.reset('运行配置已更新'); return {ok: true};
    });
    app.get('/admin/export', async (_, reply) => {
        await store.refreshEnvironment();
        const environments = Object.fromEntries(await Promise.all(store.state.instances.map(async instance => [instance.id, await store.readSourceEnvironment(instance.id)])));
        return reply.header('Content-Disposition', 'attachment; filename="coketv-config.json"').send({...store.state, homeSourceId: store.state.homeSourceId ?? '', environments});
    });
    app.post('/admin/import', async request => {
        const value = request.body;
        if (![1, 2].includes(value?.version) || !Array.isArray(value.instances) || !Array.isArray(value.subscriptions)) throw fail('管理配置格式不正确');
        for (const item of value.instances) {
            instanceFields(item);
            if (!/^[a-zA-Z0-9_-]{1,100}$/.test(item.id || '') || !store.state.scripts.some(s => s.id === item.scriptId)) throw fail('导入配置引用了不存在的脚本，请先导入源包');
        }
        for (const sub of value.subscriptions) {
            if (!checkString(sub.id, 100) || !checkString(sub.token, 200) || !checkString(sub.name) || !Array.isArray(sub.instances) || sub.instances.some(id => !value.instances.some(item => item.id === id))) throw fail('导入订阅格式或站点引用不正确');
        }
        if (value.environments !== undefined) {
            if (!value.environments || typeof value.environments !== 'object' || Array.isArray(value.environments)) throw fail('源环境备份无效');
            for (const [id, variables] of Object.entries(value.environments)) {
                if (!value.instances.some(item => item.id === id)) throw fail('源环境备份引用了未知实例');
                validateEnvironment(variables);
            }
        }
        await snapshotBeforeChange('导入配置');
        await store.mutate(async state => {
            state.instances = value.instances.map(instance => { const old = state.instances.find(i => i.id === instance.id); const script = state.scripts.find(s => s.id === instance.scriptId); return script.engine === 'dr3' ? {...instance, migrationRequired: false} : {...instance, enabled: false, migrationRequired: true, preMigrationEnabled: old?.preMigrationEnabled ?? instance.enabled}; }); state.subscriptions = value.subscriptions;
            if (typeof value.homeSourceId === 'string') state.homeSourceId = value.homeSourceId;
            for (const [id, variables] of Object.entries(value.environments || {})) {
                const file = store.sourceEnvPath(id);
                await store.atomic(file, JSON.stringify(variables, null, 2), {mode: 0o600}); await fs.chmod(file, 0o600);
            }
        });
        runner.reset('管理配置已导入'); return {ok: true};
    });

    const subscriptionHandler = async request => {
        const sub = request.params.id ? store.state.subscriptions.find(s => s.id === request.params.id) : store.state.subscriptions.find(s => s.id === request.query.sub) || store.state.subscriptions[0];
        if (!sub || !sub.enabled || (!await auth.isAdmin(request) && sub.token !== request.query.token)) throw fail('订阅不存在、已停用或凭证无效', 403);
        activity.bind(request, null, null, sub);
        return buildSubscription(store.state, sub, baseUrl(request));
    };
    app.get('/subscription/:id', subscriptionHandler);
    const shortSubscriptionHandler = async (request, reply) => {
        const sub = uniqueSubscriptionByToken(store.state, request.params.credential);
        if (!sub) throw fail('订阅不存在、已停用或凭证无效', 403);
        activity.bind(request, null, null, sub);
        reply.header('Cache-Control', 'private, no-store');
        return buildSubscription(store.state, sub, baseUrl(request));
    };
    app.get('/tvbox/:credential', shortSubscriptionHandler);

    app.get('/s/:credential', shortSubscriptionHandler);
    app.get('/config', subscriptionHandler); app.get('/config/1', subscriptionHandler);
    app.route({method: ['GET', 'POST'], url: '/api/:module', handler: async request => {
        const query = {...request.query, ...(request.body || {})};
        const {result, sub, instance, script} = await run(request, query);
        if (typeof result?.url === 'string') {
            try {
                const parsed = new URL(result.url, baseUrl(request));
                const segments = parsed.pathname.split('/');
                if (parsed.origin === new URL(baseUrl(request)).origin && segments[1] === 'proxy' && decodeURIComponent(segments[2] || '') === script.file.replace(/\.[^.]+$/, '')) {
                    segments[2] = instance.id; parsed.pathname = segments.join('/'); result.url = parsed.href;
                }
            } catch {}
            result.url = localToken(result.url, baseUrl(request), sub?.token);
        }
        if (netdisk.isReference(query.play)) return {parse: 0, url: result.url, header: result.header || {}};
        return result;
    }});
    app.get('/proxy/:module/*', async (request, reply) => {
        const query = {...request.query, __range: request.headers.range || '', __mediaProxy: `${baseUrl(request)}/mediaProxy`};
        const {result, sub, instance, script} = await run(request, query, 'proxy');
        if (!Array.isArray(result) || result.length < 3) throw new Error('源代理返回格式无效');
        const [status = 200, type = 'application/octet-stream', content = '', headers = {}, bytes] = result;
        // 源返回的头必须保留 Cookie/Authorization（站点登录媒体拉流依赖），
        // 只有调用方传入的头才用更严的 safeProxyHeaders。
        const carried = typeof content === 'string' ? unwrapMediaProxy(content, baseUrl(request)) : null;
        const target = carried?.url || content;
        const streamHeaders = sanitizeSourceHeaders({...(carried?.headers || {}), ...(headers && typeof headers === 'object' && !Array.isArray(headers) ? headers : {})});
        // 出口权限只由**真实调用方身份**决定：管理员/内部运行时 → trusted；
        // 订阅凭据 → subscription（不再被升级成 trusted）；能力票 → 继承票据自身 egress。
        // 「拿不到票据就当可信」的旧推断已移除——那正是订阅链被提权的根因。
        const proxyEgress = egressForCaller(sub);
        const mint = proxyMint(streamHeaders, {...sub, source: instance.id, egress: proxyEgress});
        for (const key of Object.keys(headers || {})) if (key.toLowerCase() === 'location') headers[key] = localToken(headers[key], baseUrl(request), sub?.token);
        if ([2, 3].includes(bytes) && typeof target === 'string' && /^https?:/.test(target)) {
            // toBytes=3：宿主直接拉流；toBytes=2：302 到绑定能力票据的 /mediaProxy。
            // 两条路径携带同一组头，规避播放器 302 丢自定义头。
            if (bytes === 3) return serveMedia(request, reply, target, streamHeaders, sub?.token, mint, undefined, guardForEgress(proxyEgress));
            return reply.redirect(`/mediaProxy?${new URLSearchParams({url: target, token: mint(target)})}`);
        }
        let body = bytes === 1 ? Buffer.from(String(content).split('base64,').pop(), 'base64') : content;
        if (typeof body === 'string' && (body.startsWith('#EXTM3U') || /mpegurl/i.test(type))) body = rewritePlaylist(body, `${baseUrl(request)}${request.url}`, baseUrl(request), {token: sub?.token, mint, alias: {name: script.file.replace(/\.[^.]+$/, ''), id: instance.id}});
        return reply.code(Number(status)).headers(headers || {}).type(type).send(body);
    });
    const mediaProxyHandler = async (request, reply) => {
        const target = decodeMediaTarget(request.query.url);
        const info = await authorizeProxy(request, target);
        if (info.source) activity.bind(request, store.state.instances.find(item => item.id === info.source));
        // Capability-bound headers win even when caller also sends credentials.
        // Incoming Basic/runtime credentials are never implicitly copied out.
        const supplied = info.kind === 'ticket' ? info.headers || {} : decodeMediaHeaders(request.query);
        const headers = info.kind === 'subscription' ? safeProxyHeaders(supplied) : playbackHeaders(supplied);
        const token = info.kind === 'ticket' ? request.query.token : info.token;
        return serveMedia(request, reply, target, headers, token, proxyMint(headers, scopeFor(info)), undefined, guardFor(info));
    };
    app.route({method: ['GET', 'HEAD'], url: '/mediaProxy', handler: mediaProxyHandler});
    for (const route of URL_PROXY_ROUTES) app.route({method: ['GET', 'HEAD'], url: route, handler: mediaProxyHandler});
    for (const route of ['/webdav/*', '/ftp/*']) app.route({method: ['GET', 'HEAD', 'POST'], url: route, handler: async (request, reply) => {
        const sub = await authorizeService(request);
        // 不接受调用方自带的 config：目标主机与凭据只能取自服务端保存的配置，避免被当作带凭据的开放代理。
        // 查询参数和 JSON body 都必须剥离；/config 测试接口只允许管理员或源内部运行时。
        const forwarded = new URL(request.url, 'http://127.0.0.1');
        forwarded.searchParams.delete('config');
        let pathname = forwarded.pathname;
        try { pathname = decodeURIComponent(pathname); } catch {}
        const configRoute = pathname === '/webdav/config' || pathname === '/ftp/config';
        if (configRoute && !['admin', 'runtime'].includes(sub.kind)) throw fail('网关配置仅限管理员或源内部调用', 403);
        let forwardedBody = request.body;
        if (forwardedBody && typeof forwardedBody === 'object' && !Array.isArray(forwardedBody) && !configRoute) {
            const {config, ...rest} = forwardedBody;
            forwardedBody = rest;
        }
        const port = await runner.gateway();
        const headers = {...request.headers, host: request.headers.host};
        delete headers['content-length'];
        const target = `http://127.0.0.1:${port}${forwarded.pathname}${forwarded.search}`;
        return streamMedia(target, headers, request, reply,
            {base: baseUrl(request), token: sub?.token, method: request.method, body: forwardedBody === undefined ? undefined : JSON.stringify(forwardedBody)});
    }});
    app.post('/http', async (request, reply) => {
        // /http 是「调用方自选 URL/method/headers/body」的通用 HTTP 客户端能力，
        // 不属于普通媒体播放接口。只对管理员与内部源运行时开放：
        // 订阅凭据（低权限外部凭据）不再能借它当通用出口；源侧走 x-drpy-runtime
        // 的内部路径不变。确需给外部客户端开放时，应改为服务端签发的 URL 绑定能力票据。
        if (!(await auth.isAdmin(request) || request.headers['x-drpy-runtime'] === runner.internalKey)) throw fail('HTTP 辅助接口仅供管理员和源内部调用', 403);
        const {url, method = 'GET', headers = {}, params = {}, data, responseType, maxRedirects} = request.body || {};
        if (!/^https?:/.test(url || '')) throw fail('HTTP 请求地址无效');
        const response = await guardedHttp({url, method, headers, params, data, responseType, maxRedirects, timeout: SOURCE_TIMEOUT, maxContentLength: httpResponseLimit(), signal:request.sourceSignal}, trustedTargetGuard);
        return reply.code(response.status).send({status: response.status, headers: response.headers, data: response.data});
    });
    app.get('/req/*', async (request, reply) => {
        // 与 /mediaProxy 对齐：先规范化目标（主机大小写、默认端口、href 形态）再做
        // 票据 URL 比较与流式转发；否则同一地址换个写法就会让票据"无故失效"。
        // 注意这里只做规范化，不做模糊匹配——不同 URL 依旧不能复用票据。
        const target = decodeMediaTarget(request.params['*']);
        const info = await authorizeProxy(request, target);
        const headers = info.headers || {};
        const token = info.kind === 'ticket' ? request.query.token : info.token;
        return streamMedia(target, headers, request, reply, {base: baseUrl(request), token, mint: proxyMint(headers, scopeFor(info)), guard: guardFor(info)});
    });
    const images = new Map();
    // Only raster formats are accepted. SVG is a document and would execute
    // script when opened directly on this origin (stolen admin sessionStorage).
    const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
    const imageMatchesType = (type, bytes) => {
        if (type === 'image/png') return bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        if (type === 'image/jpeg') return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
        if (type === 'image/gif') return bytes.length > 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'));
        if (type === 'image/webp') return bytes.length > 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
        return false;
    };
    app.post('/image/upload', async request => {
        const access = await authorizeService(request);
        if (!['admin', 'runtime'].includes(access.kind)) throw fail('图片上传仅限管理员或源内部调用', 403);
        const {imageId, base64Data} = request.body || {};
        if (!checkString(imageId, 100) || typeof base64Data !== 'string' || base64Data.length > 700000) throw fail('图片格式不正确或超过大小限制');
        const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(base64Data);
        if (!match) throw fail('图片仅支持 PNG、JPEG、GIF 或 WebP');
        const type = match[1].toLowerCase();
        const bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
        if (!IMAGE_TYPES.has(type) || !bytes.length || bytes.length > 512 * 1024 || !imageMatchesType(type, bytes)) throw fail('图片内容与声明类型不符');
        images.set(imageId, {type, bytes, time: Date.now()});
        if (images.size > 100) images.delete(images.keys().next().value);
        return {success: true, data: {imageId, imageUrl: `/image/${encodeURIComponent(imageId)}`}};
    });
    app.get('/image/:id', async (request, reply) => {
        const image = images.get(request.params.id);
        if (!image || Date.now() - image.time > 3600000) { images.delete(request.params.id); throw fail('图片不存在或已过期', 404); }
        // Defense in depth for any future image type: the response document
        // cannot load scripts or subresources.
        reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
        return reply.type(image.type).send(image.bytes);
    });
    app.get('/parse/:jx', async request => {
        const sub = await authorize(request);
        const name = request.params.jx;
        validFilename('dr3', `${name}.js`);
        const file = inside(store.runtime, `jx/${name}.js`);
        const env = contextFor(request, {id: name, params: request.query.extend || ''}, {engine: 'dr3', file: `${name}.js`}, {token: sub?.token});
        return runner.run({engine: 'dr3', file, instanceId: name}, request.query, env, 'parse');
    });

    // H1：data/runtime/json/ 里的参数文件可能含 Cookie/Token，默认不再匿名可读。
    // 源自身的回环请求带 x-drpy-runtime 头放行；管理员与订阅 Token 亦可读取。
    // settings.jsonPublic=true 可恢复旧的公开行为（公网部署不建议）。
    const JSON_TYPES = {json: 'application/json; charset=utf-8', m3u8: 'application/vnd.apple.mpegurl', ts: 'video/mp2t', xml: 'application/xml; charset=utf-8', txt: 'text/plain; charset=utf-8', js: 'text/javascript; charset=utf-8'};
    app.get('/json/*', async (request, reply) => {
        if (store.state.settings.jsonPublic !== true) {
            const allowed = await auth.isAdmin(request) || request.headers['x-drpy-runtime'] === runner.internalKey || authorizedSubscription(store.state, request.query.token || request.body?.token);
            if (!allowed) throw fail('参数文件不可匿名访问', 403);
        }
        const relative = request.params['*'];
        let target;
        try { target = inside(path.join(store.runtime, 'json'), relative); }
        catch { throw fail('参数文件路径无效', 403); }
        let content;
        try { content = await fs.readFile(target); }
        catch (error) { if (['ENOENT', 'EISDIR'].includes(error.code)) throw fail('参数文件不存在', 404); throw error; }
        const extension = (relative.split('.').pop() || '').toLowerCase();
        return reply.type(JSON_TYPES[extension] || 'application/octet-stream').send(content);
    });
    // Vite fingerprints every asset filename, so hashed files are immutable for
    // a year while index.html must be revalidated to pick up a new build.
    await app.register(staticPlugin, {root: path.join(ROOT, 'dist/assets'), prefix: '/assets/', decorateReply: false, maxAge: '365d', immutable: true});
    const indexPage = async (_, reply) => {
        reply.header('Cache-Control', 'no-cache');
        return reply.type('text/html').send(await fs.readFile(path.join(ROOT, 'dist/index.html')));
    };
    app.get('/', indexPage);
    app.get('/sources/:id/edit', indexPage);
    for (const url of ['/admin', '/watch', '/watch/play', '/watch/history']) app.get(url, indexPage);
    app.server.on('upgrade', (request, socket, head) => {
        // 源需要的 WebSocket 继续经主端口，管理页面本身不建立日志 WS。
        if (!runner.wsPort) { socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return; }
        const upstream = net.connect(runner.wsPort, '127.0.0.1', () => {
            const header = `${request.method} ${request.url} HTTP/${request.httpVersion}\r\n${Object.entries(request.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`;
            upstream.write(header); if (head.length) upstream.write(head); socket.pipe(upstream).pipe(socket);
        });
        upstream.on('error', () => socket.destroy()); socket.on('error', () => upstream.destroy()); socket.on('close', () => upstream.destroy());
    });
    return app;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    const app = await createApp();
    const address = await listenApp(app);
    app.runner.log({level: 'info', source: 'service', message: `CokeTV 已启动：${address}`});
    console.log(`CokeTV 已启动：${address}`);
    console.log(`访问密码配置：${path.join(app.store.directory, 'admin.json')}（或使用 ADMIN_PASSWORD）`);
    const close = async () => { app.runner.log({level: 'info', source: 'service', message: '服务正在关闭'}); await app.close(); process.exit(); };
    process.on('SIGINT', close); process.on('SIGTERM', close);
}
