<script setup>
import {computed, onBeforeUnmount, ref, watch} from 'vue';
import {Film} from '@lucide/vue';
import {plainText, safeImage} from './watch-model.js';

const props = defineProps({src: String, title: String, year: [String, Number], remark: [String, Number]});
const poster = ref(null);
const source = computed(() => safeImage(props.src));
const title = computed(() => plainText(props.title));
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
  <div ref="poster" class="watch-poster">
    <div v-if="state === 'loading'" class="watch-poster-loading" aria-hidden="true" />
    <div v-else-if="state === 'fallback'" class="watch-poster-fallback" aria-hidden="true">
      <Film :size="24" :stroke-width="1.4" />
      <span v-if="title" class="watch-poster-title">{{title}}</span>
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
.watch-poster-loading {
    background: linear-gradient(120deg, transparent 36%, #94a9cd16 50%, transparent 64%) 180% 0 / 220% 100% no-repeat;
    animation: watch-poster-shimmer 1.5s ease-in-out infinite;
}
.watch-poster-fallback {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 34px 12px;
    background: radial-gradient(ellipse at 19% 0%, #34485c, transparent 74%), linear-gradient(145deg, #263346, #151c2c 80%);
    color: #eff4ff;
    text-align: center;
}
.watch-poster-fallback svg { color: #b8c6dc; opacity: .72; flex-shrink: 0; }
.watch-poster-title {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    max-width: 100%;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-size: clamp(13px, 1.5vw, 18px);
    font-weight: 650;
    line-height: 1.4;
}
@keyframes watch-poster-shimmer { to { background-position: -85% 0; } }
@media (prefers-reduced-motion: reduce) { .watch-poster-loading { animation: none; } }
</style>
