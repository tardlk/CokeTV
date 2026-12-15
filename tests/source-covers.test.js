import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createSourceCovers,coverDescriptor,rasterType} from '../src/source-covers.js';
import {createPlaybackSessions} from '../src/playback.js';
import {createApp} from '../src/server.js';
import {loadImage} from '@napi-rs/canvas';
import {defaultPoster} from '../src/poster-image.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const item={vod_id:'one',vod_name:'影片第一季',vod_year:'2025',vod_pic:'https://img.example/primary.jpg',vod_pic_fallback:'one'};
const context={protocol:'http',headers:{host:'fixture.invalid'}};
const reply=()=>({headers:{},header(k,v){this.headers[k]=v;return this;},type(v){this.mime=v;return this;},send(v){this.bytes=v;return this;}});
async function fixture(t,options={}) {
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'coketv-covers-')),file=path.join(directory,'source.js');await fs.writeFile(file,'fixture');
 const instance={id:'source',scriptId:'source',enabled:true,params:''},script={id:'source',engine:'dr3'};
 const resolved={instance,script,file},store={runtime:directory,sourceEnvPath:()=>path.join(directory,'source-env.json'),state:{instances:[instance],scripts:[script],subscriptions:[]},resolve:()=>resolved};
 const calls=[],lookups=[],logs=[],sessions=createPlaybackSessions();
 const runner={log:r=>logs.push(r),run:async(s,q,env)=>{lookups.push({s,q,env});return options.candidates?options.candidates(q):{candidates:[{url:'https://img.example/alternate.jpg'}]};}};
 const service=createSourceCovers({store,runner,playback:sessions,contextFor:()=>({}),guard:async()=>[],primaryTimeout:25,imageTimeout:50,budgetMs:250,
  request:async(o,g)=>{calls.push(o);return options.request?options.request(o,g):{status:o.url.includes('primary')?404:200,data:o.url.includes('primary')?Buffer.from('not found'):png};},...options.settings});
 t.after(async()=>{service.close();await fs.rm(directory,{recursive:true,force:true});});
 const url=(value=item,sub)=>service.url(resolved,value,'http://fixture.invalid',sub,true);
 const serve=async(u=url())=>{const r=reply();await service.serve({...context,params:{ticket:new URL(u).pathname.split('/').pop()}},r);return r;};
 return {service,url,serve,calls,lookups,logs,store,resolved,sessions,directory};
}
test('目录只铸造封面票据；正常原图无需候选元数据，重复请求复用完整图片',async t=>{
 const f=await fixture(t,{request:async()=>({status:200,data:png})}),url=f.url();assert.equal(f.calls.length,0);assert.equal(f.lookups.length,0);
 const a=await f.serve(url),b=await f.serve(f.url());assert.equal(a.mime,'image/png');assert.deepEqual(a.bytes,png);assert.deepEqual(b.bytes,png);assert.equal(f.calls.length,1);assert.equal(f.lookups.length,0);
 assert.equal(a.headers['X-Content-Type-Options'],'nosniff');assert.equal(f.logs[0].outcome,'primary');
});
test('未知图床404也触发候选，按真实图片字节校验，拒绝HTTP200错误页',async t=>{
 const f=await fixture(t,{candidates:()=>({candidates:[{url:'https://img.example/error.html'},{url:'https://img.example/good.png'}]}),request:async o=>({status:200,data:o.url.endsWith('good.png')?png:Buffer.from('<html>error</html>')})});
 const r=await f.serve();assert.deepEqual(r.bytes,png);assert.equal(f.lookups.length,1);assert.equal(f.lookups[0].q.action,'imageCandidates');assert.equal(f.logs[0].outcome,'fallback');
 assert.ok(f.calls.every(c=>!c.headers.Cookie&&!c.headers.Authorization&&!c.headers.Range));
});
test('原图和首个备用超时，第二个备用并发成功；赢家取消慢请求且最多两个候选并发',async t=>{
 let active=0,peak=0,cancelled=0;
 const f=await fixture(t,{candidates:()=>({candidates:[{url:'https://img.example/slow.png'},{url:'https://img.example/good.png'},{url:'https://img.example/unused.png'}]}),request:async o=>{
  active++;peak=Math.max(peak,active);
  try {if(o.url.endsWith('good.png'))return{status:200,data:png};await new Promise((_,reject)=>o.signal.addEventListener('abort',()=>{cancelled++;reject(o.signal.reason);},{once:true}));}
  finally{active--;}
 }});
 const r=await f.serve();assert.deepEqual(r.bytes,png);assert.equal(peak,2);assert.equal(cancelled,2);assert.equal(active,0);assert.ok(!f.calls.some(c=>c.url.includes('unused')));
});
test('并发请求同一封面只取一次，失败占位短暂缓存，错误响应不伪装成海报',async t=>{
 const f=await fixture(t,{request:async()=>({status:404,data:Buffer.from('missing')}),candidates:()=>({candidates:[]})});
 const rows=await Promise.all(Array.from({length:10},()=>f.serve()));assert.ok(rows.every(r=>r.mime==='image/png'&&r.bytes.equals(png)));
 assert.equal(f.calls.length,1);assert.equal(f.lookups.length,1);await f.serve();assert.equal(f.calls.length,1);assert.match(rows[0].headers['Cache-Control'],/max-age=60/);
});
test('缓存按原图、标题、年份、源ENV隔离；更改ENV拒绝旧票据并重新验证',async t=>{
 const f=await fixture(t);const old=f.url();await f.serve(old);
 for(const value of [{...item,vod_pic:'https://img.example/new.jpg'},{...item,vod_name:'影片第二季'},{...item,vod_year:'2026'}])await f.serve(f.url(value));
 assert.equal(f.lookups.length,3);await fs.writeFile(path.join(f.directory,'source-env.json'),'changed');await assert.rejects(f.serve(old),/更新/);await f.serve();assert.equal(f.lookups.length,4);
});
test('票据不可指定任意地址；源停用/删除、订阅撤销或移出范围立即拒绝缓存',async t=>{
 const f=await fixture(t),sub={id:'sub',token:'private-sub-token',enabled:true,instances:['source']};f.store.state.subscriptions.push(sub);
 const u=f.url(item,sub);await f.serve(u);sub.token='rotated';await assert.rejects(f.serve(u),/订阅/);
 const next=f.url(item,sub);sub.instances=[];await assert.rejects(f.serve(next),/订阅/);sub.instances=['source'];
 const normal=f.url();f.resolved.instance.enabled=false;await assert.rejects(f.serve(normal),/停用/);f.resolved.instance.enabled=true;
 f.store.state.instances=[];await assert.rejects(f.serve(normal),/删除/);
 await assert.rejects(f.serve('http://fixture.invalid/watch/covers/unknown?url=https://example.com'),/过期/);
});
test('图片和任务容量有上限，缓存淘汰后仍可重新取图',async t=>{
 const f=await fixture(t,{settings:{maxEntries:1,maxBytes:png.length},request:async()=>({status:200,data:png})});
 await f.serve();await f.serve(f.url({...item,vod_id:'two',vod_pic_fallback:'two'}));await f.serve();assert.equal(f.calls.length,3);
});
test('候选数量、URL协议和来源头受限；超大/损坏图片不可入缓存',async t=>{
 const f=await fixture(t,{settings:{maxImageBytes:64},candidates:()=>({candidates:[{url:'file:///etc/passwd'},{url:'https://u:p@img.example/a'},{url:'https://img.example/big',referer:'javascript:bad'},{url:'https://img.example/corrupt'}]}),request:async o=>({status:200,data:o.url.endsWith('big')?Buffer.alloc(100,0):Buffer.from('<svg/>')})});
 const r=await f.serve();assert.equal(r.mime,'image/png');assert.equal(f.calls.length,3);assert.ok(f.calls.every(c=>c.headers.Referer===undefined));assert.equal(f.logs[0].outcome,'placeholder');
 assert.equal(rasterType(Buffer.from('<html/>')),'');assert.equal(coverDescriptor({...item,vod_pic_fallback:42}),null);
});
test('候选在工作进程排队超过单次执行上限时，仍可在封面总预算内正常完成',async t=>{
 const f=await fixture(t,{settings:{budgetMs:4500},candidates:async()=>{
  await new Promise(resolve=>setTimeout(resolve,2600));
  return {candidates:[{url:'https://img.example/alternate.jpg'}]};
 }});
 const r=await f.serve();
 assert.equal(f.lookups[0].env.coverLookup,true);
 assert.match(r.headers['Cache-Control'],/max-age=3600/);
 assert.equal(f.logs[0].outcome,'fallback');
});
test('封面总预算会取消排队中的候选，临时占位不会缓存一分钟',async t=>{
 const f=await fixture(t,{candidates:()=>new Promise(()=>{}),settings:{budgetMs:70,maxJobs:1,maxPending:2}});
 const r=await f.serve();assert.equal(r.mime,'image/png');assert.equal(f.lookups[0].env.signal.aborted,true);
 assert.equal(f.logs[0].outcome,'deferred');assert.equal(r.headers['Cache-Control'],'private, max-age=3');
});
test('封面突发只启动有限任务，超额请求不访问上游；排队等待也受总预算约束',async t=>{
 let release,started;const entered=new Promise(r=>started=r),hold=new Promise(r=>release=r);
 const f=await fixture(t,{settings:{maxJobs:1,maxPending:2,budgetMs:200},request:async()=>{started();await hold;return{status:200,data:png};}});
 const first=f.serve();await entered;
 const second=f.serve(f.url({...item,vod_id:'two',vod_pic_fallback:'two'}));
 const excess=await f.serve(f.url({...item,vod_id:'three',vod_pic_fallback:'three'}));assert.equal(f.calls.length,1);assert.equal(excess.headers['Cache-Control'],'private, max-age=3');
 release();await Promise.all([first,second]);assert.equal(f.calls.length,2);
});

