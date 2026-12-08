import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {mount} from '@vue/test-utils';
import WatchPoster from '../../web/WatchPoster.vue';

let poster, observed;

beforeEach(() => {
    vi.useFakeTimers();
    observed = [];
    vi.stubGlobal('IntersectionObserver', class {
        constructor(callback) { this.callback = callback; }
        observe(element) { observed.push({element, visibility: isIntersecting => this.callback([{isIntersecting}])}); }
        disconnect() {}
    });
});
afterEach(() => {
    poster?.unmount();
    poster = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

async function loadImage(width, height) {
    const image = poster.get('img');
    Object.defineProperties(image.element, {
        naturalWidth: {value: width},
        naturalHeight: {value: height},
    });
    await image.trigger('load');
}

it('无可用图片地址时展示片名，并保留年份和备注', () => {
    poster = mount(WatchPoster, {props:{src:'javascript:alert(1)', title:'<i>影片</i>', year:2025, remark:'正片'}});
    expect(poster.find('img').exists()).toBe(false);
    expect(poster.get('.watch-poster-title').text()).toBe('影片');
    expect(poster.get('.watch-year').text()).toBe('2025');
    expect(poster.get('.watch-remark').text()).toBe('正片');
});

it('把像素占位替换为片名，只重试可见的 CokeTV 图片并在成功后显示海报', async () => {
    poster = mount(WatchPoster, {props:{src:'/watch/covers/fixture', title:'影片'}});
    expect(poster.find('.watch-poster-loading').exists()).toBe(true);
    await loadImage(1, 1);
    expect(poster.get('.watch-poster-title').text()).toBe('影片');
    expect(observed).toHaveLength(1);
    observed[0].visibility(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(poster.get('img').attributes('src')).toBe('/watch/covers/fixture');
    observed[0].visibility(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(poster.get('img').attributes('src')).toMatch(/\/watch\/covers\/fixture\?retry=1$/);
    expect(poster.get('.watch-poster-title').text()).toBe('影片');
    await loadImage(270, 401);
    expect(poster.get('img').classes()).toContain('watch-poster-ready');
    expect(poster.find('.watch-poster-fallback').exists()).toBe(false);
});

it('更换图片时取消旧重试，外站加载失败仍显示片名', async () => {
    poster = mount(WatchPoster, {props:{src:'/watch/covers/first', title:'影片'}});
    await poster.get('img').trigger('error');
    observed[0].visibility(true);
    await poster.setProps({src:'https://cover.example/another.jpg'});
    await vi.advanceTimersByTimeAsync(5000);
    expect(poster.get('img').attributes('src')).toBe('https://cover.example/another.jpg');
    expect(poster.find('.watch-poster-loading').exists()).toBe(true);
    await poster.get('img').trigger('error');
    expect(poster.get('.watch-poster-title').text()).toBe('影片');
    expect(observed).toHaveLength(1);
});
