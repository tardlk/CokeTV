import {LRUCache} from 'lru-cache';
import {fail} from './auth.js';

const sizeCalculation=value=>Buffer.byteLength(JSON.stringify(value));
const cache=(max,mb,ttl,options={})=>new LRUCache({max,maxSize:mb*1024*1024,ttl,sizeCalculation,...options});
const scopedKey=(ctx,id)=>ctx.user.id+':'+id;

// Use the suffix only for ranking, never as a media ID or episode locator.
export function relevance(name,term) {
    const lower=name.toLowerCase();
    if(lower===term)return 0;
    if(!lower.startsWith(term))return 10002;
    const suffix=lower.slice(term.length).replace(/^[\s:：·-]+/,'');
    const season=suffix.match(/^(?:第\s*(\d{1,3}|[一二三四五六七八九十]{1,3})\s*季|s(\d{1,3})\b)/);
    if(!season)return 10001;
    const value=season[1]||season[2];
    if(Number(value))return Number(value);
    const digit=s=>'零一二三四五六七八九'.indexOf(s);
    const [tens,ones]=value.split('十');
    return ones===undefined?digit(tens):(digit(tens)||1)*10+digit(ones);
}

// Listings do not always have a type. The detail and actual playlist take
// precedence as soon as the user opens a title.
function preview(db,library,vod) {
    const vodId=String(vod?.vod_id??'').trim();
    const name=String(vod?.vod_name||'').replace(/<[^>]*>/g,'').trim().slice(0,300);
    if(!vodId||vodId.length>10000||!name)return;
    const classification=String(vod.type_name||vod.vod_type||'');
    const series=/电视剧|连续剧|剧集|动漫|综艺|美剧|韩剧|日剧|欧美剧|series|tvshow/i.test(classification)
        ||/第\s*[零一二三四五六七八九十百两\d]+\s*季|\bS\d{1,3}\b/i.test(name)||/\d+\s*集/.test(vod.vod_remarks);
    const type=series&&!/电影|movie/i.test(classification)?'Series':'Movie';
    const pic=String(vod.vod_pic||'').slice(0,8192),ref=vod.vod_pic_fallback;
    const year=Number(String(vod.vod_year||'').match(/\d{4}/)?.[0])||null;
    return {id:db.id(JSON.stringify([library.id,library.sourceId,vodId]),false),
        libraryId:library.id,sourceId:library.sourceId,vodId,type,name,year,
        image:/^https?:\/\//i.test(pic)?pic:'',
        ...(typeof ref==='string'&&ref.length<=1000?{imageFallback:{ref,pic,name,year}}:{})};
}