async function appFixture(t,coverRequest,setup) {
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'coketv-cover-http-'));let app=await createApp({directory,coverRequest});
 setup?.(app);
 t.after(async()=>{await app.close();await fs.rm(directory,{recursive:true,force:true});});
 await app.inject({method:'POST',url:'/admin/access/setup',payload:{password:'cover-fixture-password',confirmPassword:'cover-fixture-password'}});
 const admin={authorization:'Basic '+Buffer.from(':cover-fixture-password').toString('base64')};
 const source=await app.store.saveScript('dr3','covers.js',`const item={vod_id:'one',vod_name:'封面测试',vod_year:'2025',vod_remarks:'正片',type_name:'电影',vod_pic:'https://images.invalid/broken.jpg',vod_pic_fallback:'one',vod_play_from:'直连',vod_play_url:'正片$https://media.invalid/a.mp4'};
 export default {meta:{title:'封面样本',lang:'dr3'},rule:{},async home(){return{list:[item]};},async search(ctx, wd){return{list:[wd==='season'?{...item,vod_name:'封面测试第二季'}:item]};},async detail(){return{list:[item]};},async action(ctx,name,value){if(name!=='imageCandidates')throw Error('unknown');ctx.log('cover-candidates-called');return {candidates:[{url:'https://images.invalid/good.png'}]};}};`);
 app.store.state.subscriptions.push({id:'cover-sub',name:'订阅',enabled:true,token:'cover-sub-token',instances:[source.id]});await app.store.persist();
 await app.listen({host:'127.0.0.1',port:0});
 return {directory,admin,source,get app(){return app;},get base(){return 'http://127.0.0.1:'+app.server.address().port;},async restart(){await app.close();app=await createApp({directory,coverRequest});await app.listen({host:'127.0.0.1',port:0});}};
}
test('原生drpy3网页与TVBox只返回票据，取图时才运行候选，HEAD返回图片且原接口不泄露字段',async t=>{
 const calls=[];const f=await appFixture(t,async o=>{calls.push(o.url);return{status:o.url.includes('broken')?404:200,data:o.url.includes('broken')?Buffer.from('missing'):png};});
 const web=await (await fetch(f.base+'/watch/sources/'+f.source.id)).json();const tv=await (await fetch(f.base+'/api/'+f.source.id+'?wd=test&token=cover-sub-token')).json();
 assert.equal(calls.length,0);assert.match(web.list[0].vod_pic,/\/watch\/covers\//);assert.match(tv.list[0].vod_pic,/\/watch\/covers\//);assert.equal(web.list[0].vod_pic_fallback,undefined);
 const img=await fetch(web.list[0].vod_pic);assert.deepEqual(Buffer.from(await img.arrayBuffer()),png);const head=await fetch(tv.list[0].vod_pic,{method:'HEAD'});assert.equal(head.status,200);assert.equal((await head.arrayBuffer()).byteLength,0);assert.equal(calls.length,2);
 const tampered=new URL(web.list[0].vod_pic);tampered.searchParams.set('url','http://169.254.169.254');const ok=await fetch(tampered);assert.equal(ok.status,200);assert.equal(calls.length,2);
 f.app.store.state.subscriptions.find(s=>s.id==='cover-sub').token='rotated';assert.equal((await fetch(tv.list[0].vod_pic)).status,403);
});
test('真实 TVBox 订阅收到按片名生成的缺图 JPEG，网页继续使用像素占位渲染片名卡',async t=>{
 let requests=0;
 const f=await appFixture(t,async()=>{requests++;return {status:404,data:Buffer.alloc(0)};});
 const config=await (await fetch(f.base+'/tvbox/cover-sub-token')).json();
 const tv=await (await fetch(config.sites[0].api)).json();
 const web=await (await fetch(f.base+'/watch/sources/'+f.source.id)).json();
 assert.equal(requests,0);
 const [native,browser]=await Promise.all([fetch(tv.list[0].vod_pic),fetch(web.list[0].vod_pic)]);
 assert.equal(native.status,200);assert.equal(native.headers.get('content-type'),'image/jpeg');
 const bytes=Buffer.from(await native.arrayBuffer());assert.ok(bytes.length>1000);assert.equal(rasterType(bytes),'image/jpeg');
 assert.ok(!bytes.equals(defaultPoster.bytes));
 const {width,height}=await loadImage(bytes);assert.deepEqual([width,height],[320,400]);
 assert.equal(browser.status,200);assert.equal(browser.headers.get('content-type'),'image/png');
 assert.deepEqual(Buffer.from(await browser.arrayBuffer()),png);
 const head=await fetch(tv.list[0].vod_pic,{method:'HEAD'});
 assert.equal(head.status,200);assert.equal(head.headers.get('content-type'),'image/jpeg');
 assert.equal(Number(head.headers.get('content-length')),bytes.length);assert.equal((await head.arrayBuffer()).byteLength,0);
 assert.equal(requests,2);
 const search=new URL(config.sites[0].api);search.searchParams.set('wd','season');
 const season=await (await fetch(search)).json();
 assert.equal(season.list[0].vod_name,'封面测试第二季');
 const seasonBytes=Buffer.from(await (await fetch(season.list[0].vod_pic)).arrayBuffer());
 assert.ok(!seasonBytes.equals(bytes)&&!seasonBytes.equals(defaultPoster.bytes));
});
test('Emby目录存原始封面引用，跨重启和Host变化仍按需回退，保持订阅鉴权',async t=>{
 let calls=0;const f=await appFixture(t,async o=>{calls++;return{status:o.url.includes('broken')?404:200,data:o.url.includes('broken')?Buffer.from('missing'):png};});
 const request=async(url,body,headers=f.admin)=>{const r=await fetch(f.base+url,{method:body?'POST':'GET',headers:{...headers,...body?{'Content-Type':'application/json'}:{}},body:body?JSON.stringify(body):undefined});assert.equal(r.status,200);return r.json();};
 const library=await request('/admin/emby/libraries',{name:'封面',sourceId:f.source.id,kind:'Movie',category:'',pages:1,maxItems:1});
 const job=await request('/admin/emby/libraries/'+library.id+'/sync',{});
 for(let n=0;n<100;n++){const state=await request('/admin/emby/jobs/'+job.id);if(state.status==='complete')break;assert.notEqual(state.status,'failed');await new Promise(r=>setTimeout(r,10));}
 assert.equal(calls,0);
 const login=await request('/Users/AuthenticateByName',{Username:'coke',Pw:'cover-sub-token'},{}),headers={'X-Emby-Token':login.AccessToken};
 const rows=await request('/Items?Recursive=true&IncludeItemTypes=Movie',undefined,headers),id=rows.Items[0].Id;
 for(let n=0;n<2;n++) {if(n)await f.restart();const r=await fetch(f.base+'/Items/'+id+'/Images/Primary',{headers});assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),png);}
 assert.equal(calls,4);const denied=await fetch(f.base+'/Items/'+id+'/Images/Primary');assert.equal(denied.status,401);
 const database=await fs.readFile(path.join(f.directory,'emby/emby.sqlite'));assert.equal(database.includes(Buffer.from('/watch/covers/')),false);
});
test('图片逐次重定向仍检查公开出口，不能借图片回退访问其它回环端口',async t=>{
 let privateHits=0;const upstream=http.createServer((_q,r)=>{privateHits++;r.end(png);});await new Promise(r=>upstream.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>upstream.close(r)));
 const f=await appFixture(t,undefined,app=>{app.get('/fixture/redirect',(_q,r)=>r.redirect('http://127.0.0.1:'+upstream.address().port+'/private'));app.get('/fixture/valid',(_q,r)=>r.type('image/png').send(png));});
 const original=f.app.runner.run.bind(f.app.runner);f.app.runner.run=async(s,q,e,o)=>q.action?{candidates:[{url:f.base+'/fixture/valid'}]}:q.wd?{list:[{...item,vod_pic:f.base+'/fixture/redirect'}]}:original(s,q,e,o);
 const data=await (await fetch(f.base+'/watch/sources/'+f.source.id+'?wd=test')).json(),r=await fetch(data.list[0].vod_pic);assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),png);assert.equal(privateHits,0);
});
test('内部HTTP助手调用方断开时终止上游连接，不留下继续等待的图片请求',async t=>{
 let start,closed;const entered=new Promise(r=>start=r),ended=new Promise(r=>closed=r);
 const upstream=http.createServer((_q,r)=>{r.on('close',closed);start();});await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
 t.after(()=>{upstream.closeAllConnections();return new Promise(r=>upstream.close(r));});
 const f=await appFixture(t),controller=new AbortController();
 const request=fetch(f.base+'/http',{method:'POST',headers:{...f.admin,'Content-Type':'application/json'},body:JSON.stringify({url:'http://127.0.0.1:'+upstream.address().port+'/hold'}),signal:controller.signal});
 const cancelled=assert.rejects(request,{name:'AbortError'});await entered;controller.abort();await cancelled;
 let timer;try{await Promise.race([ended,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('上游连接未取消')),1000);})]);}finally{clearTimeout(timer);}
});

test('Emby 普通原图超时后返回片名卡，公开候选不复用目录出口和缓存',async t=>{
 const catalogGuard=async()=>[],guards=[];
 const f=await fixture(t,{settings:{catalogTimeout:35,catalogGuard},request:async(o,guard)=>{
  guards.push(guard);
  if(guard===catalogGuard)await new Promise((_,reject)=>o.signal.addEventListener('abort',()=>reject(o.signal.reason),{once:true}));
  return {status:200,data:png};
 }});
 const r=reply();
 await f.service.serveItem(context,r,f.resolved,{...item,vod_pic_fallback:undefined});
 assert.equal(f.calls[0].signal.aborted,true);assert.equal(guards[0],catalogGuard);
 assert.equal(r.mime,'image/jpeg');assert.notDeepEqual(r.bytes,defaultPoster.bytes);
 assert.equal(f.lookups.length,0);
 const web=await f.serve();assert.deepEqual(web.bytes,png);
 assert.notEqual(guards[1],catalogGuard);assert.equal(f.calls.length,2);
});
