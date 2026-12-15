import {LRUCache} from 'lru-cache';
import {posterStyle} from '../poster-style.js';
import {defaultPoster} from '../poster-image.js';
import {digest} from './auth.js';

// Change the artwork cache key without changing media IDs or playback history.
export function imageTag(item) {
    return digest(JSON.stringify(['primary-v2',item.id,item.name,item.year,item.image,item.imageFallback])).slice(0,32);
}

async function renderLibrary(name,kind) {
    const {createCanvas}=await import('@napi-rs/canvas');
    const canvas=createCanvas(640,360),ctx=canvas.getContext('2d');
    const title=name.replace(/ · (电影|剧集)$/u,'');
    const {colors}=posterStyle(title),series=kind==='Series';
    const gradient=ctx.createRadialGradient(530,80,0,530,80,550);
    gradient.addColorStop(0,colors.light);
    gradient.addColorStop(1,colors.dark);
    ctx.fillStyle=gradient;
    ctx.fillRect(0,0,640,360);

    // Decorative frames stay outside the text area, even for long source names.
    ctx.save();
    ctx.translate(529,170);
    ctx.rotate(series?0.15:-0.15);
    ctx.strokeStyle=colors.accent+'85';
    ctx.lineWidth=6;
    if(series) {
        for(let y of [-106,-85,-64]) {
            ctx.beginPath();
            if(y===-64)ctx.roundRect(-88,y,176,128,14);
            else {ctx.moveTo(y===-106?-52:-70,y);ctx.lineTo(y===-106?52:70,y);}
            ctx.stroke();
        }
    } else {
        for(let y of [-220,-72,76])ctx.strokeRect(-77,y,154,140);
        for(let x of [-103,85])for(let y=-220;y<220;y+=36)ctx.strokeRect(x,y,14,17);
    }
    ctx.fillStyle=colors.accent;
    ctx.beginPath();ctx.moveTo(-15,-31);ctx.lineTo(32,0);ctx.lineTo(-15,31);ctx.fill();
    ctx.restore();

    const font='"PingFang SC","WenQuanYi Micro Hei","Noto Sans CJK SC",sans-serif';
    ctx.fillStyle=colors.accent;
    ctx.font='600 31px '+font;
    ctx.fillText(series?'剧 集':'电 影',48,125);
    ctx.fillRect(50,146,58,4);
    ctx.fillStyle=colors.ink;
    let size=60;
    while(true) {
        ctx.font='700 '+size+'px '+font;
        if(ctx.measureText(title).width<=342||size<=34)break;
        size-=2;
    }
    let label=title;
    if(ctx.measureText(title).width>342) {
        const chars=Array.from(title);
        do {chars.pop();label=chars.join('')+'…';} while(chars.length&&ctx.measureText(label).width>342);
    }
    ctx.fillText(label,46,223);
    return {type:'image/jpeg',bytes:await canvas.encode('jpeg',89)};
}

export function createLibraryCovers() {
    const cache=new LRUCache({max:64});
    return item=>{
        const tag=imageTag(item);
        let job=cache.get(tag);
        if(!job) {
            job=renderLibrary(item.name,item.kind).catch(()=>{cache.delete(tag);return defaultPoster;});
            cache.set(tag,job);
        }
        return job;
    };
}
