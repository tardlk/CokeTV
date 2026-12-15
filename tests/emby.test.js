import {ruleFixture} from './helpers/drpy3-fixture.js';
import {test} from 'node:test';
import {loadImage} from '@napi-rs/canvas';
import {defaultPoster} from '../src/poster-image.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createApp} from '../src/server.js';
import {EmbyStore} from '../src/emby/store.js';

async function fixture(t,coverRequest) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'coketv-emby-'));
    let app = await createApp({directory, seed: false,coverRequest});
    t.after(async () => {await app.close(); await fs.rm(directory, {recursive: true, force: true});});
    const password = 'admin-emby-fixture';
    await app.inject({method:'POST', url:'/admin/access/setup', payload:{password, confirmPassword:password}});
    const headers = {authorization:'Basic ' + Buffer.from(':' + password).toString('base64')};
    const admin = async (url, payload, method = payload === undefined ? 'GET' : 'POST') => {
        const response = await app.inject({url:'/admin/emby' + url, method, headers, ...(payload === undefined ? {} : {payload})});
        assert.equal(response.statusCode,200,response.body); return response.json();
    };
    const script = await app.store.saveScript('dr3','emby-fixture.js',ruleFixture('var rule={};'));
    const source = app.store.state.instances.find(s => s.scriptId === script.id);
    app.store.state.subscriptions.push({id:'viewer-sub',name:'观看范围',token:'subscription-secret',enabled:true,instances:[source.id]});
    await app.store.persist();
    const run = async (_source, q) => q.play ? {url:'https://example.invalid/video.mp4',header:{Cookie:'private-media-cookie'},parse:0} : q.ac === 'detail'
        ? {list:[{vod_id:q.ids,vod_name:'剧集 '+q.ids,vod_pic:'',vod_content:'简介',vod_play_from:'高清$$$超清',vod_play_url:'第1集$https://example.invalid/one.mp4#第2集$https://example.invalid/two.mp4$$$第1集$https://example.invalid/one-hd.mp4#第2集$https://example.invalid/two-hd.mp4'}]}
        : {class:[{type_id:'tv',type_name:'剧集'}],list:[{vod_id:'one',vod_name:'剧集 one'},{vod_id:'two',vod_name:'剧集 two'}]};
    app.runner.run = run;
    return {directory, admin, source, get app(){return app;}, async restart(){await app.close();app=await createApp({directory,seed:false});app.runner.run=run;}};
}
async function provision(f,{kind='Series'}={}) {
    const library = await f.admin('/libraries',{name:'电视剧',sourceId:f.source.id,kind,category:'tv',pages:1,maxItems:10});
    const job = await f.admin(`/libraries/${library.id}/sync`,{});
    for(let attempt=0;attempt<100;attempt++) {
        const status = await f.admin('/jobs/'+job.id);
        if(status.status==='complete') break;
        assert.notEqual(status.status,'failed',JSON.stringify(status));
        await new Promise(resolve=>setTimeout(resolve,10));
        if(attempt===99) assert.fail('同步没有结束');
    }
    const login = await f.app.inject({method:'POST',url:'/emby/Users/AuthenticateByName',headers:{'x-emby-authorization':'MediaBrowser Client="Infuse-Direct", DeviceId="fixture-device", Device="iPhone", Version="8.5.3"'},payload:{Username:'coke',Pw:'subscription-secret'}});
    assert.equal(login.statusCode,200,login.body);
    return {user:{id:login.json().User.Id},library,login:login.json(),headers:{'x-emby-token':login.json().AccessToken}};
}
test('Emby为订阅输出，无全局开关；未访问协议前零数据库/账户，管理仍鉴权',async t=>{
    const f=await fixture(t);
    await assert.rejects(fs.access(path.join(f.directory,'emby','emby.sqlite')));
    assert.equal((await f.app.inject('/emby/System/Info/Public')).statusCode,200);
    assert.equal((await f.app.inject('/admin/emby')).statusCode,401);
    const state=await f.admin('');assert.equal(state.enabled,undefined);assert.equal(state.users,undefined);assert.equal(state.login.username,'coke');assert.equal(state.basePath,'');assert.deepEqual(state.libraries,[]);
    assert.equal((await f.app.inject({method:'PUT',url:'/admin/emby',payload:{enabled:true}})).statusCode,404);
});
test('Infuse目录/分集/多版本、实际收藏/续播/下一集和退出撤销',async t=>{
    const f=await fixture(t),p=await provision(f);
    const get=async url=>{const r=await f.app.inject({url,headers:p.headers});assert.equal(r.statusCode,200,r.body);return r.json();};
    assert.equal(p.login.SessionInfo.Client,'Infuse-Direct');assert.equal(p.login.User.Policy.IsAdministrator,false);
    const views=await get(`/Users/${p.user.id}/Views`);assert.equal(views.Items[0].Id,p.library.id);
    const folders=await get('/Library/VirtualFolders');assert.equal(folders[0].ItemId,p.library.id);assert.equal(folders[0].CollectionType,'tvshows');
    const preferences=await get('/DisplayPreferences/usersettings');assert.deepEqual(preferences.CustomPrefs,{});
    assert.equal((await f.app.inject({method:'POST',url:'/DisplayPreferences/usersettings',headers:p.headers,payload:{CustomPrefs:{view:'list'}}})).statusCode,204);
    assert.equal((await get('/DisplayPreferences/usersettings')).CustomPrefs.view,'list');
    const series=await get('/emby/Items?IncludeItemTypes=Series&Recursive=true&StartIndex=0&Limit=1');
    assert.equal(series.TotalRecordCount,2);assert.equal(series.Items.length,1);
    const id=series.Items[0].Id;
    const episodes=await get(`/emby/Shows/${id}/Episodes?Fields=Etag,MediaSources,AlternateMediaSources,Genres,Overview,ParentId,ProviderIds`);
    assert.equal(episodes.Items.length,2);const ep=episodes.Items[0];
    for(const key of ['Etag','Genres','Overview','ParentId','SeriesId','SeasonId','MediaSources'])assert.ok(key in ep,key);
    assert.equal(ep.MediaSources.length,2);assert.equal(ep.MediaSources[0].SupportsTranscoding,false);
    assert.equal(JSON.stringify(episodes).includes('private-media-cookie'),false);
    assert.equal(JSON.stringify(episodes).includes('subscription-secret'),false);
    assert.equal((await f.app.inject({method:'POST',url:`/Users/${p.user.id}/FavoriteItems/${id}`,headers:p.headers})).statusCode,200);
    assert.equal((await get('/Items?Filters=IsFavorite&Recursive=true')).Items[0].Id,id);
    const info=await f.app.inject({method:'POST',url:`/Items/${ep.Id}/PlaybackInfo`,headers:p.headers,payload:{MediaSourceId:ep.MediaSources[1].Id}});
    assert.equal(info.statusCode,200,info.body);const play=info.json();assert.ok(play.PlaySessionId);
    const progress=await f.app.inject({method:'POST',url:'/Sessions/Playing/Progress',headers:p.headers,payload:{ItemId:ep.Id,PlaySessionId:play.PlaySessionId,PositionTicks:120000000}});
    assert.equal(progress.statusCode,204,progress.body);
    const progressLog=f.app.runner.logs.find(entry=>entry.event==='client.request'&&entry.operation==='播放进度');
    assert.equal(progressLog.client,'Infuse-Direct');assert.equal(progressLog.device,'iPhone');
    assert.equal(progressLog.title,'剧集 one');assert.equal(progressLog.episode,'第1集');
    assert.equal(progressLog.subscription,'观看范围');
    assert.equal(JSON.stringify(f.app.runner.logs).includes(p.login.AccessToken),false);
    assert.equal(JSON.stringify(f.app.runner.logs).includes('subscription-secret'),false);
    assert.equal((await get(`/Users/${p.user.id}/Items/Resume`)).Items[0].UserData.PlaybackPositionTicks,120000000);
    assert.equal((await f.app.inject({method:'POST',url:`/Users/${p.user.id}/PlayedItems/${ep.Id}`,headers:p.headers})).statusCode,200);
    assert.equal((await get('/Shows/NextUp')).Items[0].Id,episodes.Items[1].Id);
    const stream=play.MediaSources[0].DirectStreamUrl;
    assert.match(stream,/Videos/);assert.equal(info.body.includes('private-media-cookie'),false);
    const logout=await f.app.inject({method:'POST',url:'/Sessions/Logout',headers:p.headers});assert.equal(logout.statusCode,204);
    assert.equal((await f.app.inject({url:stream,headers:p.headers})).statusCode,401);
});
test('稳定ID/订阅观看身份跨重启；订阅Token不复制入Emby库，会话仅存哈希',async t=>{
    const f=await fixture(t),p=await provision(f);
    const request=async url=>f.app.inject({url,headers:p.headers});
    const before=(await request('/Items?Recursive=true')).json();
    await f.restart();
    assert.deepEqual((await request('/Items?Recursive=true')).json().Items.map(i=>i.Id),before.Items.map(i=>i.Id));
    const bytes=await fs.readFile(path.join(f.directory,'emby','emby.sqlite'));
    assert.equal(bytes.includes(Buffer.from('subscription-secret')),false);assert.equal(bytes.includes(Buffer.from(p.login.AccessToken)),false);
    assert.equal((await fs.stat(path.join(f.directory,'emby','emby.sqlite'))).mode&0o777,0o600);
    assert.equal((await request('/Users/not-mine/Views')).statusCode,403);
    const sub=f.app.store.state.subscriptions.find(s=>s.id==='viewer-sub');sub.instances=[];
    assert.equal((await request('/Items?Recursive=true')).json().Items.length,0);
    sub.instances=[f.source.id];sub.token='rotated';
    assert.equal((await request('/Items')).statusCode,401);
});

