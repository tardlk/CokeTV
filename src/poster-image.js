import {readFileSync} from 'node:fs';
import {LRUCache} from 'lru-cache';
import {plainText, posterStyle} from './poster-style.js';

export const defaultPoster = {
    type: 'image/jpeg',
    bytes: readFileSync(new URL('./assets/cover-placeholder.jpg', import.meta.url)),
};

const width = 320, height = 400, inset = 26, textWidth = width - inset * 2;
const font = '"PingFang SC", "WenQuanYi Micro Hei", "Noto Sans CJK SC", sans-serif';
const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

function fitLines(ctx, text, count) {
    const lines = [];
    let line = '';
    for (const {segment} of graphemes.segment(text.replace(/\s+/gu, ' '))) {
        if (!line || ctx.measureText(line + segment).width <= textWidth) {
            line += segment;
            continue;
        }

        if (lines.length === count - 1) {
            const glyphs = [...graphemes.segment(line)].map(({segment: glyph}) => glyph);
            while (glyphs.length && ctx.measureText(glyphs.join('').trimEnd() + '…').width > textWidth) glyphs.pop();
            return [...lines, glyphs.join('').trimEnd() + '…'];
        }
        const space = line.lastIndexOf(' ');
        if (space > 0 && segment !== ' ') {
            lines.push(line.slice(0, space));
            line = line.slice(space + 1) + segment;
        } else {
            lines.push(line.trimEnd());
            line = segment.trimStart();
        }
    }
    if (line) lines.push(line.trimEnd());
    return lines;
}

async function render({title, season, short, colors}, year, remark) {
    const {createCanvas} = await import('@napi-rs/canvas');
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    const background = ctx.createRadialGradient(294, 36, 0, 294, 36, 485);
    background.addColorStop(0, colors.light);
    background.addColorStop(0.78, colors.dark);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    const rings = ctx.createLinearGradient(306, 8, 162, 236);
    rings.addColorStop(0, colors.accent + '36');
    rings.addColorStop(1, colors.accent + '00');
    ctx.strokeStyle = rings;
    ctx.lineWidth = 1.5;
    for (let radius = 25; radius < 198; radius += 28) {
        ctx.beginPath();
        ctx.arc(238, 61, radius, 0, 2 * Math.PI);
        ctx.stroke();
    }

    ctx.textBaseline = 'top';
    const titleSize = short ? 45 : 34;
    const lineHeight = Math.ceil(titleSize * 1.24);
    ctx.font = '700 ' + titleSize + 'px ' + font;
    const lines = fitLines(ctx, title, 3);
    const top = 333 - (season ? 40 : 0) - lines.length * lineHeight;
    ctx.fillStyle = colors.accent;
    ctx.fillRect(inset, top - 18, 40, 3);
    ctx.fillStyle = colors.ink;
    lines.forEach((line, i) => ctx.fillText(line, inset, top + i * lineHeight, textWidth));

    ctx.fillStyle = colors.accent;
    if (season) {
        ctx.font = '600 26px ' + font;
        ctx.fillText(fitLines(ctx, season, 1)[0], inset, 302);
    }
    ctx.font = '600 20px ' + font;
    if (year) ctx.fillText(fitLines(ctx, year, 1)[0], inset, 23);
    ctx.font = '20px ' + font;
    if (remark) ctx.fillText(fitLines(ctx, remark, 1)[0], inset, 364);
    return {type: 'image/jpeg', bytes: await canvas.encode('jpeg', 88)};
}

export function createFallbackPosters() {
    const images = new LRUCache({max: 128, maxSize: 4 * 1024 * 1024, sizeCalculation: image => image.bytes.length});
    const pending = new Map();
    return ({name, year, remark}) => {
        const style = posterStyle(name);
        if (!style.title) return defaultPoster;
        const caption = plainText(remark), released = plainText(year);
        const key = JSON.stringify([style.title, style.season, released, caption]);
        const cached = images.get(key) || pending.get(key);
        if (cached) return cached;
        if (pending.size >= 32) return defaultPoster;
        const job = render(style, released, caption).then(image => {
            images.set(key, image);
            return image;
        }).catch(() => defaultPoster).finally(() => pending.delete(key));
        pending.set(key, job);
        return job;
    };
}
