<script setup>
import {computed, onBeforeUnmount, ref, watch} from 'vue';
import {Film} from '@lucide/vue';
import {plainText, safeImage} from './watch-model.js';

const props = defineProps({src: String, title: String, year: [String, Number], remark: [String, Number]});
const poster = ref(null);
const source = computed(() => safeImage(props.src));
const title = computed(() => plainText(props.title));
const seasonParts = computed(() => title.value.match(/^(.+?)\s*(第\s*[0-9０-９零〇一二三四五六七八九十百两]+\s*季)$/u));
const coverTitle = computed(() => seasonParts.value?.[1] || title.value);
const palette = computed(() => {
    let hash = 0;
    for (const letter of coverTitle.value.normalize('NFKC').toLowerCase().replace(/\s/g, '')) {
        hash = Math.imul(hash, 31) + letter.codePointAt(0) | 0;
    }
    return (hash >>> 0) % 4;
});
const state = ref('fallback');
const retryUrl = ref('');
const imageUrl = computed(() => retryUrl.value || source.value);
let observer, timer;

function stopRetry() {
    clearTimeout(timer);
    observer?.disconnect();
    observer = undefined;
}

watch(source, url => {
    stopRetry();
    retryUrl.value = '';
    state.value = url ? 'loading' : 'fallback';
}, {immediate: true});
onBeforeUnmount(stopRetry);

function missing() {
    state.value = 'fallback';
    if (observer || retryUrl.value || !poster.value || typeof IntersectionObserver !== 'function') return;

    let url;
    try { url = new URL(source.value, location.href); } catch { return; }
    if (url.origin !== location.origin || !/^\/watch\/covers\/[A-Za-z0-9_-]+$/.test(url.pathname)) return;

    // Only retry a visible CokeTV cover once. The retry URL reloads the image
    // element; the server still uses the same ticket and its usual cover cache.
    url.searchParams.set('retry', '1');
    const visible = new IntersectionObserver(([entry]) => {
        if (observer !== visible) return;
        clearTimeout(timer);
        if (!entry.isIntersecting) return;
        timer = setTimeout(() => {
            stopRetry();
            retryUrl.value = url.href;
        }, 4000 + Math.random() * 1000);
    });
    observer = visible;
    observer.observe(poster.value);
}

function loaded({currentTarget: img}) {
    // A successful HTTP response can still contain a one-pixel placeholder.
    if (img.naturalWidth > 4 && img.naturalHeight > 4) state.value = 'image';
    else missing();
}
</script>

<template>
  <div ref="poster" class="watch-poster" :class="{'watch-poster--fallback': state === 'fallback'}" :data-palette="state === 'fallback' ? palette : null">
    <div v-if="state === 'loading'" class="watch-poster-loading" aria-hidden="true" />
    <div v-else-if="state === 'fallback'" class="watch-poster-fallback" aria-hidden="true">
      <div v-if="title" class="watch-poster-type">
        <span class="watch-poster-title" :class="{'watch-poster-title--short': coverTitle.length <= 9}">{{coverTitle}}</span>
        <span v-if="seasonParts" class="watch-poster-season">{{seasonParts[2]}}</span>
      </div>
      <Film v-else :size="22" :stroke-width="1.4" />
    </div>
    <img v-if="imageUrl" :key="imageUrl" :src="imageUrl" :class="{'watch-poster-ready':state === 'image'}" alt=""
      loading="lazy" decoding="async" referrerpolicy="no-referrer" @load="loaded" @error="missing" />
    <span v-if="year" class="watch-year">{{year}}</span>
    <span v-if="remark" class="watch-remark">{{remark}}</span>
  </div>
</template>

<style scoped>
.watch-poster img,
.watch-poster-loading,
.watch-poster-fallback {
    position: absolute;
    inset: 0;
}
.watch-poster img { opacity: 0; }
.watch-poster img.watch-poster-ready { opacity: 1; }
.watch-poster { container-type: inline-size; }
.watch-poster-loading {
    background: linear-gradient(120deg, transparent 36%, #94a9cd16 50%, transparent 64%) 180% 0 / 220% 100% no-repeat;
    animation: watch-poster-shimmer 1.5s ease-in-out infinite;
}
.watch-poster--fallback {
    --poster-ink: #f8ebdb;
    --poster-accent: #e6ad7a;
    --poster-light: #653c30;
    --poster-dark: #1e1922;
    --poster-inset: clamp(11px, 8cqw, 20px);
}
.watch-poster--fallback[data-palette="1"] {
    --poster-ink: #e8f4ec; --poster-accent: #90c6af; --poster-light: #366359; --poster-dark: #102322;
}
.watch-poster--fallback[data-palette="2"] {
    --poster-ink: #e9efff; --poster-accent: #a6bce8; --poster-light: #415982; --poster-dark: #172238;
}
.watch-poster--fallback[data-palette="3"] {
    --poster-ink: #fcece9; --poster-accent: #e1a7b2; --poster-light: #643e5b; --poster-dark: #221827;
}
.watch-poster-fallback {
    isolation: isolate;
    display: grid;
    align-items: end;
    justify-items: start;
    padding: 32px var(--poster-inset) 38px;
    background: radial-gradient(ellipse at 92% 9%, var(--poster-light), var(--poster-dark) 78%);
    color: var(--poster-ink);
    text-align: left;
}
.watch-poster-fallback::before {
    content: '';
    position: absolute;
    z-index: -1;
    top: -34%;
    right: -36%;
    width: 123%;
    aspect-ratio: 1;
    border-radius: 50%;
    background: repeating-radial-gradient(circle, transparent 0 12%, currentColor 12.3% 12.7%, transparent 13% 14%);
    color: var(--poster-accent);
    opacity: .23;
    mask-image: linear-gradient(155deg, black 40%, transparent 84%);
}
.watch-poster-fallback > svg { align-self: center; justify-self: center; opacity: .65; }
.watch-poster-type { width: 100%; min-width: 0; }
.watch-poster-type::before {
    content: '';
    display: block;
    width: 22px;
    height: 2px;
    margin-bottom: 9px;
    background: var(--poster-accent);
    opacity: .85;
}
.watch-poster-title {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    max-width: 100%;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-size: clamp(14px, 10cqw, 21px);
    font-weight: 700;
    line-height: 1.24;
}
.watch-poster-title--short { font-size: clamp(17px, 14cqw, 30px); }
.watch-poster-season {
    display: block;
    margin-top: 6px;
    color: var(--poster-accent);
    font-size: clamp(11px, 8cqw, 15px);
    font-weight: 600;
    line-height: 1.2;
}
.watch-poster--fallback .watch-year,
.watch-poster--fallback .watch-remark {
    left: var(--poster-inset);
    max-width: calc(100% - 2 * var(--poster-inset));
    padding-inline: 0;
    background: transparent;
    color: var(--poster-accent);
    font-size: 11px;
}
.watch-poster--fallback .watch-year { top: 12px; font-variant-numeric: tabular-nums; }
.watch-poster--fallback .watch-remark { bottom: 10px; }
@keyframes watch-poster-shimmer { to { background-position: -85% 0; } }
@media (prefers-reduced-motion: reduce) { .watch-poster-loading { animation: none; } }
</style>