test('Emby媒体实际GET/HEAD/Range及多层HLS保持私密头和撤销范围',async t=>{
    const secret='emby-private-upstream-cookie',seen=[];
    const upstream=http.createServer((req,res)=>{
        seen.push(req.url);assert.equal(req.headers.cookie,secret);assert.equal(req.headers.authorization,undefined);
        if(req.url==='/master.m3u8'){res.setHeader('Content-Type','application/vnd.apple.mpegurl');res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nchild.m3u8\n');}
        else if(req.url==='/child.m3u8'){res.setHeader('Content-Type','application/vnd.apple.mpegurl');res.end('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:10,\nsegment.ts\n');}
        else if(req.headers.range){res.writeHead(206,{'Content-Range':'bytes 2-5/10','Content-Type':'video/mp4','Content-Length':4});res.end('2345');}
        else {res.setHeader('Content-Type','application/octet-stream');res.end('0123456789');}
    });
    await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>upstream.close(resolve)));
    const f=await fixture(t),p=await provision(f);
    await f.app.listen({port:0,host:'127.0.0.1'});const base=`http://127.0.0.1:${f.app.server.address().port}`;p.headers.host=new URL(base).host;
    const raw=f.app.runner.run;let hls=false;
    f.app.runner.run=async(s,q)=>q.play?{parse:0,url:`http://127.0.0.1:${upstream.address().port}/${hls?'master.m3u8':'media.mp4'}`,header:{Cookie:secret}}:raw(s,q);
    const list=(await f.app.inject({url:'/Items?IncludeItemTypes=Episode&Recursive=true',headers:p.headers})).json();const item=list.Items[0];
    const info=(await f.app.inject({method:'POST',url:`/Items/${item.Id}/PlaybackInfo`,headers:p.headers,payload:{}})).json();
    const stream=info.MediaSources[0].DirectStreamUrl;
    const response=await fetch(stream,{headers:{Range:'bytes=2-5',Cookie:'caller-cookie'}});assert.equal(response.status,206);assert.equal(await response.text(),'2345');
    const head=await fetch(stream,{method:'HEAD',headers:{Range:'bytes=2-5'}});assert.equal(head.status,206);assert.equal(await head.text(),'');
    hls=true;
    const master=await fetch(stream);assert.equal(master.status,200);const body=await master.text();
    assert.equal(body.includes(secret),false);assert.equal(body.includes('subscription-secret'),false);
    const childURL=body.split('\n').find(line=>line.startsWith('http'));
    const child=await fetch(childURL);const childBody=await child.text();assert.equal(child.status,200);
    const keyURL=childBody.match(/URI="([^"]+)"/)[1],segmentURL=childBody.split('\n').find(line=>line.startsWith('http'));
    assert.equal((await fetch(keyURL)).status,200);assert.equal((await fetch(segmentURL)).status,200);
    f.app.store.state.subscriptions.find(s=>s.id==='viewer-sub').instances=[];
    assert.equal((await fetch(keyURL)).status,403);assert.equal((await fetch(segmentURL)).status,403);
    assert.ok(seen.includes('/key.bin'));
});

