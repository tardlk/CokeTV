import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/server.js';
import {navigationCards, navigationDetail} from '../src/cat-navigation.js';

test('猫影视导航：单击首页、分类只聚合当前订阅，线路、剧集和媒体票据归属实际播放源', async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'coketv-cat-nav-'));
    const app = await createApp({directory});
    t.after(async () => { await app.close(); await fs.rm(directory, {recursive: true, force: true}); });
    async function add(name, code) {
        const script = await app.store.saveScript('dr3', name + '.js', code);
        return app.store.state.instances.find(item => item.scriptId === script.id).id;
    }
    const nav = await add('片单', `
        const item = {vod_id:'321',vod_name:'同名片',vod_year:'2026'};
        export default {
            meta:{title:'片单',lang:'dr3',navigation:true},rule:{searchable:0},
            async home(){return {class:[{type_id:'1',type_name:'电影'}],list:[item]};},
            async homeVod(){return {list:[item]};},
            async category(){return {page:1,list:[item]};},
            async detail(){throw Error('不能向导航源请求详情');},
            async play(){throw Error('不能向导航源请求播放');}
        };`);
    const script = name => `export default {
        meta:{title:'${name}',lang:'dr3'},rule:{searchable:1},
        async search(ctx, wd){return {list:[
            {vod_id:'extra',vod_name:wd+' 第二季',vod_year:2026},
            {vod_id:'old',vod_name:wd,vod_year:1999},
            {vod_id:'exact',vod_name:wd,vod_year:2026}
        ]};},
        async detail(ctx,id){
            if(id!=='exact') throw Error('错误匹配');
            return {list:[{vod_id:id,vod_name:'同名片',vod_year:2026,
                vod_play_from:'原线$$$备用',vod_play_url:'第一集$one#第二集$two$$$高清$code$more'}]};
        },
        async play(ctx,flag,id){
            if(flag!=='备用'||id!=='code$more') throw Error('线路或集标识丢失');
            return {parse:0,url:'https://fixture.invalid/video.mp4'};
        }
    };`;
    const first = await add('甲', script('甲')), second = await add('乙', script('乙'));
    const other = await add('未订阅', script('未订阅'));
    const broken = await add('异常', `export default {meta:{title:'异常',lang:'dr3'},rule:{searchable:1},
        async search(){throw Error('源失败');}};`);
    const setSites = instances => app.store.mutate(state => {state.subscriptions[0].instances = instances;});
    await setSites([nav, broken, second, first]);
    const root = '/cat/' + app.store.state.subscriptions[0].token;
    const call = (action, payload = {}) => app.inject({method:'POST',url:root+'/api/'+nav+'/'+action,payload});
    const card = (await call('home')).json().list[0];
    assert.notEqual(card.vod_id, '321');
    assert.equal((await call('category',{id:'1'})).json().list[0].vod_id, card.vod_id);
    assert.equal((await call('homeVod')).json().list[0].vod_id, card.vod_id);
    const detail = await call('detail',{id:[card.vod_id]});
    assert.equal(detail.statusCode, 200, detail.body);
    const vod = detail.json().list[0];
    assert.equal(vod.vod_name, '同名片');
    assert.equal(vod.vod_id, card.vod_id);
    assert.deepEqual(vod.vod_play_from.split('$$$'), ['乙 · 原线','乙 · 备用','甲 · 原线','甲 · 备用']);
    const lines = vod.vod_play_url.split('$$$');
    assert.equal(lines[0].split('#').length, 2);
    const id = lines[1].split('$')[1];
    const played = await call('play',{id,flag:'乙 · 备用'});
    assert.equal(played.statusCode, 200, played.body);
    const media = new URL(played.json().url);
    assert.ok(media.pathname.startsWith(root+'/media/'+second+'/'));
    assert.equal((await call('detail',{id:'321'})).statusCode, 400);
    assert.equal((await call('play',{id:'bogus'})).statusCode, 400);
    await setSites([nav,first,other]);
    assert.equal((await call('play',{id})).statusCode, 403);
    assert.equal((await app.inject(media.pathname)).statusCode, 403);
    await setSites([nav]);
    assert.equal((await call('detail',{id:card.vod_id})).statusCode, 422);
});