export class EmbySearch {
    constructor(catalog) {
        this.catalog=catalog;
        this.results=cache(256,8,60000);
        this.pending=new Map();
        this.previews=cache(4000,12,3600000);
        this.opening=new Map();
        this.roots=new Map();
        this.works=cache(100,24,12*3600000,{dispose:(items,key)=>{
            const prefix=key.slice(0,key.indexOf(':')+1);
            for(const item of items)this.roots.delete(prefix+item.id);
        }});
    }
    async search(request,ctx) {
        const q=request.query,term=q.SearchTerm;
        const includes=String(q.IncludeItemTypes||'').split(','),excludes=String(q.ExcludeItemTypes||'').split(',');
        const wanted=type=>(!q.IncludeItemTypes||includes.includes(type))&&!excludes.includes(type);
        if(q.Ids||q.SeriesId||q.SeasonId||!['Series','Movie'].some(wanted))return [];
        const {catalog}=this,views=catalog.libraries(ctx.user,ctx.sub);
        const parent=views.find(v=>v.id===q.ParentId);
        if(q.ParentId&&q.ParentId!==catalog.db.get('meta','server')&&!parent)return [];
        const jobs=[];
        const matches=i=>wanted(i.type)&&(!parent||parent.kind===i.type);
        const keyword=term.toLowerCase();
        const libraries=catalog.catalogs(ctx.sub).sort((a,b)=>ctx.sub.instances.indexOf(a.sourceId)-ctx.sub.instances.indexOf(b.sourceId));
        for(const library of libraries) {
            if(!library.automatic||parent&&parent.catalogId!==library.id)continue;
            const resolved=catalog.source(library);
            if(!resolved.instance.searchable||resolved.instance.navigation)continue;
            const key=JSON.stringify([ctx.user.id,library.id,term]);
            jobs.push(key);
            if(this.results.has(key)||this.pending.has(key)||this.pending.size>=64)continue;
            const scoped={protocol:request.protocol,headers:{host:request.headers.host,'user-agent':request.headers['user-agent']},
                params:{},query:{},activity:{...request.server?.activity?.context(request)},sourceSignal:AbortSignal.timeout(30000)};
            const task=catalog.content.query(scoped,resolved,{wd:term,pg:'1'},undefined,{rawImages:true}).then(result=>{
                if(catalog.closed||scoped.sourceSignal.aborted)return;
                const list=Array.isArray(result?.list)?result.list:[];
                const items=list.slice(0,50).map(v=>preview(catalog.db,library,v)).filter(i=>i&&i.name.toLowerCase().includes(keyword));
                this.results.set(key,items);
            }).catch(()=>this.results.set(key,[],{ttl:10000})).finally(()=>this.pending.delete(key));
            this.pending.set(key,task);
        }
        // Emby has no streaming results. Return partial hits to the client;
        // slower sources can fill the short cache for the next request.
        const ready=()=>jobs.some(key=>this.results.peek(key)?.some(i=>matches(i)&&i.name.toLowerCase().startsWith(keyword)));
        if(!ready()) {
            let deadline,early;
            const pending=jobs.map(key=>this.pending.get(key)).filter(Boolean);
            try {
                await Promise.race([Promise.all(pending),new Promise(resolve=>{
                    deadline=setTimeout(resolve,7000);
                    early=setTimeout(()=>{if(ready())resolve();},3000);
                })]);
            } finally {clearTimeout(deadline);clearTimeout(early);}
        }
        return jobs.flatMap(key=>this.results.get(key)||[]).map(item=>{
            const projected=catalog.project(item,views);
            const itemKey=scopedKey(ctx,item.id);
            this.previews.set(itemKey,projected);
            const root=this.roots.get(itemKey);
            return (root&&this.works.get(root)?.[0])||projected;
        });
    }
    // Keep whole works together. No transient row belongs in a regular
    // library listing, and a cached ID alone never grants access to a source.
    work(ctx,id) {
        if(!id)return;
        const key=scopedKey(ctx,id),root=this.roots.get(key);
        const items=root?this.works.get(root):undefined;
        const first=items?.[0]||this.previews.get(key);
        if(!first)return;
        const library=this.catalog.db.get('libraries',first.libraryId);
        if(!library?.automatic||library.sourceId!==first.sourceId||!this.catalog.allowed(ctx.sub,library))return;
        return items||[first];
    }
    item(ctx,id) {return this.work(ctx,id)?.find(i=>i.id===id);}
    async open(request,ctx,id) {
        const key=scopedKey(ctx,id);
        if(!this.previews.has(key)||this.catalog.item(ctx.sub,id))return;
        const items=this.work(ctx,id);
        if(!items||this.roots.has(key))return;
        if(this.opening.has(key))return this.opening.get(key);
        const [item]=items,library=this.catalog.db.get('libraries',item.libraryId);
        const listing={vod_pic:item.imageFallback?.pic||item.image,vod_pic_fallback:item.imageFallback?.ref};
        const task=this.catalog.build(request,library,item.vodId,listing,{transient:true}).then(rows=>{
            const views=this.catalog.projections(library);
            this.works.set(key,rows.map(row=>this.catalog.project(row,views)));
            if(!this.works.has(key))throw fail('搜索作品超过缓存容量限制',413);
            for(const row of rows)this.roots.set(scopedKey(ctx,row.id),key);
        }).finally(()=>this.opening.delete(key));
        this.opening.set(key,task);
        return task;
    }
}