test('Emby库根目录、元数据etag刷新、失败同步保持目录、订阅Token重置及冲突凭据',async t=>{
    const f=await fixture(t),p=await provision(f);
    const views=(await f.app.inject({url:`/Users/${p.user.id}/Views`,headers:p.headers})).json();
    const lib=views.Items[0];
    assert.equal((await f.app.inject({url:'/Items?ParentId='+lib.ParentId,headers:p.headers})).json().Items[0].Id,lib.Id);
    const before=(await f.app.inject({url:'/Items?IncludeItemTypes=Series&Recursive=true',headers:p.headers})).json().Items[0];
    const old=f.app.runner.run;
    f.app.runner.run=async(s,q)=>{const value=await old(s,q);if(q.ac==='detail')value.list[0].vod_content='更新简介';return value;};
    const sync=await f.admin(`/libraries/${p.library.id}/sync`,{});
    while(['running','queued'].includes((await f.admin('/jobs/'+sync.id)).status))await new Promise(r=>setTimeout(r,10));
    const after=(await f.app.inject({url:'/Items?IncludeItemTypes=Series&Recursive=true',headers:p.headers})).json().Items[0];
    assert.equal(before.Id,after.Id);assert.notEqual(before.Etag,after.Etag);
    f.app.runner.run=async()=>{throw Error('upstream-private-secret');};const failed=await f.admin(`/libraries/${p.library.id}/sync`,{});
    let status;do{await new Promise(r=>setTimeout(r,10));status=await f.admin('/jobs/'+failed.id);}while(['running','queued'].includes(status.status));
    assert.equal(status.status,'failed');assert.equal(JSON.stringify(status).includes('upstream-private-secret'),false);
    assert.equal((await f.app.inject({url:'/Items?IncludeItemTypes=Series&Recursive=true',headers:p.headers})).json().TotalRecordCount,2);
    assert.equal((await f.app.inject({url:'/Items?api_key='+ 'a'.repeat(43),headers:p.headers})).statusCode,401);
    f.app.store.state.subscriptions.find(s=>s.id==='viewer-sub').token='new-subscription-token';
    assert.equal((await f.app.inject({url:'/Items',headers:p.headers})).statusCode,401);
});

test('分页刷新期间固定目录快照，账号范围变化即时生效',async t=>{
    const f=await fixture(t),p=await provision(f);
    const read=async start=>(await f.app.inject({url:`/Items?IncludeItemTypes=Series&Recursive=true&StartIndex=${start}&Limit=1`,headers:p.headers})).json();
    const first=await read(0);assert.equal(first.TotalRecordCount,2);
    const old=f.app.runner.run;
    f.app.runner.run=async(s,q)=>{
        const value=await old(s,q);
        if(q.ac!=='detail'&&!q.play)value.list.push({vod_id:'zero',vod_name:'AAA'});
        if(q.ac==='detail'&&q.ids==='zero')value.list[0].vod_name='AAA';
        return value;
    };
    const job=await f.admin(`/libraries/${p.library.id}/sync`,{});
    for(let attempt=0;attempt<100;attempt++){const j=await f.admin('/jobs/'+job.id);if(j.status==='complete')break;assert.notEqual(j.status,'failed');await new Promise(r=>setTimeout(r,10));}
    const second=await read(1);assert.equal(second.TotalRecordCount,2);assert.notEqual(second.Items[0].Id,first.Items[0].Id);
    assert.equal((await read(0)).TotalRecordCount,3);
    f.app.store.state.subscriptions.find(s=>s.id==='viewer-sub').instances=[];
    assert.equal((await read(1)).TotalRecordCount,0);
});

test('分集不齐的多线路合并成一部剧，缺集线路只出现在实际提供的分集里',async t=>{
    const f=await fixture(t),original=f.app.runner.run;
    f.app.runner.run=async(s,q)=>{const value=await original(s,q);if(q.ac==='detail')value.list[0].vod_play_url='第1集$https://example.invalid/one.mp4#第2集$https://example.invalid/two.mp4$$$第2集$https://example.invalid/two-hd.mp4';return value;};
    const p=await provision(f);
    const response=await f.app.inject({url:'/Items?Recursive=true&IncludeItemTypes=Series',headers:p.headers});assert.equal(response.statusCode,200,response.body);
    const series=response.json().Items;assert.equal(series.length,2);assert.ok(series.every(i=>!i.Name.includes('[')));
    for(const item of series){
        const seasons=await f.app.inject({url:`/Shows/${item.Id}/Seasons`,headers:p.headers});assert.equal(seasons.json().Items.length,1);assert.equal(seasons.json().Items[0].IndexNumber,1);
        const episodes=await f.app.inject({url:`/Shows/${item.Id}/Episodes`,headers:p.headers});assert.equal(episodes.json().Items.length,2);
        assert.deepEqual(episodes.json().Items.map(e=>e.MediaSources.length),[1,2]);
    }
});

test('电影的全部线路及片段显示为一个条目的可选版本',async t=>{
    const f=await fixture(t),p=await provision(f,{kind:'Movie'});
    const response=await f.app.inject({url:'/Items?Recursive=true&IncludeItemTypes=Movie',headers:p.headers});assert.equal(response.statusCode,200,response.body);
    assert.equal(response.json().TotalRecordCount,2);
    const movie=response.json().Items[0];assert.equal(movie.MediaSources.length,4);assert.ok(!movie.Name.includes('['));
    assert.deepEqual(movie.MediaSources.map(v=>v.Name),['高清 · 第1集','高清 · 第2集','超清 · 第1集','超清 · 第2集']);
    const version=movie.MediaSources[3].Id;
    const play=await f.app.inject({url:'/Items/'+movie.Id+'/PlaybackInfo?MediaSourceId='+version,headers:p.headers});
    assert.equal(play.json().MediaSources.length,1);assert.equal(play.json().MediaSources[0].Id,version);
});

test('非编号分集按名称合并，保留预告和花絮且不把线路作为季',async t=>{
    const f=await fixture(t),run=f.app.runner.run;
    f.app.runner.run=async(...args)=>{const value=await run(...args);if(args[1].ac==='detail')value.list[0].vod_play_url='正片$https://example.invalid/a.mp4#预告$https://example.invalid/b.mp4$$$正片$https://example.invalid/c.mp4#花絮$https://example.invalid/d.mp4';return value;};
    const p=await provision(f);
    const series=(await f.app.inject({url:'/Items?Recursive=true&IncludeItemTypes=Series',headers:p.headers})).json();assert.equal(series.TotalRecordCount,2);
    const episodes=(await f.app.inject({url:'/Shows/'+series.Items[0].Id+'/Episodes',headers:p.headers})).json();
    assert.equal(episodes.TotalRecordCount,3);assert.equal(episodes.Items.find(i=>i.Name==='正片').MediaSources.length,2);
    assert.equal(new Set(episodes.Items.map(i=>i.SeasonId)).size,1);assert.equal(new Set(episodes.Items.map(i=>i.IndexNumber)).size,3);
});

