import {test} from 'node:test';
import assert from 'node:assert/strict';
import {NetdiskService} from '../src/netdisk/service.js';

const push = url => '分享$push://' + encodeURIComponent(url);
const file = name => ({name, reference: 'coketv-netdisk:115:' + 'a'.repeat(43)});
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return {promise, resolve}; };
function service(handler) {
    const logs = [], calls = [], value = new NetdiskService({}, {}, {}, {}, row => logs.push(row));
    value.files = async (source, url) => { calls.push({source, url}); return handler(url); };
    return {value, calls, logs};
}

test('坏分享跳过后版本名与选集保持对应，其他网盘及普通线路继续可用', async () => {
    const {value, logs} = service(async url => {
        if (url.includes('/bad')) throw Object.assign(new Error('分享中没有视频文件'), {statusCode: 404});
        return [file('第一集.mp4'), file('第二集.mp4')];
    });
    const input = {list: [{vod_id: 'film', vod_name: '一部影片', vod_play_from: '115版本1$$$115版本2$$$普通$$$光鸭版本1',
        vod_play_url: [push('https://115.com/s/first'), push('https://115.com/s/bad?password=PrivatePassword'), '正片$https://cdn.example/film.mp4', push('https://www.guangyapan.com/s/duck')].join('$$$')}]};
    const original = structuredClone(input), result = await value.expand(input, 'source', {activity: {requestId: 'fixture-request'}});
    const vod = result.list[0];
    assert.equal(vod.vod_play_from, '115版本1$$$普通$$$光鸭版本1');
    const lines = vod.vod_play_url.split('$$$'); assert.equal(lines[0].split('#').length, 2); assert.equal(lines[1], '正片$https://cdn.example/film.mp4'); assert.equal(lines[2].split('#').length, 2);
    assert.deepEqual(input, original); assert.equal(vod.vod_id, 'film');
    assert.equal(logs.length, 3); assert.ok(logs.some(row => row.level === 'warn' && row.outcome === 'error'));
    assert.ok(logs.every(row => row.requestId === 'fixture-request' && row.source === 'source'));
    assert.doesNotMatch(JSON.stringify(logs), /PrivatePassword|https|push:\/\//);
});

test('最多两个分享并发展开，完成顺序不同也不改变线路与分集顺序', async () => {
    const entered = deferred(), release = deferred(); let active = 0, maximum = 0, started = 0;
    const {value, calls} = service(async url => {
        maximum = Math.max(maximum, ++active); if (++started === 2) entered.resolve();
        await release.promise; active--; return [file(url.endsWith('/one') ? 'one.mp4' : 'two.mp4')];
    });
    const vod = {vod_play_from: '第一版$$$第二版$$$第三版', vod_play_url: ['one', 'two', 'three'].map(id => push('https://115.com/s/' + id)).join('$$$')};
    const task = value.expand(vod, 'source'); await entered.promise;
    assert.equal(calls.length, 2); release.resolve(); const result = await task;
    assert.equal(maximum, 2); assert.equal(result.vod_play_from, vod.vod_play_from);
    assert.ok(result.vod_play_url.startsWith('one.mp4$')); assert.equal(calls.length, 3);
});

test('全部分享失败保留明确错误；只有普通线路成功时仍可返回该线路', async () => {
    const {value} = service(async () => { throw Object.assign(new Error('账号未登录'), {statusCode: 409}); });
    const vod = {vod_play_from: '网盘', vod_play_url: push('https://115.com/s/bad')};
    await assert.rejects(value.expand({list: [vod]}, 'source'), {message: '账号未登录', statusCode: 409});
    const result = await value.expand({...vod, vod_play_from: '网盘$$$普通', vod_play_url: vod.vod_play_url + '$$$正片$https://cdn.example/film.mp4'}, 'source');
    assert.equal(result.vod_play_from, '普通'); assert.equal(result.vod_play_url, '正片$https://cdn.example/film.mp4');
    const empty = service(async () => []); await assert.rejects(empty.value.expand(vod, 'source'), {statusCode: 404});
});

test('先验证每次最多8个分享，超过上限不发送部分目录请求', async () => {
    const {value, calls} = service(async () => [file('one.mp4')]);
    const vod = {vod_play_from: '网盘', vod_play_url: Array.from({length: 9}, (_, i) => push('https://115.com/s/id' + i)).join('#')};
    await assert.rejects(value.expand({list: [vod]}, 'source'), {statusCode: 413}); assert.equal(calls.length, 0);
});

test('JSON字符串及列表返回形式兼容，无分享结果保持原样', async () => {
    const {value} = service(async () => [file('one.mp4')]);
    const vod = {vod_id: 'one', vod_play_from: '网盘', vod_play_url: push('https://115.com/s/one')};
    const result = await value.expand(JSON.stringify([vod]), 'source'); assert.equal(typeof result, 'string'); assert.match(JSON.parse(result)[0].vod_play_url, /one.mp4\$coketv-netdisk/);
    const ordinary = {list: [{vod_id: 'two', vod_play_url: '正片$https://cdn.example/film.mp4'}]};
    assert.equal(await value.expand(ordinary, 'source'), ordinary);
});

test('客户端取消后不再启动剩余分享，共享的在途读取自然结束', async () => {
    const entered = deferred(), release = deferred(), controller = new AbortController(); let started = 0;
    const {value, calls} = service(async () => { if (++started === 2) entered.resolve(); await release.promise; return [file('one.mp4')]; });
    const vod = {vod_play_from: '网盘', vod_play_url: ['one', 'two', 'three', 'four'].map(id => push('https://115.com/s/' + id)).join('#')};
    const task = value.expand(vod, 'source', {signal: controller.signal}); const rejected = assert.rejects(task, {statusCode: 499});
    await entered.promise; controller.abort(); release.resolve(); await rejected; assert.equal(calls.length, 2);
});
