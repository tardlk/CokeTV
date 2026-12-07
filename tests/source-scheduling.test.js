import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import {Runner} from '../src/runner.js';
import {createApp} from '../src/server.js';
import {sourceRequestSignals} from '../src/source-queue.js';
import {SEARCH_TIMEOUT, SOURCE_TIMEOUT} from '../src/runtime-defaults.js';

const deferred = () => {
    let resolve;
    const promise = new Promise(yes => { resolve = yes; });
    return {promise, resolve};
};

// Controlled IPC responses exercise the real scheduler, admission limits,
// timers and recovery without waiting for an external slow site.
function fixture(t, handler) {
    const calls = [], runner = new Runner({state: {instances: []}}, {workers: 1});
    runner.startWorker = async worker => {
        worker.child ||= {send(message) {
            calls.push(message);
            Promise.resolve().then(() => handler(message)).then(result => {
                if (worker.current?.id !== message.id) return;
                const pending = worker.current; worker.current = null; clearTimeout(pending.timer);
                pending.resolve(result);
            }, error => {
                if (worker.current?.id !== message.id) return;
                const pending = worker.current; worker.current = null; clearTimeout(pending.timer);
                pending.reject(error);
            });
        }};
    };
    t.after(() => runner.close());
    const run = (key, query, signal) => runner.run({instanceId: key}, query, {signal, requestHost: 'http://fixture.invalid'});
    return {runner, calls, run};
}

test('全源搜索排队时，其他源的播放和详情先执行，worker仍逐项串行', async t => {
    const entered = deferred(), release = deferred(); let active = 0, maximum = 0;
    const {run, calls, runner} = fixture(t, async message => {
        maximum = Math.max(maximum, ++active);
        if (message.query.wd === 'hold') { entered.resolve(); await release.promise; }
        active--; return {list: []};
    });
    const first = run('slow', {wd: 'hold'}); await entered.promise;
    const search = run('background', {wd: 'queued'});
    const detail = run('selected', {ac: 'detail', ids: 'title'});
    const play = run('playing', {play: 'episode'});
    release.resolve(); await Promise.all([first, search, detail, play]);
    assert.deepEqual(calls.map(call => call.source.instanceId), ['slow', 'playing', 'selected', 'background']);
    assert.equal(maximum, 1);
    assert.equal(runner.waiting, 0); assert.equal(runner.workers[0].pending, 0);
    assert.ok(calls.every(call => !('signal' in call.env)), 'AbortSignal不能经IPC传给源引擎');
});

test('优先级不打乱同一源已排队的状态顺序，失败后继续处理其他任务', async t => {
    const entered = deferred(), release = deferred(); let state = 0;
    const {run, calls} = fixture(t, async message => {
        if (message.source.instanceId === 'hold') { entered.resolve(); await release.promise; return {}; }
        if (message.query.wd) { state++; throw new Error('fixture search failure'); }
        return {state};
    });
    const first = run('hold', {}); await entered.promise;
    const search = assert.rejects(run('same', {wd: 'queued'}), /fixture search failure/);
    const play = run('same', {play: 'cached-id'});
    const other = run('other', {ac: 'detail', ids: 'one'});
    release.resolve(); const results = await Promise.all([first, search, play, other]);
    assert.deepEqual(calls.map(call => call.source.instanceId), ['hold', 'other', 'same', 'same']);
    assert.equal(results[2].state, 1);
});

test('按需封面只读候选排队不挡住所选源的播放、详情及搜索，内部标志不传给脚本',async t=>{
    const entered=deferred(),release=deferred();
    const {run,runner,calls}=fixture(t,async message=>{if(message.source.instanceId==='hold'){entered.resolve();await release.promise;}return {};});
    const first=run('hold',{});await entered.promise;
    const cover=runner.run({instanceId:'same'},{ac:'action',action:'imageCandidates',value:'{}'},{coverLookup:true});
    const play=run('same',{play:'episode'}),detail=run('detail',{ac:'detail',ids:'one'}),search=run('search',{wd:'one'});
    release.resolve();await Promise.all([first,cover,play,detail,search]);
    assert.deepEqual(calls.map(c=>c.query.action||c.source.instanceId),['hold','same','detail','search','imageCandidates']);
    assert.ok(calls.every(c=>!('coverLookup' in c.env)));
});

test('取消的排队任务不启动源，释放队列名额并单独记录取消', async t => {
    const entered = deferred(), release = deferred();
    const {run, calls, runner} = fixture(t, async message => {
        if (message.source.instanceId === 'hold') { entered.resolve(); await release.promise; }
        return {};
    });
    const first = run('hold', {}); await entered.promise;
    const controller = new AbortController();
    const cancelled = assert.rejects(run('cancelled', {ac: 'detail', ids: 'title'}, controller.signal), {statusCode: 499});
    controller.abort(); await cancelled;
    assert.equal(runner.waiting, 1); assert.equal(runner.workers[0].pending, 1);
    const already = new AbortController(); already.abort();
    await assert.rejects(run('already', {wd: 'unused'}, already.signal), {statusCode: 499});
    const next = run('next', {play: 'episode'});
    release.resolve(); await Promise.all([first, next]);
    assert.deepEqual(calls.map(call => call.source.instanceId), ['hold', 'next']);
    assert.equal(runner.waiting, 0);
    assert.ok(runner.logs.some(row => row.source === 'cancelled' && row.event === 'spider.cancel' && row.outcome === 'cancelled'));
    assert.ok(!runner.logs.some(row => row.source === 'cancelled' && row.event === 'spider.start'));
});

