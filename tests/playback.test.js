import {ruleFixture} from './helpers/drpy3-fixture.js';
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {createApp} from '../src/server.js';
import {createPlaybackSessions} from '../src/playback.js';
import {installPublicUpstream} from './fixtures/public-upstream.js';

// 匿名 /watch 铸造的媒体票据走公开出口（egress: public），不得访问回环/私网。
// 这些用例验证的是传输层行为（请求头、Range、HLS 重写），因此上游改用
// 「公网地址映射到本地 fixture」；「公开票据不能碰私网」由 playback-egress.test.js 覆盖。
let app, directory, upstream, upstreamUrl, routing, source, other, authorization;
const received = [];
before(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'coketv-watch-'));
    upstream = http.createServer((req, res) => {
        received.push({url: req.url, headers: req.headers});
        if (req.url.startsWith('/parse?')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({url: `${upstreamUrl}/video.mp4`, header: {Referer: 'https://fixture.invalid/'}})); return; }
        if (req.headers.referer !== 'https://fixture.invalid/') { res.writeHead(403); res.end('missing referer'); return; }
        if (req.url === '/playlist.m3u8') { res.setHeader('Content-Type', 'application/vnd.apple.mpegurl'); res.end('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:1,\nsegment.ts\n'); return; }
        if (req.url === '/key.bin') { res.end(Buffer.alloc(16, 1)); return; }
        if (req.headers.range) { res.writeHead(206, {'Content-Range': 'bytes 2-5/10', 'Content-Type': 'video/mp4'}); res.end('2345'); return; }
        res.setHeader('Content-Type', 'video/mp4'); res.end('0123456789');
    });
    await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
    routing = installPublicUpstream(upstream.address().port);
    upstreamUrl = routing.url;
    app = await createApp({directory, seed: false});

    await app.inject({method: 'POST', url: '/admin/access/setup', payload: {password: 'watch-password', confirmPassword: 'watch-password'}});
    authorization = `Basic ${Buffer.from(':watch-password').toString('base64')}`;
    const code = `var rule = {title:'网页样本',host:'https://fixture.invalid',class_parse:async()=>({class:[{type_id:'movie',type_name:'电影'}]}),推荐:async()=>setResult([{title:'样本',url:'one'}]),二级:async function(){return {vod_name:'样本',vod_play_from:'线路一$$$线路二',vod_play_url:'第一集$${upstreamUrl}/video.mp4#第二集$${upstreamUrl}/playlist.m3u8$$$备用$${upstreamUrl}/video.mp4'}},play_parse:true,lazy:async function(flag,id){return {parse:id==='vip'?1:0,url:id==='vip'?'https://fixture.invalid/vip':id,header:{Referer:'https://fixture.invalid/'}}},proxy_rule:async()=>[200,'text/plain','own-proxy']};`;
    source = (await app.store.saveScript('dr3', '网页样本.js', ruleFixture(code))).id;
    other = (await app.store.saveScript('dr3', '其他样本.js', ruleFixture(code))).id;
    await app.listen({host: '127.0.0.1', port: 0});
});
after(async () => { await app?.close(); routing?.restore(); await new Promise(resolve => upstream?.close(resolve)); await fs.rm(directory, {recursive: true, force: true}); });
async function play(value, extra = {}) {
    const response = await app.inject({url: `/watch/sources/${source}/play`, method: 'POST', payload: {play: value, flag: '线路一', ...extra}});
    assert.equal(response.statusCode, 200, response.body); return response.json();
}
test('匿名观影、刷新路由和只读源执行，不改管理状态；管理接口仍鉴权', async () => {
    const before = JSON.stringify(app.store.state);
    assert.equal((await app.inject(`/admin/watch/${source}`)).statusCode, 401);
    for (const route of ['/', '/admin', '/watch', '/watch/play', '/watch/history']) assert.equal((await app.inject(route)).statusCode, 200);
    const response = await app.inject({url: `/watch/sources/${source}?ac=detail&ids=one`});
    assert.equal(response.statusCode, 200, response.body); assert.equal(response.json().list[0].vod_name, '样本');
    assert.equal(JSON.stringify(app.store.state), before);
});
test('公开选源列表不暴露参数、ENV、脚本或订阅凭据，停用源不能浏览或播放', async () => {
    const entry = app.store.state.instances.find(item => item.id === other);
    const previous = {...entry};
    try {
        entry.params = 'private-source-params'; entry.enabled = false;
        const response = await app.inject('/watch/sources');
        assert.equal(response.statusCode, 200);
        const [{homeRevision, ...publicSource}] = response.json();
        assert.match(homeRevision, /^[a-f0-9]{16}-\d+$/);
        assert.deepEqual([publicSource], [{id: source, name: '网页样本', enabled: true, searchable: true, filterable: false, navigation: false, home: true, script: {engine: 'dr3'}}]);
        assert.equal((await app.inject(`/watch/sources/${other}`)).statusCode, 403);
        assert.equal((await app.inject({method: 'POST', url: `/watch/sources/${other}/play`, payload: {play: `${upstreamUrl}/video.mp4`}})).statusCode, 403);
        for (const url of ['/admin/state', `/admin/scripts/${source}`, `/admin/instances/${source}/environment`, '/admin/export', '/admin/logs']) assert.equal((await app.inject(url)).statusCode, 401);
        assert.equal((await app.inject({method: 'PUT', url: '/admin/settings', payload: {}})).statusCode, 401);
        assert.equal((await app.inject(`/api/${source}`)).statusCode, 403);
        assert.equal((await app.inject('/config')).statusCode, 403);
    } finally { Object.assign(entry, previous); }
});
test('网页首页源全局单选，配置持久化且停用后回退', async () => {
    const setHome = (id, authenticated = true) => app.inject({
        method: 'PUT', url: `/admin/instances/${id}/home`,
        headers: authenticated ? {authorization} : {},
    });
    const publicHomes = async () => (await app.inject('/watch/sources')).json().filter(item => item.home).map(item => item.id);
    const adminHome = async () => (await app.inject({url: '/admin/state', headers: {authorization}})).json().homeSourceId;
    const batch = enabled => app.inject({method: 'POST', url: '/admin/instances/batch', headers: {authorization}, payload: {ids: [other], enabled}});
    try {
        assert.deepEqual(await publicHomes(), [source]);
        assert.equal(await adminHome(), source);
        assert.equal((await setHome(other, false)).statusCode, 401);
        assert.equal((await setHome('missing')).statusCode, 404);

        const selected = await setHome(other);
        assert.equal(selected.statusCode, 200, selected.body);
        assert.deepEqual(selected.json(), {homeSourceId: other});
        assert.deepEqual(await publicHomes(), [other]);
        assert.equal(await adminHome(), other);
        assert.equal(JSON.parse(await fs.readFile(app.store.stateFile, 'utf8')).homeSourceId, other);

        assert.equal((await batch(false)).statusCode, 200);
        assert.equal((await setHome(other)).statusCode, 409);
        assert.deepEqual(await publicHomes(), [source]);
        assert.equal(await adminHome(), source);
        assert.equal((await batch(true)).statusCode, 200);
        assert.deepEqual(await publicHomes(), [source]);
    } finally {
        await app.store.mutate(state => {
            delete state.homeSourceId;
            state.instances.find(item => item.id === other).enabled = true;
        });
    }
});
test('全新部署未创建管理密码也能匿名浏览源，首次设置仅在管理入口', async () => {
    const freshDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'coketv-public-first-'));
    let fresh;
    try {
        fresh = await createApp({directory: freshDirectory, seed: false});
        const script = await fresh.store.saveScript('dr3', '首次观影.js', ruleFixture("var rule={title:'首次观影',host:'https://fixture.invalid',class_parse:async()=>({class:[]}),推荐:async()=>setResult([{title:'免费浏览',url:'one'}])};"));
        assert.equal((await fresh.inject('/watch/sources')).statusCode, 200);
        const home = await fresh.inject(`/watch/sources/${script.id}`);
        assert.equal(home.statusCode, 200, home.body); assert.equal(home.json().list[0].vod_name, '免费浏览');
        assert.equal((await fresh.inject('/admin/state')).statusCode, 428);
        // C1：未设密码时，百分号编码前缀也必须走到同一个守卫（428），而不是泄漏内容。
        assert.equal((await fresh.inject('/%61dmin/state')).statusCode, 428);
        assert.equal((await fresh.inject('/access/status')).json().requiresSetup, true);
        assert.equal(JSON.parse(await fs.readFile(path.join(freshDirectory, 'admin.json'))).password, undefined);
    } finally { await fresh?.close(); await fs.rm(freshDirectory, {recursive: true, force: true}); }
});
test('网页媒体短期凭证保留请求头和 Range，不携带访问密码', async () => {
    const result = await play(`${upstreamUrl}/video.mp4`);
    assert.ok(!JSON.stringify(result).includes('watch-password'));
    const media = await app.inject({url: result.url, headers: {range: 'bytes=2-5'}});
    assert.equal(media.statusCode, 206); assert.equal(media.body, '2345');
    assert.equal(media.headers['content-range'], 'bytes 2-5/10');
    assert.equal(received.at(-1).headers.authorization, undefined);
    assert.equal((await app.inject({url: result.url, method: 'HEAD'})).headers['content-type'], 'video/mp4');
    assert.equal((await app.inject('/watch/media/invalid')).statusCode, 403);
});
test('R2 匿名播放和 HLS 票据不泄露 ENV 凭据，实际媒体/分片/key 仍带源返回的头', async () => {
    const cookie = 'private-cookie-fixture', bearer = 'Bearer private-auth-fixture';
    const code = `var rule={title:'私密媒体样本',host:'https://fixture.invalid',play_parse:true,lazy:async function(flag,id){return {parse:0,url:id,header:{Referer:'https://fixture.invalid/',Cookie:ENV.get('private_cookie'),Authorization:ENV.get('private_auth')}}}};`;
    const script = await app.store.saveScript('dr3', '私密媒体样本.js', ruleFixture(code));
    const envFile = app.store.sourceEnvPath(script.id);
    await fs.mkdir(path.dirname(envFile), {recursive: true});
    await fs.writeFile(envFile, JSON.stringify({private_cookie: cookie, private_auth: bearer}));
    const response = await app.inject({method: 'POST', url: `/watch/sources/${script.id}/play`, payload: {play: `${upstreamUrl}/playlist.m3u8`}});
    assert.equal(response.statusCode, 200, response.body);
    const assertPrivate = value => {
        for (const secret of [cookie, bearer]) assert.ok(!value.includes(secret));
        const token = value.startsWith('/watch/media/') ? value.split('/').at(-1) : new URL(value).searchParams.get('token');
        for (const fragment of token.split('.')) {
            const decoded = Buffer.from(fragment, 'base64url').toString();
            for (const secret of [cookie, bearer]) assert.ok(!decoded.includes(secret), '匿名票据可解码出凭据');
        }
        assert.ok(token.length <= 64);
    };
    assert.ok(!response.body.includes(cookie) && !response.body.includes(bearer));
    assertPrivate(response.json().url);
    const media = await app.inject(response.json().url);
    assert.equal(media.statusCode, 200, media.body);
    assert.equal(received.at(-1).headers.cookie, cookie);
    assert.equal(received.at(-1).headers.authorization, bearer);
    assert.ok(!media.body.includes(cookie) && !media.body.includes(bearer));
    const urls = [media.body.match(/URI="([^"]+)"/)[1], media.body.split('\n').find(line => line.startsWith('http'))];
    for (const url of urls) {
        assertPrivate(url);
        const parsed = new URL(url);
        assert.equal((await app.inject(parsed.pathname + parsed.search)).statusCode, 200);
        assert.equal(received.at(-1).headers.cookie, cookie);
        assert.equal(received.at(-1).headers.authorization, bearer);
        parsed.searchParams.set('url', `${upstreamUrl}/other`);
        assert.equal((await app.inject(parsed.pathname + parsed.search)).statusCode, 403);
    }
});
test('R7 长签名 URL 和长请求头实际转发成功，Range/HEAD 保留完整上游数据', async () => {
    const target = `${upstreamUrl}/video.mp4?signature=${'s'.repeat(4000)}`;
    const longHeader = 'h'.repeat(5000);
    const script = await app.store.saveScript('dr3', '长媒体样本.js', ruleFixture(`var rule={title:'长媒体样本',host:'https://fixture.invalid',play_parse:true,lazy:async function(flag,id){return {parse:0,url:id,header:{Referer:'https://fixture.invalid/','X-Fixture':${JSON.stringify(longHeader)}}}}};`));
    const response = await app.inject({method: 'POST', url: `/watch/sources/${script.id}/play`, payload: {play: target}});
    assert.equal(response.statusCode, 200, response.body);
    const result = response.json();
    const media = await app.inject({url: result.url, headers: {range: 'bytes=2-5'}});
    assert.equal(media.statusCode, 206, media.body);
    assert.equal(media.body, '2345');
    assert.equal(received.at(-1).url, new URL(target).pathname + new URL(target).search);
    assert.equal(received.at(-1).headers['x-fixture'], longHeader);
    assert.equal((await app.inject({url: result.url, method: 'HEAD'})).statusCode, 200);
    assert.equal(received.at(-1).headers['x-fixture'], longHeader);
});
test('HLS 的分片和密钥继承媒体凭证与源请求头', async () => {
    const result = await play(`${upstreamUrl}/playlist.m3u8`);
    assert.equal(result.type, 'm3u8');
    const media = await app.inject(result.url);
    assert.equal(media.statusCode, 200, media.body);
    const urls = [media.body.match(/URI="([^"]+)"/)[1], media.body.split('\n').find(line => line.startsWith('http'))];
    for (const url of urls) {
        assert.ok(new URL(url).searchParams.get('token'));
        const response = await app.inject(new URL(url).pathname + new URL(url).search);
        assert.equal(response.statusCode, 200, response.body);
    }
});
test('媒体凭证只访问所属源代理，不能用于管理、API 或其他源', async () => {
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const result = await play(`${base}/proxy/${encodeURIComponent('网页样本')}/`);
    const ticket = result.url.split('/').at(-1);
    assert.equal((await app.inject(result.url)).body, 'own-proxy');
    assert.equal((await app.inject(`/proxy/${other}/?token=${ticket}`)).statusCode, 403);
    assert.equal((await app.inject(`/api/${source}?token=${ticket}`)).statusCode, 403);
    assert.equal((await app.inject(`/admin/state?token=${ticket}`)).statusCode, 401);
    assert.equal((await app.inject(`/config?token=${ticket}`)).statusCode, 403);
});
test('解析必需状态、JSON 解析与非法播放地址处理', async () => {
    assert.equal((await play('vip')).needsParse, true);
    app.store.state.settings.parses = [{name: '测试解析', type: 1, url: `${upstreamUrl}/parse?url=`}];
    const result = await play('vip');
    assert.equal((await app.inject(result.url)).statusCode, 200);
    app.store.state.settings.parses = [{name: '网页解析', type: 0, url: 'https://parse.invalid/?url='}];
    assert.equal((await play('vip', {parser: 0})).iframe, 'https://parse.invalid/?url=https%3A%2F%2Ffixture.invalid%2Fvip');
    const invalid = await app.inject({url: `/admin/watch/${source}/play`, method: 'POST', headers: {authorization}, payload: {play: 'javascript:alert(1)'}});
    assert.equal(invalid.statusCode, 400);
});
test('媒体凭证过期后失效，且同源代理权限不会扩展到 API', () => {
    let now = 0;
    const sessions = createPlaybackSessions({now: () => now, ttl: 100});
    const ticket = sessions.create('source', 'https://fixture.invalid/video.mp4', {});
    assert.ok(sessions.get(ticket)); now = 101; assert.equal(sessions.get(ticket), undefined);
});