test('同一源既能点击片名跨源搜索，也能返回本源可播放结果，猫影视不重复搜索', async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'coketv-mixed-'));
    const app = await createApp({directory});
    t.after(async () => { await app.close(); await fs.rm(directory, {recursive: true, force: true}); });
    const script = await app.store.saveScript('dr3', 'mixed.js', `
        const item = {vod_id: 'cn1.original', vod_name: '山海'};
        const longId = 'x'.repeat(10000);
        export default {
            meta: {navigation: true, searchable: true, filterable: false, title: '片库', lang: 'dr3'},
            rule: {},
            async home() { return {class: [], list: [item]}; },
            async search(ctx, wd) { return {list: wd === '山海' ? [item] : [{...item, vod_id: longId}]}; },
            async detail(ctx, id) {
                if (id !== item.vod_id && id !== longId) throw Error('原始影片 ID 丢失');
                return {list: [{...item, vod_play_from: '原画', vod_play_url: '正片$cp1.original'}]};
            },
            async play(ctx, flag, id) {
                if (flag !== '原画' || id !== 'cp1.original') throw Error('未还原线路或分集');
                return {parse: 0, url: 'https://fixture.invalid/mixed.mp4'};
            }
        };`);
    const sub = app.store.state.subscriptions[0];
    sub.instances = [script.id];
    const [site] = (await app.inject('/tvbox/' + sub.token)).json().sites;
    assert.equal(site.indexs, 1);
    assert.equal(site.searchable, 1);
    const web = await app.inject({url: '/watch/search', query: {wd: '山海'}});
    assert.deepEqual(web.json().groups.map(g => g.results[0].vod_id), ['cn1.original']);
    const root = '/cat/' + sub.token + '/api/' + script.id + '/';
    const call = (action, payload = {}) => app.inject({method: 'POST', url: root + action, payload});
    const home = (await call('home')).json().list[0];
    const found = (await call('search', {wd: '山海'})).json().list[0];
    assert.notEqual(home.vod_id, found.vod_id);
    const methods = [];
    const run = app.runner.run.bind(app.runner);
    app.runner.run = (...args) => { methods.push(args[1].wd ? 'search' : 'detail'); return run(...args); };
    const response = await call('detail', {id: [home.vod_id, found.vod_id]});
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(methods, ['search', 'detail', 'detail']);
    const list = response.json().list;
    assert.deepEqual(list.map(v => v.vod_play_from), ['片库 · 原画', '原画']);
    for (const vod of list) {
        const id = vod.vod_play_url.split('$')[1];
        const played = await call('play', {id, flag: vod.vod_play_from});
        assert.equal(played.statusCode, 200, played.body);
        assert.ok(new URL(played.json().url).pathname.includes('/media/' + script.id + '/'));
    }
    const long = (await call('search', {wd: '长标识'})).json().list[0].vod_id;
    assert.equal((await call('detail', {id: long})).statusCode, 200);
    assert.equal((await call('detail', {id: long + 'x'})).statusCode, 400);
    app.store.state.instances[0].searchable = false;
    assert.equal((await call('detail', {id: found.vod_id})).statusCode, 403);
    assert.equal((await call('play', {id: list[1].vod_play_url.split('$')[1]})).statusCode, 403);
});

test('猫影视导航：片名与年份须吻合，依次换批，忽略空线路和不支持搜索的源', async () => {
    const values = ['片单','禁用','不可搜','同名旧版','相似片名','无分集','匹配','匹配二','无关详情','后续'];
    const instances = values.map(id => ({id,name:id,scriptId:id,navigation:id==='片单',enabled:id!=='禁用',searchable:id!=='不可搜' && id!=='片单'}));
    const store = {state:{instances,scripts:values.map(id=>({id,engine:'dr3'}))},resolve:id=>({id})};
    const req = {sourceSignal:new AbortController().signal};
    const entry = {vod_name:'示例 第一季',vod_year:'2024'};
    const key = navigationCards({list:[entry]}).list[0].vod_id;
    const searched = [], details = [];
    const execute = async (_, {id}, q) => {
        const item = {vod_id:'1',vod_name:'示例第一季'};
        if (q.wd) {
            searched.push(id);
            assert.equal(q.wd,entry.vod_name);
            if (id==='同名旧版') item.vod_year='1990';
            if (id==='相似片名') item.vod_name+='特别篇';
        } else {
            details.push(id);
            if (id==='无关详情') item.vod_year=2019;
            if (id!=='无分集') item.vod_play_url='正片$ok';
        }
        return {list:[item]};
    };
    const result = await navigationDetail(req,store,{instances:values},execute,[key]);
    assert.deepEqual(searched,values.slice(3,9));
    assert.deepEqual(details,values.slice(5,9));
    assert.equal(result.list[0].vod_play_from,'匹配 · 线路 1$$$匹配二 · 线路 1');
    await assert.rejects(navigationDetail(req,store,{instances:values.slice(0,6)},execute,[key]),{statusCode:422});
});

test('猫影视导航：客户端断开立即结束等待，不再查询下一批', async () => {
    const ids = ['a', 'b', 'c', 'd'];
    const state = {
        instances: ids.map(id => ({id, scriptId: id, enabled: true, searchable: true})),
        scripts: ids.map(id => ({id, engine: 'dr3'})),
    };
    const controller = new AbortController();
    const key = navigationCards({list: [{vod_name: '热播片'}]}).list[0].vod_id;
    const queried = [];
    const result = navigationDetail({sourceSignal: controller.signal}, {state, resolve: id => id},
        {instances: ids}, (request, id) => {
            queried.push(id);
            return new Promise(resolve => request.sourceSignal.addEventListener('abort', () => resolve({list: []}), {once: true}));
        }, [key]);
    controller.abort();
    await assert.rejects(result, {statusCode: 499});
    assert.deepEqual(queried, ['a', 'b', 'c']);
});