test('搜索突发保留详情播放名额，服务关闭后清理尚未执行的队列', async t => {
    const entered = deferred(), release = deferred();
    const {run, calls, runner} = fixture(t, async message => {
        if (message.source.instanceId === 'hold') { entered.resolve(); await release.promise; }
        return {};
    });
    const first = run('hold', {}); await entered.promise;
    const searches = Array.from({length: 48}, (_, i) => run('search-' + i, {wd: 'queued'}));
    await assert.rejects(run('overflow', {wd: 'overflow'}), {statusCode: 503});
    const play = run('play', {play: 'episode'});
    release.resolve(); await Promise.all([first, ...searches, play]);
    assert.equal(calls[1].source.instanceId, 'play'); assert.equal(runner.searches, 0);
    const blocked = deferred(), ready = deferred();
    runner.startWorker = async () => { ready.resolve(); await blocked.promise; };
    const running = assert.rejects(run('running', {}), /关闭|未启动/);
    await ready.promise;
    const queued = assert.rejects(run('closed', {wd: 'queued'}), /关闭/);
    runner.close(); blocked.resolve(); await Promise.all([running, queued]);
    assert.equal(runner.waiting, 0); assert.equal(runner.searches, 0);
});

test('卡死搜索6秒后回收worker，已排队详情继续；普通操作仍保留30秒', async t => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const entered = deferred();
    const {run, runner} = fixture(t, async message => {
        if (message.query.wd) { entered.resolve(); return new Promise(() => {}); }
        return {list: [{vod_id: 'one'}]};
    });
    const failed = assert.rejects(run('slow', {wd: 'hang'}), /源执行超过 6 秒/);
    await entered.promise;
    const detail = run('selected', {ac: 'detail', ids: 'one'});
    t.mock.timers.tick(SEARCH_TIMEOUT); await failed;
    assert.deepEqual(await detail, {list: [{vod_id: 'one'}]});
    assert.equal(SOURCE_TIMEOUT, 30000); assert.equal(runner.waiting, 0);
});