test('根地址无需账号创建：coke+订阅Token定位唯一启用订阅，隔离观看状态并实时撤销',async t=>{
    const f=await fixture(t),p=await provision(f);
    assert.equal((await f.app.inject('/System/Info/Public')).statusCode,200);
    const login=async(token,username='coke')=>f.app.inject({method:'POST',url:'/Users/AuthenticateByName',payload:{Username:username,Pw:token}});
    const original=await login('subscription-secret');assert.equal(original.statusCode,200,original.body);
    assert.equal(original.json().User.Name,'coke');assert.equal(original.json().User.Id,p.user.id);
    const info=await f.admin('');assert.equal(info.users,undefined);assert.equal(info.basePath,'');assert.equal(JSON.stringify(info).includes('subscription-secret'),false);
    assert.equal((await login('subscription-secret','viewer')).statusCode,401);
    assert.equal((await login('wrong-token')).statusCode,401);
    // The old administration surface must no longer create independent accounts.
    assert.equal((await f.app.inject({method:'POST',url:'/admin/emby/users',payload:{name:'other',password:'irrelevant-password'}})).statusCode,404);
    const item=(await f.app.inject({url:'/Items?Recursive=true&IncludeItemTypes=Series',headers:p.headers})).json().Items[0];
    await f.app.inject({method:'POST',url:`/Users/${p.user.id}/FavoriteItems/${item.Id}`,headers:p.headers});
    const other={id:'other-sub',name:'其他订阅',token:'x',enabled:true,instances:[]};f.app.store.state.subscriptions.push(other);
    const second=await login('x');assert.equal(second.statusCode,200,second.body);assert.notEqual(second.json().User.Id,p.user.id);
    const secondHeaders={'x-emby-token':second.json().AccessToken};
    assert.equal((await f.app.inject({url:'/Items?Recursive=true',headers:secondHeaders})).json().Items.length,0);
    assert.equal((await f.app.inject({url:`/Users/${p.user.id}/Views`,headers:secondHeaders})).statusCode,403);
    other.instances=[f.source.id];
    const secondFavorite=await f.app.inject({url:'/Items?Recursive=true&Filters=IsFavorite',headers:secondHeaders});assert.equal(secondFavorite.json().Items.length,0);
    const sub=f.app.store.state.subscriptions.find(s=>s.id==='viewer-sub');sub.token='changed-token';
    assert.equal((await f.app.inject({url:'/Items',headers:p.headers})).statusCode,401);assert.equal((await login('subscription-secret')).statusCode,401);
    const changed=await login('changed-token');assert.equal(changed.statusCode,200,changed.body);assert.equal(changed.json().User.Id,p.user.id);
    const newHeaders={'x-emby-token':changed.json().AccessToken};
    assert.equal((await f.app.inject({url:'/Items?Recursive=true&Filters=IsFavorite',headers:newHeaders})).json().Items[0].Id,item.Id);
    sub.enabled=false;assert.equal((await login('changed-token')).statusCode,401);assert.equal((await f.app.inject({url:'/Items',headers:newHeaders})).statusCode,401);
    sub.enabled=true;other.token=sub.token;
    assert.equal((await login(sub.token)).statusCode,401);assert.equal((await f.app.inject({url:'/Items',headers:newHeaders})).statusCode,401);
    other.enabled=false;assert.equal((await login(sub.token)).statusCode,401,'重复Token即使一个订阅停用也不能任意选择');
    other.token='other-token';f.app.store.state.subscriptions=f.app.store.state.subscriptions.filter(s=>s.id!==sub.id);
    assert.equal((await f.app.inject({url:'/Items',headers:newHeaders})).statusCode,401);
});

test('订阅直接输出Emby：免开关/建库，按订阅源自动准备目录并持久复用',async t=>{
    const f=await fixture(t);let calls=0;const original=f.app.runner.run;
    f.app.runner.run=async(...args)=>{calls++;return original(...args);};
    assert.equal((await f.app.inject('/System/Info/Public')).statusCode,200);
    assert.equal(calls,0,'匿名探测不能执行源');
    assert.equal((await f.app.inject({method:'POST',url:'/Users/AuthenticateByName',payload:{Username:'coke',Pw:'invalid'}})).statusCode,401);
    assert.equal(calls,0);
    const login=await f.app.inject({method:'POST',url:'/Users/AuthenticateByName',payload:{Username:'coke',Pw:'subscription-secret'}});assert.equal(login.statusCode,200,login.body);
    const headers={'x-emby-token':login.json().AccessToken};
    const views=await f.app.inject({url:`/Users/${login.json().User.Id}/Views`,headers});assert.equal(views.statusCode,200,views.body);assert.equal(views.json().Items.length,2);
    assert.deepEqual(views.json().Items.map(i=>i.CollectionType).sort(),['movies','tvshows']);
    const root=await f.app.inject({url:`/Users/${login.json().User.Id}/Items//`,headers});assert.equal(root.statusCode,200,root.body);assert.equal(root.json().Type,'UserRootFolder');
    const list=await f.app.inject({url:'/Items?Recursive=true&IncludeItemTypes=Series',headers});assert.equal(list.statusCode,200,list.body);assert.equal(list.json().TotalRecordCount,2);
    const first=list.json().Items[0];const episodes=await f.app.inject({url:`/Shows/${first.Id}/Episodes`,headers});assert.equal(episodes.json().Items.length,2);
    const folder=views.json().Items.find(i=>i.CollectionType==='tvshows');
    const folderInfo=await f.app.inject({url:`/Users/${login.json().User.Id}/Items/${folder.Id}`,headers});assert.equal(folderInfo.statusCode,200,folderInfo.body);
    const children=await f.app.inject({url:`/Items?ParentId=${folder.Id}`,headers});assert.equal(children.json().TotalRecordCount,2);
    const before=calls;await f.app.inject({url:'/Items?Recursive=true',headers});assert.equal(calls,before,'读取有效缓存不能再次执行全部源');
    await f.restart();const same=await f.app.inject({url:'/Items?Recursive=true&IncludeItemTypes=Series',headers});assert.equal(same.json().Items[0].Id,first.Id);
    const prepare=await f.app.inject({method:'POST',url:'/admin/subscriptions/viewer-sub/emby/prepare',headers:{authorization:'Basic '+Buffer.from(':admin-emby-fixture').toString('base64')},payload:{}});
    assert.equal(prepare.statusCode,200,prepare.body);assert.equal(prepare.json().sources,1);assert.equal(prepare.json().ready,1);
});

test('Emby客户端的camelCase查询正确限定目录、搜索、分页和播放版本',async t=>{
    const f=await fixture(t),original=f.app.runner.run;
    f.app.runner.run=async(...args)=>{
        const result=await original(...args);
        if(args[1].ac==='detail')result.list[0].vod_name=args[1].ids==='one'?'老友记':'其他剧集';
        return result;
    };
    const p=await provision(f);
    const get=async url=>{const r=await f.app.inject({url,headers:p.headers});assert.equal(r.statusCode,200,r.body);return r.json();};
    const search=await get('/emby/Users/'+p.user.id+'/Items?searchTerm='+encodeURIComponent('老友记')+'&recursive=true&includeItemTypes=Series');
    assert.equal(search.TotalRecordCount,1);assert.equal(search.Items[0].Name,'老友记');
    const empty=await get('/emby/Items?searchTerm=missing&recursive=true');assert.equal(empty.TotalRecordCount,0);
    const children=await get('/emby/Items?parentId='+p.library.id+'&recursive=true&includeItemTypes=Series&sortOrder=Descending&startIndex=1&limit=1');
    const canonical=await get('/emby/Items?ParentId='+p.library.id+'&Recursive=true&IncludeItemTypes=Series&SortOrder=Descending&StartIndex=1&Limit=1');
    assert.deepEqual(children,canonical);assert.equal(children.TotalRecordCount,2);assert.equal(children.Items.length,1);assert.equal(children.StartIndex,1);
    const hints=await get('/emby/Search/Hints?searchTerm='+encodeURIComponent('老友记'));
    assert.equal(hints.TotalRecordCount,1);assert.equal(hints.SearchHints[0].Name,'老友记');
    const episodes=await get('/emby/Shows/'+search.Items[0].Id+'/Episodes');const ep=episodes.Items[0],version=ep.MediaSources[1].Id;
    const playback=await get('/emby/Items/'+ep.Id+'/PlaybackInfo?mediaSourceId='+version);
    assert.equal(playback.MediaSources.length,1);assert.equal(playback.MediaSources[0].Id,version);
    const conflict=await f.app.inject({url:'/emby/Items?SearchTerm=one&searchTerm=two',headers:p.headers});assert.equal(conflict.statusCode,400);
    const wrongUser=await f.app.inject({url:'/emby/Items?USERID=another-user',headers:p.headers});assert.equal(wrongUser.statusCode,403);
    const conflictingToken=await f.app.inject({url:'/emby/Items?api_key='+'x'.repeat(43),headers:p.headers});assert.equal(conflictingToken.statusCode,401);
});

