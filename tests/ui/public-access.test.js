import {beforeEach, afterEach, describe, it, vi, expect} from 'vitest';
import {mount, flushPromises} from '@vue/test-utils';
import App from '../../web/App.vue';
import {registerUI} from '../../web/register-ui.js';
vi.mock('../../web/WatchApp.vue', () => ({__esModule: true, default: {props: ['sources', 'api'], template: '<div class="public-watch"><span v-for="source in sources">{{source.name}}</span></div>'}}));
vi.mock('../../web/SourceWorkspace.vue', () => ({__esModule: true, default: {props: ['source'], template: '<div class="workspace-shell">编辑 {{source.name}}</div>'}}));
let wrapper, requests, setup;
const publicSources = [{id: 'source', name: '公开影视源', enabled: true, searchable: true, filterable: true, script: {engine: 'dr3'}}];
const adminState = {scripts: [{id: 'script', engine: 'dr3', file: '源.js'}], instances: [{id: 'source', name: '公开影视源', scriptId: 'script', enabled: true}], subscriptions: [], settings: {env: {}, plugins: [], parses: [], lives: []}};
beforeEach(() => {
    requests = []; setup = false; sessionStorage.clear(); history.replaceState({}, '', '/');
    window.matchMedia = vi.fn(() => ({matches: false, addEventListener() {}, removeEventListener() {}}));
    global.ResizeObserver = class {observe() {} unobserve() {} disconnect() {}};
    vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
        requests.push({url, options});
        if (url === '/watch/sources') return {ok: true, json: async () => publicSources};
        if (url === '/access/status') return {ok: true, json: async () => ({requiresSetup: setup})};
        if (url === '/admin/state') {
            const ok = options.headers?.Authorization === 'Basic ' + btoa(':admin-password');
            return {ok, status: ok ? 200 : 401, json: async () => ok ? adminState : {error: '访问密码不正确'}};
        }
        return {ok: true, json: async () => ({})};
    }));
});
afterEach(() => { wrapper?.unmount(); document.body.innerHTML = ''; sessionStorage.clear(); history.replaceState({}, '', '/'); vi.unstubAllGlobals(); });
async function start(path = '/') {
    history.replaceState({}, '', path);
    wrapper = mount(App, {attachTo: document.body, global: {plugins: [{install: registerUI}]}});
    await flushPromises();
}
describe('观影公开，管理需要密码', () => {
    it('分块读取全源搜索结果并按源顺序返回完整结果', async () => {
        await start();
        const group = {source: {id: 'a', name: '来源甲'}, results: [{vod_name: '两京十五日'}]};
        const bytes = new TextEncoder().encode([
            JSON.stringify({query: '两京十五日', truncated: false}),
            JSON.stringify({index: 1, group}),
            JSON.stringify({index: 0, group: {...group, source: {id: 'b'}}}),
            '{"done":true}', '',
        ].join('\n'));
        const stream = new ReadableStream({start(controller) {
            for (let offset = 0; offset < bytes.length; offset += 13) controller.enqueue(bytes.subarray(offset, offset + 13));
            controller.close();
        }});
        fetch.mockResolvedValueOnce(new Response(stream, {headers: {'Content-Type': 'application/x-ndjson'}}));
        const onGroup = vi.fn(), signal = new AbortController().signal;
        const data = await wrapper.vm.watchApi('/watch/search?wd=sample', undefined, {onGroup, signal});
        expect(fetch.mock.calls.at(-1)[1]).toMatchObject({headers: {Accept: 'application/x-ndjson'}, signal});
        expect(onGroup.mock.calls.map(([result, index]) => [result.source.id, index])).toEqual([['a', 1], ['b', 0]]);
        expect(data.groups.map(result => result.source.id)).toEqual(['b', 'a']);
        expect(data.groups[1].results[0].vod_name).toBe('两京十五日');
    });
    it.each(['/', '/watch', '/watch/play?source=source&vod=one', '/watch/history?source=source'])('%s 匿名直接进入观影，不读取管理状态或发送管理凭据', async path => {
        await start(path);
        if (path.startsWith('/watch/history')) expect(location.pathname + location.search).toBe('/watch?source=source');
        expect(wrapper.find('.public-watch').text()).toContain('公开影视源');
        expect(wrapper.find('#login-password').exists()).toBe(false);
        expect(requests.map(item => item.url)).toEqual(['/watch/sources']);
        expect(requests[0].options.headers.Authorization).toBeUndefined();
        expect(requests[0].options.credentials).toBe('omit');
    });
    it('首次打开首页不要求创建密码；进入管理后台才出现首次设置', async () => {
        setup = true; await start();
        expect(wrapper.find('.public-watch').exists()).toBe(true);
        expect(wrapper.find('#new-password').exists()).toBe(false);
        history.pushState({}, '', '/admin'); window.dispatchEvent(new PopStateEvent('popstate')); await flushPromises();
        expect(location.pathname).toBe('/admin'); expect(wrapper.find('#new-password').exists()).toBe(true);
        expect(requests.some(item => item.url === '/admin/state')).toBe(false);
        await wrapper.findAll('button').find(item => item.text() === '返回观影').trigger('click'); await flushPromises();
        expect(location.pathname).toBe('/'); expect(wrapper.find('.public-watch').exists()).toBe(true);
    });
    it('进入管理才输入密码，登录后能管理，退出清除凭据并可返回匿名观影', async () => {
        await start('/admin');
        expect(wrapper.find('#login-password').exists()).toBe(true); expect(wrapper.find('.source-table').exists()).toBe(false);
        await wrapper.find('#login-password').setValue('admin-password'); await wrapper.find('form').trigger('submit'); await flushPromises();
        expect(wrapper.find('.source-table').exists()).toBe(true);
        await wrapper.find('[aria-label="退出"]').trigger('click'); await flushPromises();
        expect(sessionStorage.getItem('coketv-access')).toBeNull(); expect(wrapper.find('#login-password').exists()).toBe(true);
        await wrapper.findAll('button').find(item => item.text() === '返回观影').trigger('click'); await flushPromises();
        expect(wrapper.find('.public-watch').exists()).toBe(true);
        expect(requests.at(-1).options.headers.Authorization).toBeUndefined();
    });
    it.each(['/admin', '/sources/source/edit'])('直接访问 %s 也必须管理密码登录', async path => {
        await start(path); expect(wrapper.find('#login-password').exists()).toBe(true);
        expect(wrapper.find('.workspace-shell').exists()).toBe(false);
        expect(wrapper.find('.public-watch').exists()).toBe(false);
    });
    it('观影加载失败只提供重试入口', async () => {
        fetch.mockImplementationOnce(async () => ({ok: false, json: async () => ({error: '源列表不可用'})}));
        await start();
        expect(wrapper.text()).toContain('观影页面加载失败');
        expect(wrapper.findAll('button').map(button => button.text().trim())).toEqual(['重试']);
    });
    it('已有管理凭据也不附带到公开观影请求', async () => {
        sessionStorage.setItem('coketv-access', btoa(':admin-password')); await start();
        expect(requests.map(item => item.url)).toEqual(['/watch/sources']);
        expect(requests[0].options.headers.Authorization).toBeUndefined();
    });
});