test('真实HTTP断连只取消排队任务，正常请求完成不误报取消', async t => {
    const entered = deferred(), release = deferred(), queued = deferred();
    const {run, calls, runner} = fixture(t, async message => {
        if (message.source.instanceId === 'hold') { entered.resolve(); await release.promise; }
        return {ok: true};
    });
    const app = Fastify(); sourceRequestSignals(app);
    app.get('/selected', async request => {
        const result = run('disconnected', {ac: 'detail', ids: 'one'}, request.sourceSignal);
        queued.resolve(); return result;
    });
    app.get('/ok', request => run('ok', {}, request.sourceSignal));
    await app.listen({port: 0, host: '127.0.0.1'});
    t.after(() => app.close());
    const first = run('hold', {}); await entered.promise;
    const req = http.get(`http://127.0.0.1:${app.server.address().port}/selected`);
    req.on('error', () => {}); await queued.promise;
    req.destroy();
    // Wait for the queue's observable cancellation, rather than assuming the
    // server has already processed a client-side socket.destroy().
    for (let i = 0; i < 100 && runner.waiting > 1; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(runner.waiting, 1);
    release.resolve(); await first;
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/ok`);
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), {ok: true});
    assert.deepEqual(calls.map(call => call.source.instanceId), ['hold', 'ok']);
    assert.ok(!runner.logs.some(row => row.source === 'ok' && row.outcome === 'cancelled'));
});

test('原生drpy3卡死搜索被回收后，TVBox详情和取链在客户端30秒之前完成', {timeout: 20000}, async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'coketv-scheduling-'));
    const previous = process.env.SOURCE_WORKERS; process.env.SOURCE_WORKERS = '1';
    const app = await createApp({directory});
    t.after(async () => {
        await app.close(); await fs.rm(directory, {recursive: true, force: true});
        if (previous === undefined) delete process.env.SOURCE_WORKERS; else process.env.SOURCE_WORKERS = previous;
    });
    const slow = await app.store.saveScript('dr3', 'slow-search.js', `export default {
        meta:{title:'Slow search',lang:'dr3'},rule:{},
        async search(ctx){ctx.log('slow-search-entered');await new Promise(()=>{});}
    };`);
    const selected = await app.store.saveScript('dr3', 'selected.js', `let selected='';export default {
        meta:{title:'Selected',lang:'dr3'},rule:{},
        async detail(){selected='opaque-episode';return {list:[{vod_id:'one',vod_name:'Selected',vod_play_from:'fixture',vod_play_url:'Episode$'+selected}]};},
        async play(ctx,flag,id){if(id!==selected)throw Error('source state lost');return {parse:0,url:'https://fixture.invalid/episode.mp4'};}
    };`);
    app.store.state.subscriptions[0].instances = [slow.id, selected.id];
    const token = app.store.state.subscriptions[0].token;
    const call = (id, query) => app.inject({method: 'POST', url: `/api/${id}?token=${token}`, payload: query});
    assert.equal((await call(selected.id, {ac: 'detail', ids: 'one'})).statusCode, 200);
    const searching = call(slow.id, {wd: 'hang'});
    for (let i = 0; i < 200 && !app.runner.logs.some(row => row.message === 'slow-search-entered'); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(app.runner.logs.some(row => row.message === 'slow-search-entered'));
    const started = Date.now(), detail = call(selected.id, {ac: 'detail', ids: 'one'});
    const [failed, result] = await Promise.all([searching, detail]);
    assert.equal(failed.statusCode, 500); assert.match(failed.json().error, /6 秒/);
    assert.equal(result.statusCode, 200, result.body);
    assert.ok(Date.now() - started < 12000, '详情不再等待慢搜索占满30秒');
    const play = await call(selected.id, {play: 'opaque-episode', flag: 'fixture'});
    assert.equal(play.statusCode, 200, play.body); assert.equal(play.json().url, 'https://fixture.invalid/episode.mp4');
});

test('取消全源搜索会移除未开始的搜索，取消结果不污染后续同词搜索缓存', async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'coketv-search-cancel-'));
    const app = await createApp({directory});
    t.after(async () => { await app.close(); await fs.rm(directory, {recursive: true, force: true}); });
    const script = await app.store.saveScript('dr3', 'search.js', `export default {
        meta:{title:'Search',lang:'dr3'},rule:{searchable:1},
        async search(ctx,wd){return {list:[{vod_id:'one',vod_name:wd}]};}
    };`);
    const release = deferred(), blocked = deferred(), received = deferred();
    const worker = app.runner.workerFor({instanceId: script.id});
    const holding = worker.queue.run(async () => { blocked.resolve(); await release.promise; });
    await blocked.promise;
    app.addHook('onRequest', async request => { if (request.url.startsWith('/watch/search')) received.resolve(); });
    await app.listen({port: 0, host: '127.0.0.1'});
    const url = `http://127.0.0.1:${app.server.address().port}/watch/search?wd=cancelled-word`;
    const req = http.get(url); req.on('error', () => {}); await received.promise;
    for (let i = 0; i < 100 && !app.runner.searches; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(app.runner.searches, 1); req.destroy();
    for (let i = 0; i < 100 && app.runner.searches; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(app.runner.searches, 0);
    release.resolve(); await holding;
    const response = await fetch(url); assert.equal(response.status, 200);
    const result = await response.json(); assert.equal(result.groups[0].results[0].vod_name, 'cancelled-word');
    assert.equal(app.runner.logs.filter(row => row.event === 'spider.start' && row.operation === 'search').length, 1);
});

test('共享首页的首位客户端断开后，其他客户端仍取得同一次加载结果', async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'coketv-home-cancel-'));
    const app = await createApp({directory});
    t.after(async () => { await app.close(); await fs.rm(directory, {recursive: true, force: true}); });
    const script = await app.store.saveScript('dr3', 'home.js', `export default {
        meta:{title:'Shared home',lang:'dr3'},rule:{},async home(){return {class:[],list:[{vod_id:'one',vod_name:'shared'}]};}
    };`);
    const release = deferred(), blocked = deferred(), received = deferred(), aborted = deferred(); let viewers = 0;
    const worker = app.runner.workerFor({instanceId: script.id});
    const holding = worker.queue.run(async () => { blocked.resolve(); await release.promise; }); await blocked.promise;
    app.addHook('onRequest', async request => {
        if (!request.url.startsWith('/watch/sources/')) return;
        if (++viewers === 1) request.sourceSignal.addEventListener('abort', aborted.resolve, {once: true});
        if (viewers === 2) received.resolve();
    });
    await app.listen({port: 0, host: '127.0.0.1'});
    const url = `http://127.0.0.1:${app.server.address().port}/watch/sources/${script.id}`;
    const first = http.get(url); first.on('error', () => {});
    const second = new Promise((resolve, reject) => http.get(url, response => {
        let body = ''; response.on('data', data => { body += data; }); response.on('end', () => resolve({status: response.statusCode, body}));
    }).on('error', reject));
    await received.promise; first.destroy(); await aborted.promise;
    release.resolve(); await holding;
    const result = await second; assert.equal(result.status, 200, result.body);
    assert.equal(JSON.parse(result.body).list[0].vod_name, 'shared');
    assert.equal(app.runner.logs.filter(row => row.event === 'spider.start' && row.operation === 'home').length, 1);
});