test('Emby自动电影/剧集视图支持小写查询且不泄漏其他视图条目',async t=>{
    const f=await fixture(t);
    const login=await f.app.inject({method:'POST',url:'/Users/AuthenticateByName',payload:{Username:'coke',Pw:'subscription-secret'}});
    const headers={'x-emby-token':login.json().AccessToken};
    const views=await f.app.inject({url:'/Users/'+login.json().User.Id+'/Views',headers});
    const series=views.json().Items.find(i=>i.CollectionType==='tvshows'),movie=views.json().Items.find(i=>i.CollectionType==='movies');
    const get=async query=>{const r=await f.app.inject({url:'/Items?'+query,headers});assert.equal(r.statusCode,200,r.body);return r.json();};
    const children=await get('parentid='+series.Id+'&recursive=true&includeitemtypes=Series');
    assert.equal(children.TotalRecordCount,2);assert.ok(children.Items.every(i=>i.ParentId===series.Id&&i.Type==='Series'));
    assert.equal((await get('parentId='+movie.Id+'&recursive=true&includeItemTypes=Movie')).TotalRecordCount,0);
});

test('Emby读取单个媒体库不扫描其他目录，也不逐条查询媒体库权限',async t=>{
    const f=await fixture(t),run=f.app.runner.run;
    f.app.runner.run=async(...args)=>{
        const result=await run(...args);
        if(args[1].ac==='detail')result.list[0].vod_play_url=Array.from({length:180},(_,i)=>`第${i+1}集$https://example.invalid/${i}.mp4`).join('#');
        return result;
    };
    const p=await provision(f),other=await f.admin('/libraries',{name:'其他目录',sourceId:f.source.id,kind:'Series',pages:1,maxItems:10});
    const job=await f.admin('/libraries/'+other.id+'/sync',{});
    for(let attempt=0;attempt<100;attempt++) {
        const status=await f.admin('/jobs/'+job.id);if(status.status==='complete')break;
        assert.notEqual(status.status,'failed',JSON.stringify(status));await new Promise(resolve=>setTimeout(resolve,10));
        if(attempt===99)assert.fail('同步没有结束');
    }
    const originalGet=EmbyStore.prototype.get,originalAll=EmbyStore.prototype.all;
    let libraryGets=0,otherScans=0;
    EmbyStore.prototype.get=function(namespace,...args){if(namespace==='libraries')libraryGets++;return originalGet.call(this,namespace,...args);};
    EmbyStore.prototype.all=function(namespace,...args){if(namespace==='catalog:'+other.id)otherScans++;return originalAll.call(this,namespace,...args);};
    try {
        const response=await f.app.inject({url:'/Items?ParentId='+p.library.id+'&Recursive=true&IncludeItemTypes=Episode&Limit=10',headers:p.headers});
        assert.equal(response.statusCode,200,response.body);assert.equal(response.json().TotalRecordCount,360);
        assert.equal(response.json().Items.length,10);assert.equal(otherScans,0,'打开一个媒体库不读取其他媒体库的分集');
        assert.ok(libraryGets<10,`权限校验不应随分集数逐条读取数据库，实际 ${libraryGets} 次`);
    }finally{EmbyStore.prototype.get=originalGet;EmbyStore.prototype.all=originalAll;}
});

test('Emby准备大量分集时批量持久化稳定ID，避免逐条自动提交阻塞HTTP',async t=>{
    const f=await fixture(t),originalPut=EmbyStore.prototype.put,originalTransaction=EmbyStore.prototype.transaction;
    let depth=0,identities=0,unbatched=0;
    EmbyStore.prototype.transaction=function(fn){return originalTransaction.call(this,()=>{depth++;try{return fn();}finally{depth--;}});};
    EmbyStore.prototype.put=function(namespace,...args){if(namespace==='identity'){identities++;if(!depth)unbatched++;}return originalPut.call(this,namespace,...args);};
    try{await provision(f);assert.ok(identities>10);assert.equal(unbatched,0,'作品稳定ID必须批量写入，不能逐条触发磁盘提交');}
    finally{EmbyStore.prototype.put=originalPut;EmbyStore.prototype.transaction=originalTransaction;}
});

test('Infuse 首页、详情、附加内容、分季和续播按需查询，撤销源后即时失效',async t=>{
    const f=await fixture(t),p=await provision(f);
    const root='/Users/'+p.user.id+'/Items';
    const get=async(url,status=200)=>{
        const response=await f.app.inject({url,headers:p.headers});
        assert.equal(response.statusCode,status,response.body);
        return response.json();
    };
    const all=EmbyStore.prototype.all,lookup=EmbyStore.prototype.get;
    const scans=[];
    let stateReads=0;
    t.mock.method(EmbyStore.prototype,'all',function(namespace){
        if(namespace.startsWith('catalog:')||namespace==='userdata')scans.push(namespace);
        return all.call(this,namespace);
    });
    t.mock.method(EmbyStore.prototype,'get',function(namespace,id){
        if(namespace==='userdata')stateReads++;
        return lookup.call(this,namespace,id);
    });
    const latest=await get(root+'/Latest?ParentId='+p.library.id+'&StartIndex=0&Limit=20');
    assert.equal(latest.length,2);
    assert.ok(latest.every(i=>i.Type==='Series'));
    const series=latest[0].Id;
    assert.equal((await get(root+'/'+series)).ParentId,p.library.id);
    assert.deepEqual(await get(root+'/'+series+'/LocalTrailers'),[]);
    assert.deepEqual(await get(root+'/'+series+'/SpecialFeatures'),[]);
    assert.deepEqual(await get('/emby/items/'+series+'/specialfeatures'),[]);
    await get(root+'/missing/SpecialFeatures',404);
    assert.equal((await f.app.inject('/Items/'+series+'/SpecialFeatures')).statusCode,401);
    const seasons=await get('/Shows/'+series+'/Seasons?StartIndex=0&Limit=200');
    assert.equal(seasons.TotalRecordCount,1);
    const episodes=await get('/Shows/'+series+'/Episodes?SeasonId='+seasons.Items[0].Id);
    assert.equal(episodes.TotalRecordCount,2);
    assert.ok(episodes.Items.every(ep=>ep.SeriesId===series&&ep.MediaSources.length===2));
    assert.equal((await get(root+'/Resume?Limit=40&Recursive=true')).TotalRecordCount,0);
    assert.equal((await get('/Shows/NextUp')).TotalRecordCount,0);
    assert.ok(stateReads<=1,'仅单项详情允许单独读取观看状态');
    const progress=await f.app.inject({method:'POST',url:'/Sessions/Playing/Progress',headers:p.headers,
        payload:{ItemId:episodes.Items[0].Id,PositionTicks:123456}});
    assert.equal(progress.statusCode,204);
    const resume=await get(root+'/Resume?Limit=40&Recursive=true');
    assert.equal(resume.TotalRecordCount,1);
    assert.equal(resume.Items[0].UserData.PlaybackPositionTicks,123456);
    assert.equal((await get('/Shows/NextUp')).Items[0].Id,episodes.Items[0].Id);
    assert.deepEqual(scans,[],'上述请求不能读取整库目录或所有用户记录');
    f.app.store.state.subscriptions.find(s=>s.id==='viewer-sub').instances=[];
    for(const url of [root+'/'+series,root+'/'+series+'/SpecialFeatures','/Shows/'+series+'/Episodes'])await get(url,404);
    assert.equal((await get(root+'/Resume')).TotalRecordCount,0);
    assert.equal((await get('/Shows/NextUp')).TotalRecordCount,0);
});

test('Infuse 混合媒体库投影、最近观看顺序和用户进度在重启后保持隔离',async t=>{
    const f=await fixture(t),original=f.app.runner.run;
    f.app.runner.run=async(...args)=>{
        const data=await original(...args);
        if(args[1].ac==='detail'&&args[1].ids==='one')data.list[0].type_name='电影';
        return data;
    };
    const login=async Pw=>(await f.app.inject({method:'POST',url:'/Users/AuthenticateByName',payload:{Username:'coke',Pw}})).json();
    const first=await login('subscription-secret');
    const call=async(url,session=first,payload)=>{
        const response=await f.app.inject({url,headers:{'x-emby-token':session.AccessToken},
            ...(payload?{method:'POST',payload}:{})});
        assert.equal(response.statusCode,payload?204:200,response.body);
        if(!payload)return response.json();
    };
    const views=(await call('/Users/'+first.User.Id+'/Views')).Items;
    const movies=views.find(v=>v.CollectionType==='movies'),shows=views.find(v=>v.CollectionType==='tvshows');
    const movie=(await call('/Items?ParentId='+movies.Id)).Items[0];
    const series=(await call('/Items?ParentId='+shows.Id)).Items[0];
    assert.equal((await call('/Items/'+movie.Id)).ParentId,movies.Id);
    assert.equal((await call('/Items/'+series.Id)).ParentId,shows.Id);
    const ep=(await call('/Shows/'+series.Id+'/Episodes')).Items[0];
    for(const item of [ep,movie])await call('/Sessions/Playing/Progress',first,{ItemId:item.Id,PositionTicks:400});
    await f.restart();
    const resume='/Users/'+first.User.Id+'/Items/Resume';
    assert.deepEqual((await call(resume)).Items.map(i=>i.Id),[movie.Id,ep.Id]);
    assert.deepEqual((await call(resume+'?ParentId='+shows.Id)).Items.map(i=>i.Id),[ep.Id]);
    assert.deepEqual((await call(resume+'?ParentId='+movies.Id)).Items.map(i=>i.Id),[movie.Id]);
    f.app.store.state.subscriptions.push({id:'another',name:'另一订阅',token:'another-secret',enabled:true,instances:[f.source.id]});
    const second=await login('another-secret');
    assert.equal((await call('/Users/'+second.User.Id+'/Items/Resume',second)).TotalRecordCount,0);
    assert.equal((await call('/Shows/NextUp',second)).TotalRecordCount,0);
    assert.equal((await call('/Items/'+movie.Id,second)).UserData.PlaybackPositionTicks,0);
});

test('Infuse 媒体库封面按名称和类别生成，保留鉴权和缓存更新',async t=>{
    const f=await fixture(t),p=await provision(f);
    const views=async()=> (await f.app.inject({url:'/emby/Users/'+p.user.id+'/Views',headers:p.headers})).json().Items;
    const [folder]=await views();
    assert.equal(folder.PrimaryImageAspectRatio,16/9);
    assert.ok(folder.ImageTags.Primary);
    const url='/emby/Items/'+folder.Id+'/Images/Primary?maxWidth=400&tag='+folder.ImageTags.Primary;
    const get=async()=>f.app.inject({url,headers:p.headers});
    const first=await get(),image=await loadImage(first.rawPayload);
    assert.equal(first.statusCode,200);assert.equal(image.width/image.height,16/9);
    assert.deepEqual((await get()).rawPayload,first.rawPayload);
    assert.equal((await f.app.inject({url})).statusCode,401);
    assert.equal((await f.app.inject({url:url.replace('Primary','Backdrop'),headers:p.headers})).statusCode,404);
    await f.admin('/libraries/'+folder.Id,{name:'改名后的片库'},'PUT');
    const [renamed]=await views();
    assert.equal(renamed.Id,folder.Id);
    assert.notEqual(renamed.ImageTags.Primary,folder.ImageTags.Primary);
    assert.notEqual(renamed.Etag,folder.Etag);
    assert.notDeepEqual((await get()).rawPayload,first.rawPayload);
    f.app.store.state.subscriptions.find(s=>s.id==='viewer-sub').instances=[];
    assert.equal((await get()).statusCode,404);
});

test('Emby 普通海报按需取列表原图，保留来源头，按字节识别，故障和空图生成片名卡',async t=>{
    const calls=[],upstream='https://images.invalid/';
    const f=await fixture(t,async options=>{
        calls.push(options);
        if(options.url.endsWith('reset'))throw Error('read ECONNRESET');
        if(options.url.endsWith('bad'))return {status:200,data:Buffer.from('<html>error</html>')};
        return {status:200,data:defaultPoster.bytes,headers:{'content-type':'application/octet-stream'}};
    });
    const ids=['good','reset','bad','missing'];
    let actions=0,revision='first';
    f.app.runner.run=async(_s,q)=>{
        if(q.action){actions++;return {};}
        if(q.ac==='detail')return {list:[{vod_name:'测试影片 '+q.ids,vod_id:q.ids,
            vod_pic:['reset','bad'].includes(q.ids)?upstream+q.ids:'',
            vod_play_from:'线路',vod_play_url:'正片$https://example.invalid/a.mp4'}]};
        return {list:ids.map(id=>({vod_id:id,vod_pic:id==='good'?upstream+revision+'@Referer=https://site.invalid/a':''}))};
    };
    const p=await provision(f,{kind:'Movie'});
    const rows=async()=> (await f.app.inject({url:'/Items?Recursive=true&IncludeItemTypes=Movie',headers:p.headers})).json().Items;
    const items=await rows();
    assert.equal(items.length,4);
    assert.ok(items.every(i=>i.ImageTags.Primary&&i.ImageTags.Primary!==i.Id));
    assert.equal(calls.length,0);
    const byName=id=>items.find(i=>i.Name==='测试影片 '+id);
    const pathFor=id=>'/Items/'+byName(id).Id+'/Images/Primary?tag=old&url=http://localhost/';
    const headers={...p.headers,cookie:'secret=1',range:'bytes=0-10'};
    const base=await f.app.listen({host:'127.0.0.1',port:0});
    const get=id=>f.app.inject({url:pathFor(id),headers:{...headers,host:new URL(base).host}});
    const head=await fetch(base+pathFor('good'),{headers,method:'HEAD'});
    assert.equal(head.status,200);assert.equal(head.body,null);
    const good=await get('good');assert.equal(good.headers['content-type'],'image/jpeg');
    assert.deepEqual(good.rawPayload,defaultPoster.bytes);
    assert.equal(calls.length,1);assert.equal(calls[0].url,upstream+'first');
    assert.deepEqual(calls[0].headers,{'User-Agent':'Mozilla/5.0',Referer:'https://site.invalid/a'});
    const outputs=new Set();
    for(const id of ids.slice(1)) {
        const result=await get(id);assert.equal(result.statusCode,200);
        assert.equal(result.headers['content-type'],'image/jpeg');
        assert.equal(result.headers['cache-control'],'private, max-age=60');
        assert.equal((await loadImage(result.rawPayload)).width,320);
        assert.notDeepEqual(result.rawPayload,defaultPoster.bytes);
        outputs.add(result.rawPayload.toString('base64'));
    }
    assert.equal(outputs.size,3);assert.equal(calls.length,3);assert.equal(actions,0);
    revision='second';
    const job=await f.admin('/libraries/'+p.library.id+'/sync',{});
    for(let n=0;n<100;n++) {
        if((await f.admin('/jobs/'+job.id)).status==='complete')break;
        await new Promise(r=>setTimeout(r,10));
    }
    const same=(await rows()).find(i=>i.Id===byName('good').Id);
    assert.notEqual(same.ImageTags.Primary,byName('good').ImageTags.Primary);
    await get('good');assert.equal(calls.at(-1).url,upstream+'second');
});

for(const [provider,kind] of [['guangya','Movie'],['115','Series']]) {
    test(`Emby ${provider} 网盘按文件身份跨线路播放，拒绝同名替换和跨分享误播`,async t=>{
        const f=await fixture(t),disk=f.app.netdisk;
        let origin=provider==='115'?'https://115.com/s/':'https://www.guangyapan.com/s/';
        let order=['A','B'],labels=['版本1','版本2'],fileId='101';
        const played=[];
        for(const [service,account,key] of [[disk.pan,disk.accounts,'115'],[disk.guangya,disk.guangyaAccounts,'guangya']]){
            account.status=()=>({connected:true,revision:key+':fixture'});
            service.listShare=async url=>{
                const share=new URL(url).pathname.split('/').pop();
                return [{name:'第1集.mkv',fileId:share==='A'?fileId:'101',...(key==='115'?{shareCode:share}:{shareId:share})}];
            };
            service.resolveFile=async file=>{
                played.push([key,file.shareCode||file.shareId,file.fileId]);
                return {url:'https://203.0.113.1/fixture.mkv',headers:{}};
            };
        }
        f.app.runner.run=async(_source,q)=>q.ac==='detail'?{list:[{
            vod_id:'one',vod_name:'测试作品',vod_play_from:labels.join('$$$'),
            vod_play_url:order.map(code=>'播放$'+origin+code).join('$$$'),
        }]}:{list:[{vod_id:'one',vod_name:'测试作品'}]};
        const p=await provision(f,{kind});
        const headers={...p.headers,'user-agent':'VidHub'};
        const type=kind==='Movie'?'Movie':'Episode';
        const items=await f.app.inject({url:'/emby/Items?Recursive=true&IncludeItemTypes='+type,headers});
        const [item]=items.json().Items;
        assert.equal(item.MediaSources.length,2);
        const [a,b]=item.MediaSources;
        const stream=version=>f.app.inject({url:'/emby/Videos/'+item.Id+'/stream.mkv'+(version?'?MediaSourceId='+version.Id:''),headers});
        const info=await f.app.inject({method:'POST',url:'/emby/Items/'+item.Id+'/PlaybackInfo',headers,payload:{MediaSourceId:a.Id}});
        assert.equal(info.statusCode,200);
        assert.equal(info.json().MediaSources[0].Id,a.Id);

        // New opaque references after a refresh. The old line still exists,
        // but now points at a different share with the same name and file ID.
        disk.shares.clear();disk.refs.clear();
        order=['B','A'];
        assert.equal((await stream(a)).statusCode,302);
        assert.equal((await stream(b)).statusCode,302);
        labels=['新线路甲','新线路乙'];
        assert.equal((await stream()).statusCode,302);
        assert.deepEqual(played,[[provider,'A','101'],[provider,'B','101'],[provider,'A','101']]);

        disk.shares.clear();fileId='102';labels=['版本1','版本2'];order=['A','B'];
        assert.equal((await stream(a)).statusCode,409);
        order=['B'];labels=['版本1'];
        assert.equal((await stream(a)).statusCode,409);
        // The share and file IDs alone are not unique across providers.
        fileId='101';order=['A'];
        origin=provider==='115'?'https://www.guangyapan.com/s/':'https://115.com/s/';
        assert.equal((await stream(a)).statusCode,409);
        assert.equal(played.length,3);
    });
}

test('Emby 按需搜索合并推荐和源结果，点击才取详情，分集、版本与播放可用',async t=>{
    const f=await fixture(t),run=f.app.runner.run;
    f.source.searchable=true;
    let queries=0,details=0;
    f.app.runner.run=async(...args)=>{
        const q=args[1];
        if(q.wd){
            queries++;
            assert.equal(q.wd,'老友记');assert.equal(String(q.pg),'1');
            return {list:[
                {vod_id:'one',vod_name:'古宅老友记',type_name:'剧集'},
                {vod_id:'first',vod_name:'老友记 第一季',vod_remarks:'24集全'},
                {vod_id:'first',vod_name:'老友记 第一季',vod_remarks:'24集全'},
                {vod_id:'special',vod_name:'老友记',type_name:'电影'},
                {vod_id:'unrelated',vod_name:'其他影视'}
            ]};
        }
        const result=await run(...args);
        if(q.ac==='detail') {
            if(q.ids==='one')result.list[0].vod_name='古宅老友记';
            if(q.ids==='first'){details++;result.list[0].vod_name='老友记 第一季';}
            if(q.ids==='special')Object.assign(result.list[0],{vod_name:'老友记',type_name:'电影'});
        }
        return result;
    };
    const login=(await f.app.inject({method:'POST',url:'/Users/AuthenticateByName',payload:{Username:'coke',Pw:'subscription-secret'}})).json();
    const headers={'x-emby-token':login.AccessToken};
    const get=async(url,status=200)=>{
        const r=await f.app.inject({url,headers});
        assert.equal(r.statusCode,status);
        if(status===200)return r.json();
    };
    const root='/Users/'+login.User.Id+'/Items',term=encodeURIComponent('老友记');
    const catalog=await get(root+'?Recursive=true&IncludeItemTypes=Series');
    const old=catalog.Items.find(i=>i.Name==='古宅老友记');
    const url=root+'?searchTerm='+term+'&recursive=true&includeItemTypes=Series';
    const [hints,series]=await Promise.all([get('/emby/Search/Hints?SearchTerm='+term),get(url+'&limit=1')]);
    assert.deepEqual(hints.SearchHints.map(i=>i.Name),['老友记','老友记 第一季','古宅老友记']);
    assert.equal(series.TotalRecordCount,2);
    const first=series.Items[0];
    assert.equal(first.Id,hints.SearchHints[1].ItemId);
    assert.deepEqual(first.Tags,[f.source.name]);
    assert.equal((await get(url+'&StartIndex=1&Limit=1')).Items[0].Id,old.Id);
    assert.equal((await get('/Items?parentId='+old.ParentId+'&searchTerm='+term)).TotalRecordCount,2);
    assert.equal((await get('/Items?Ids='+first.Id)).Items[0].Name,'老友记 第一季');
    assert.equal((await f.app.inject({url:'/Items/'+first.Id+'/Images/Primary',headers})).statusCode,200);
    assert.equal(queries,1);assert.equal(details,0);
    const [info,seasons]=await Promise.all([get(root+'/'+first.Id),get('/Shows/'+first.Id+'/Seasons')]);
    assert.equal(info.Type,'Series');assert.equal(seasons.TotalRecordCount,1);assert.equal(details,1);
    const season=seasons.Items[0],episodes=await get('/Shows/'+first.Id+'/Episodes?SeasonId='+season.Id);
    assert.equal(episodes.TotalRecordCount,2);
    assert.equal((await get('/Items?ParentId='+season.Id)).TotalRecordCount,2);
    const ep=episodes.Items[0];
    const play=await get('/Items/'+ep.Id+'/PlaybackInfo');
    assert.equal(play.MediaSources.length,2);
    await get('/Videos/'+ep.Id+'/stream?MediaSourceId='+play.MediaSources[1].Id,302);
    const movie=hints.SearchHints[0].ItemId;
    assert.equal((await get('/Items/'+movie+'/PlaybackInfo')).MediaSources.length,4);
    assert.equal((await get(root+'?Recursive=true&IncludeItemTypes=Series')).TotalRecordCount,2);
    assert.equal((await get(root+'/Latest?IncludeItemTypes=Movie')).length,0);
    f.app.store.state.subscriptions.push({id:'other-viewer',token:'second-secret',enabled:true,instances:[f.source.id]});
    const other=(await f.app.inject({method:'POST',url:'/Users/AuthenticateByName',payload:{Username:'coke',Pw:'second-secret'}})).json();
    const otherHeaders={'x-emby-token':other.AccessToken};
    assert.equal((await f.app.inject({url:'/Items/'+first.Id,headers:otherHeaders})).statusCode,404);
    assert.equal((await f.app.inject({url:'/Items/'+ep.Id,headers:otherHeaders})).statusCode,404);
    f.app.store.state.subscriptions.find(s=>s.id==='viewer-sub').instances=[];
    await get('/Items/'+first.Id,404);
    await get('/Items/'+ep.Id+'/PlaybackInfo',404);
    assert.equal((await get(url)).TotalRecordCount,0);
});

test('Emby 搜索仅请求订阅内可搜索的自动源，单源失败不影响其他源，停用后旧命中失效',async t=>{
    const f=await fixture(t);
    f.source.searchable=true;
    const sub=f.app.store.state.subscriptions.find(s=>s.id==='viewer-sub');
    for(const [id,props]of Object.entries({other:{},bad:{},nav:{navigation:true},off:{enabled:false},browse:{searchable:false}})){
        f.app.store.state.instances.push({...f.source,id,name:id,...props});
        if(id!=='other')sub.instances.push(id);
    }
    const ids=[];
    f.app.runner.run=async(source,q)=>{
        assert.equal(q.wd,'测试');
        ids.push(source.instanceId);
        if(source.instanceId==='bad')throw Error('测试源失败');
        return {list:[{vod_id:'match',vod_name:'测试片名'}]};
    };
    const login=(await f.app.inject({method:'POST',url:'/Users/AuthenticateByName',payload:{Username:'coke',Pw:'subscription-secret'}})).json();
    const headers={'x-emby-token':login.AccessToken};
    const url='/Items?SearchTerm='+encodeURIComponent('测试');
    const query=async path=>(await f.app.inject({headers,url:path})).json();
    assert.equal((await query(url+'&IncludeItemTypes=Person')).TotalRecordCount,0);
    assert.equal((await query(url+'&ParentId=unknown')).TotalRecordCount,0);
    assert.equal(ids.length,0);
    const hits=await query(url);
    assert.deepEqual(ids.sort(),[f.source.id,'bad'].sort());
    assert.equal(hits.TotalRecordCount,1);
    f.source.enabled=false;
    assert.equal((await f.app.inject({headers,url:'/Items/'+hits.Items[0].Id})).statusCode,404);
    assert.equal((await query(url)).TotalRecordCount,0);
});

test('Emby 搜索按片名与季数排序，搜索期间凭据重置会撤销响应',async t=>{
    const f=await fixture(t);
    f.source.searchable=true;
    const sub=f.app.store.state.subscriptions.find(s=>s.id==='viewer-sub');
    const titles=['其他测试剧','测试剧 第十一季','测试剧 第二季','测试剧','测试剧: 第1季','测试剧 S10','测试剧特别篇'];
    f.app.runner.run=async(_source,q)=>{
        if(q.wd==='重置')sub.token='rotated';
        return {list:titles.map((vod_name,vod_id)=>({vod_id,vod_name}))};
    };
    const login=(await f.app.inject({method:'POST',url:'/Users/AuthenticateByName',payload:{Username:'coke',Pw:'subscription-secret'}})).json();
    const request=term=>f.app.inject({url:'/Search/Hints?searchTerm='+encodeURIComponent(term),headers:{'x-emby-token':login.AccessToken}});
    assert.deepEqual((await request('测试剧')).json().SearchHints.map(i=>i.Name),[3,4,2,5,1,6,0].map(i=>titles[i]));
    assert.equal((await request('重置')).statusCode,401);
});
