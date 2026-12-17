# CokeTV 源脚本开发手册

适用版本为 CokeTV 0.2.22，执行引擎为 drpy3。第一次写源可以从[快速开始](#快速开始)复制一份完整脚本。查接口时，按调用方向选择 **脚本 API**、**SDK** 或 **HTTP API**。

| 想做什么 | 直接查看 |
|---|---|
| 了解源脚本如何工作 | [开发介绍](#开发介绍) · [选择源的功能](#选择源的功能) · [开发流程](#开发流程) |
| 写第一个源 | [可运行示例](#可运行示例) · [验证结果](#验证第一条播放线路) · [脚本属性](#脚本属性) |
| 实现宿主调用的方法 | [脚本 API](#脚本-api) · [影片字段](#返回字段) · [线路与分集](#线路与分集) · [清晰度](#播放地址与清晰度) |
| 在脚本中调用工具 | [SDK 参考](#sdk-参考) · [配置与缓存](#配置和存储) · [网络请求](#网络请求) · [HTML 解析](#html-站点) · [超时限制](#时间与缓存) |
| 从客户端访问 CokeTV | [HTTP API](#http-api) · [从搜索到详情](#从搜索到详情) · [选集播放](#选择分集并播放) · [聚合搜索](#聚合搜索) |
| 扩展源功能 | [封面回退](#按需封面回退) · [点击跨源搜索](#导航源) · [网盘分享](#网盘分享源) |
| 交付与排错 | [打包导入](#导入与多文件) · [调试与验收](#调试与验收) · [订阅使用](#发布与使用) · [常见问题](#常见问题) |

## 开发介绍

源脚本把站点数据转换成 CokeTV 认识的影片、线路和分集。你只需要维护一份 JavaScript 脚本，就能让网页、TVBox 和猫影视使用同一个源。

### SDK 和 API 如何配合

以搜索“山海”为例，一次请求经过三层。

| 调用方向 | 接口 | 示例 |
|---|---|---|
| 网页向 CokeTV 请求数据 | [HTTP API](#http-api) | `GET /watch/sources/:id?wd=山海` |
| CokeTV 调用源脚本 | [脚本 API](#脚本-api) | `search(ctx, '山海', 0, 1)` |
| 源脚本调用运行时工具 | [SDK](#sdk-参考) | `await ctx.req(url, {data: {wd: '山海'}})` |

脚本将上游响应转换成 `{page, pagecount, total, list}`。宿主把结果交给客户端展示。

### 选择源的功能

以下功能都用同一套模板，可按需组合。先确定用户点击首页和分类条目时要打开详情还是跨源搜索，再决定是否提供搜索、筛选或网盘分享。

| 功能 | 脚本负责 | 宿主或客户端负责 |
|---|---|---|
| [本源播放](#可运行示例) | 首页、分类、按声明搜索与筛选、详情、选集取链 | 展示列表、选线、调用播放接口 |
| [点击跨源搜索](#导航源) | 声明 `meta.navigation: true`，提供带准确片名的推荐或分类 | 点击片名后聚合搜索，可包含本源 |
| [网盘分享](#网盘分享源) | 发现有权访问的分享，在详情返回标准分享链接 | 使用后台账号展开目录、生成分集引用、按需取链 |

### 开发流程

1. 在 `/admin` 打开“源管理”，创建一个本地 JavaScript 源，先跑通[可运行示例](#可运行示例)。
2. 按[编写约定](#编写约定)填写 `meta` 和 `rule`，用 [SDK](#请求与状态)请求站点并处理数据。
3. 对照[方法契约](#方法契约)和[返回字段](#返回字段)，让分类、搜索、详情、播放之间能传递正确的 ID。
4. 保存脚本，完成[调试与验收](#调试与验收)，再把源加入目标订阅。

## 快速开始

1. 打开 `/admin`，进入“源管理”，新建 `example.js`。
2. 将下方代码完整粘贴到编辑器并保存，然后点击“执行验证”。
3. 按[验证步骤](#验证第一条播放线路)检查首页、分类、搜索、详情和取链。

> 只运行可信脚本。脚本可访问宿主文件和网络。账号凭据放在本源 ENV，避免写入代码或日志。

### 可运行示例

示例用固定数据，不访问外站。搜索“山海”应命中一项，选择 2025 年应只返回《远行》。播放接口返回保留域名下的示例地址，仅用于检查取链结果，无法实际播放。

```js
export default {
    meta: {
        navigation: false, // 点击影片时，true 按片名跨源搜索，false 打开本源详情
        searchable: true, // 本源是否支持按关键词搜索影片
        filterable: true, // 本源是否支持按年份、地区等条件筛选分类列表
        title: '示例片库',
        lang: 'dr3',
        version: '1.0.0',
    },
    rule: {host: 'https://example.invalid'},

    async home() {
        return {
            class: [{type_id: 'movie', type_name: '电影'}],
            filters: {
                movie: [{key: 'year', name: '年份', value: [
                    {n: '2025 年', v: '2025'}, {n: '2024 年', v: '2024'},
                ]}],
            },
        };
    },
    async homeVod() {
        return {list: movies};
    },
    async category(ctx, tid, pg, filter, extend = {}) {
        const items = tid === 'movie'
            ? movies.filter(m => !extend.year || m.vod_year === extend.year)
            : [];
        return pageOf(items, pg);
    },
    async search(ctx, wd, quick, pg) {
        const keyword = String(wd || '').trim();
        return pageOf(keyword ? movies.filter(m => m.vod_name.includes(keyword)) : [], pg);
    },
    async detail(ctx, id) {
        const movie = movies.find(m => m.vod_id === id);
        if (!movie) return {list: []};
        return {list: [{
            ...movie,
            vod_play_from: '原画',
            vod_play_url: '正片$' + movie.vod_id + '-main',
        }]};
    },
    async play(ctx, flag, id) {
        if (flag !== '原画' || !movies.some(m => m.vod_id + '-main' === id)) {
            throw new Error('未知线路或分集');
        }
        return {parse: 0, url: ctx.rule.host + '/' + id + '.mp4'};
    },
};

const movies = [
    {vod_id: 'm1', vod_name: '山海', vod_year: '2024', vod_pic: ''},
    {vod_id: 'm2', vod_name: '远行', vod_year: '2025', vod_pic: ''},
];

function pageOf(items, pg = 1) {
    const page = Number(pg) || 1;
    return {page, pagecount: items.length ? 1 : 0, total: items.length, list: page === 1 ? items : []};
}
```

### 验证第一条播放线路

| 执行步骤 | 检查结果 |
|---|---|
| 打开首页 | 分类 ID 为 `movie`，推荐包含《山海》和《远行》 |
| 选择 2025 年 | 返回《远行》，清除条件后恢复两项 |
| 搜索“山海” | 第一页返回 `m1`，第二页返回空列表 |
| 打开 `m1` | 线路为“原画”，播放列表为 `正片$m1-main` |
| 选择“正片” | `play` 收到 `m1-main`，返回以 `/m1-main.mp4` 结尾的示例 URL |

接入真实站点时，先用[请求示例](#网络请求)替换固定列表，再让详情和播放使用站点实际 ID。示例中的 `example.invalid` 不提供媒体。

## 脚本属性

CokeTV 通过默认导出对象里的 `meta` 和 `rule` 识别源。`meta` 集中声明三个开关、源名称和语言，`rule` 填写站点地址和分类等规则。无需在文件头写 `@version`、`@indexs` 或 `@dependencies` 注释。

### 脚本开头的三个开关

| 开关 | 如何填写 |
|---|---|
| `meta.navigation` | `false` 打开本源详情，`true` 按片名跨源搜索 |
| `meta.searchable` | 本源实现关键词搜索时填 `true`，只提供片单时填 `false` |
| `meta.filterable` | 本源能返回并处理分类筛选项时填 `true`，否则填 `false` |

所有源共用一套模板，三个开关独立设置，新建时默认关闭。开启跨源搜索无需开启本源搜索。同时开启 `navigation` 和 `searchable` 时，本源也参与聚合搜索。点击搜索结果直接打开结果所属源的详情。是否作为首页源仍由后台指定。

### 编写约定

- **入口**用本地 `.js`，默认导出一个对象。在开头的 `meta` 中先写三个开关，再填写 `title` 和 `lang: 'dr3'`。可选的 `meta.version` 用于记录脚本版本。站点根地址用绝对 URL。
- **能力**每个开关只写一次，用 `true` 或 `false` 明确声明。旧脚本可以继续使用原有写法。将搜索或筛选开关移到 `meta` 时，移除 `rule` 中的同名字段，避免覆盖。
- **标识**保持稳定。`vod_id` 交给 `detail`，分集的播放 ID 交给 `play`。不要用展示顺序代替 ID，也不要要求用户必须先访问首页才能打开详情或播放。
- **配置**放在扩展参数和本源 ENV。只导入可信代码，脚本与宿主同权限，可访问文件系统和网络。禁止在脚本、返回字段、日志或交付包中泄露账号凭据、管理密码和订阅令牌。
- **更新**保留入口文件名，在已有源上保存更改。不要先删再建，删除会一并清理关联实例、ENV、持久 KV、历史版本和订阅引用。

### 宿主如何识别脚本

导入时检查 drpy3 标记与 JavaScript 语法。执行时还要能加载模块、取得默认导出对象，并具有 `meta` 或 `rule`。导入成功后仍需验证各个接口。也支持 `import {defineSource} from 'drpy3'` 包装导出。为了让静态检查能读到能力，推荐直接导出对象或单独定义同文件的 `const rule = {...}`。

搜索和筛选优先读取 `rule`，再读取 `meta` 的同名常量。支持布尔值、数字、同文件常量引用与对象展开，搜索 `2` 也表示开启。静态分析不执行脚本，无法判断时默认搜索开、筛选关。不要依赖 ENV 或函数计算能力标记。标题仍采用文本匹配，建议把 `meta` 写在前面。导航标记优先读取 `meta.navigation`，兼容旧的 `rule.navigation` 和导出对象顶层的 `navigation`。注释和示例字符串不会启用导航。

### 元数据与能力字段

| 字段 | 推荐类型 | 作用 |
|---|---|---|
| `meta.title` | 字符串 | 新建源时的显示名，建议用易识别的站名 |
| `meta.lang` | 字符串 | 新源统一写 `'dr3'` |
| `meta.version` | 字符串 | 可选的脚本版本，例如 `'1.0.0'`。不会触发自动下载 |
| `meta.navigation` | 布尔值 | 首页和分类条目按片名跨源搜索时写 `true`，打开本源详情时写 `false` |
| `rule.host` | 字符串 | 通过 `ctx.rule.host` 读取的站点根地址 |
| `rule.class_name`、`rule.class_url` | 字符串 | 可选的静态分类名与 ID，按位置一一对应 |
| `meta.searchable`、`meta.filterable` | 布尔值 | 本源的搜索和分类筛选能力 |

例如以下声明提供两个静态分类。脚本仍需处理分类请求。

```js
export default {
    meta: {
        navigation: false, // 点击影片时，true 按片名跨源搜索，false 打开本源详情
        searchable: false, // 本源是否支持按关键词搜索影片
        filterable: false, // 本源是否支持按年份、地区等条件筛选分类列表
        title: '分类示例',
        lang: 'dr3',
    },
    rule: {
        host: 'https://example.invalid',
        class_name: '电影&剧集',
        class_url: 'movie&tv',
    },
};
```

## 脚本 API

CokeTV 按用户操作调用相应方法。下表中的 `ctx` 是本次调用的上下文，其他参数由宿主传入。点击方法名可查看入参、返回值和示例。完整的对象写法见[可运行示例](#可运行示例)。

### 方法契约

| 方法签名 | 何时调用 | 返回值 |
|---|---|---|
| [`init(ctx, extend)`](#init-初始化) | 实例初始化或重新加载时 | 无需返回业务数据 |
| [`home(ctx, filter)`](#home-首页分类) | 加载首页分类与筛选项 | `{class, list?, banner?, filters?}` |
| [`homeVod(ctx)`](#homevod-首页推荐) | 获取首页推荐 | `{list: Vod[]}` 或数组 |
| [`category(ctx, tid, pg, filter, extend)`](#category-分类与筛选) | 进入分类、翻页或修改筛选条件 | `{page, pagecount, total?, list}` |
| [`search(ctx, wd, quick, pg)`](#search-搜索) | 单源搜索或聚合搜索 | 同分类分页结构 |
| [`detail(ctx, id)`](#detail-影片详情) | 打开影片 | `{list: [Vod]}` |
| [`play(ctx, flag, id, flags)`](#play-选集取链) | 选择线路和分集 | `{parse, url, header?}` 或多清晰度 `urls` |
| [`proxy(ctx, params)`](#proxy-源代理) | 可选，处理源代理请求 | `[状态码, MIME, 内容, 响应头, 编码标记]` |
| [`action(ctx, name, value)`](#action-自定义动作) | 可选，处理自定义动作 | 由该动作约定 |

表中带 `?` 的字段可省略。`Vod` 的结构见[返回字段](#返回字段)。以下方法片段放在默认导出对象内部。

### init 初始化

首次加载或重新初始化时，宿主调用 `init(ctx, extend)`。扩展参数是字符串，未配置时为空字符串，如果约定传入 JSON，应在源编辑页写入合法 JSON，例如 `{"language":"zh"}`。脚本可以把解析后的非敏感配置存在当前实例上。

```js
async init(ctx, extend) {
    const options = extend ? JSON.parse(extend) : {};
    this.language = options.language || 'zh';
}
```

### home 首页分类

`home(ctx, filter)` 的 `filter` 默认为 1。返回的分类标识会原样传给 `category`。所有源均可自定义[首页轮播](#首页轮播)。

```json
{"class":[{"type_id":"movie","type_name":"电影"}]}
```

### homeVod 首页推荐

宿主先调用 `home`，再调用 `homeVod(ctx)`。后者的非空推荐列表会替换前者的 `list`。若已在 `home` 给出 `list`，可以在此返回空数组，避免重复请求。

```json
{"list":[{"vod_id":"m1","vod_name":"山海","vod_year":"2024"}]}
```

### category 分类与筛选

| 参数 | 类型 | 含义 |
|---|---|---|
| `tid` | 字符串 | 首页返回的 `type_id` |
| `pg` | 数字 | 页码，从 1 开始 |
| `filter` | 数字 | 当前宿主传入 1 |
| `extend` | 对象 | 当前筛选项，例如 `{year: '2025'}`，缺省为 `{}` |

**扩展参数与分类筛选要分开处理。** `init` 接收配置字符串，`category` 接收本次筛选对象。首页用 `filters[type_id]` 返回分组，`key` 是参数名，`name` 是显示名，选项 `n` 用于展示、`v` 用于查询。网页会补“全部”。例如选中[快速开始](#可运行示例)的“2025 年”，客户端把 `{"year":"2025"}` 以 Base64 编码放入 `ext`，宿主解码后脚本读 `extend.year`。缺少条件时接受空对象或空值。

调用 `category(ctx, 'movie', 1, 1, {year: '2025'})` 时，对应的分页结果如下。

```json
{
    "page": 1, "pagecount": 1, "total": 1,
    "list": [{"vod_id":"m2","vod_name":"远行","vod_year":"2025"}]
}
```

### search 搜索

例如 `search(ctx, '山海', 0, 1)` 请求第一页。`quick` 缺省为 0，外部客户端也可能传入字符串。页码位于第四个参数。返回结构同 `category`，总页数放在 `pagecount`，条目总数放在 `total`。

```json
{
    "page": 1, "pagecount": 1, "total": 1,
    "list": [{"vod_id":"m1","vod_name":"山海","vod_year":"2024"}]
}
```

先清除关键词首尾空白，再做完整片名、别名或连续词匹配。不要拆成单字任意命中。按稳定 ID 去重，保留季数和年份，分别测试同名不同季、无结果与下一页。无命中返回空列表，网络故障或响应结构异常应报告可诊断的错误。

### detail 影片详情

`id` 是影片的 `vod_id`。批量查询时，宿主将 `ids` 按逗号拆开，逐个调用 `detail` 后合并列表。

以《山海》为例，宿主调用 `detail(ctx, 'm1')`，从结果中找到 `vod_play_from: '原画'` 和 `vod_play_url: '正片$m1-main'`。多条线路按[分隔规则](#返回字段)对齐。

```json
{
    "list": [{
        "vod_id": "m1", "vod_name": "山海",
        "vod_play_from": "原画", "vod_play_url": "正片$m1-main"
    }]
}
```

### play 选集取链

`flag` 是线路名称，`id` 是分集的播放 ID，`flags` 可能未传入。用户选集时才调用 `play(ctx, '原画', 'm1-main')`。影片 ID 与播放 ID 可以使用完全不同的站内标识。

```json
{"parse":0,"url":"https://example.invalid/m1-main.mp4"}
```

`parse: 0` 表示已取得媒体地址。多清晰度、请求头及需要进一步解析的地址见[数据模型](#返回字段)。

### proxy 源代理

`proxy` 收到查询对象，`params.__range` 为播放器请求的 Range 值。返回数组至少包含状态、类型和内容。编码标记 `0` 返回文本，`1` 将 Base64 内容解码为二进制。`2` 让宿主重定向到带票据的媒体代理，`3` 让宿主直接拉流，两者要求内容是合法 HTTP(S) 目标。遵循宿主的网络出口限制。

```js
async proxy(ctx, params) {
    if (params.file !== 'notice') return [404, 'text/plain', 'missing'];
    return [200, 'text/plain; charset=utf-8', '示例文本', {}, 0];
}
```

### action 自定义动作

`action(ctx, name, value)` 可实现脚本自定义动作。先校验动作名与输入，再按约定返回对象。公开网页的列表接口不分派 `action` 或 `proxy`。例如查询备用封面时，`name` 为 `imageCandidates`，`value` 为 JSON 字符串。动作按下列格式返回结果，找不到时返回 `{"candidates":[]}`。实现示例见[按需封面回退](#按需封面回退)。

```json
{"candidates":[{"url":"https://img.example.invalid/m1.jpg"}]}
```

## 返回字段

### Vod 影片条目

列表、推荐和搜索共用 `Vod` 结构。每项至少提供稳定的 `vod_id` 和可读的 `vod_name`。避免在影片 ID 中使用逗号，图片地址补为绝对 URL，无图时留空。推荐补全 `vod_year` 和 `vod_remarks`，便于区分同名内容。

```js
{
    vod_id: 'm1',
    vod_name: '名称',
    vod_pic: 'https://img.example.invalid/cover.jpg',
    vod_remarks: '更新到第 10 集',
    vod_year: '2024',
}
```

### 线路与分集

详情沿用列表字段，再提供简介、演员、导演、地区与播放信息。

```js
{
    vod_content: '简介',
    vod_actor: '演员',
    vod_director: '导演',
    vod_area: '地区',
    vod_play_from: '线路A$$$线路B',
    vod_play_url: '第1集$id1#第2集$id2$$$第1集$alt1',
}
```

- `vod_play_from` 的线路之间用 `$$$`。
- `vod_play_url` 使用 `名称$播放ID`，集之间用 `#`，线路之间用 `$$$`。
- 两条线路的集数可以不同，但线路数量必须与 `vod_play_from` 对齐。
- 集名和播放 ID 中避免出现 `$` 或 `#`，需要保留特殊字符时先编码，并在取链时解码。

### 播放地址与清晰度

单地址播放优先返回可直连的 MP4 或 HLS 地址，必要时提供非敏感请求头。

```js
return {parse: 0, url: 'https://cdn.example.invalid/a.m3u8', header: {Referer: ctx.rule.host + '/'}};
```

多清晰度用名称、地址交替排列。没有显式 `url` 时，宿主保留 `urls`，并取首个非空地址作为主地址。

```js
return {parse: 0, urls: ['原画', originalUrl, '高清', hdUrl]};
```

`parse: 1` 表示仍需解析。网页播放依赖可用的解析器，其他客户端能力各异。不要把普通详情页标成 `parse: 0`。

## SDK 参考

这里的 SDK 指宿主随 drpy3 提供的 `ctx` 工具和全局 `ENV`，无需安装额外的 npm 包。

### 请求与状态

脚本方法的第一个参数 `ctx` 由 drpy3 创建。用 `ctx.req` 向上游发起请求，`ctx.store` 读写持久数据，`ctx.log` 记录调试信息。每次调用得到新的上下文，不要把整个 `ctx` 保存到模块全局。

#### 上下文速查

| 能力 | 用法 |
|---|---|
| 请求 | `await ctx.req(url, options)` 或 `await ctx.lib.net.req(url, options)`，返回 `{content, headers}`。请求选项用 `headers`，播放结果用 `header` |
| HTML | `ctx.pdfh(html, rule, base?)`、`ctx.pdfa(html, rule)`、`ctx.pd`、`ctx.pdfl` 使用 jsoup 规则 |
| 源信息 | `ctx.rule`、`ctx.meta`、`ctx.key` 分别提供规则、元数据和实例标识 |
| 配置 | 全局对象 `ENV.get('KEY', '默认值')` 优先读本源，再回退全局。`ENV.set` 和 `ENV.delete` 会改配置，读配置时不要顺手覆盖用户的值 |
| 短期缓存 | `await ctx.cache.set(key, value, ttl)`，`ttl` 单位为秒。用 `await ctx.cache.get(key)` 读取，worker 回收后可丢失 |
| 持久 KV | `ctx.store.get(key, fallback)`、`ctx.store.set(key, value)`、`ctx.store.delete(key)`。按实例隔离，值应能 JSON 序列化，重启后保留 |
| 代理与日志 | `await ctx.getProxyUrl()` 获取源代理入口。校验请求参数，禁止把任意外部 URL 原样转发。`ctx.log` 或 `console.log` 只记阶段、耗时、状态和数量 |

当前 `ctx` 未提供 `syncReq` 和 `loadAsset` 这两个直接方法。网络请求使用异步接口，随包二进制文件使用[`?bytes` 导入](#导入与多文件)。

### 配置和存储

| 数据 | 存放位置 | 有效期 |
|---|---|---|
| 操作者配置的站点语言、授权信息 | `ENV` | 直到配置被修改或移除 |
| 一次调用的临时值 | 局部变量 | 本次方法返回前 |
| 可重建的分类数据 | `ctx.cache` | TTL 到期或实例内存重置 |
| 需要跨重启保留的非敏感数据 | `ctx.store` | 主动删除键或删除脚本前 |

```js
async function loadGenres(ctx) {
    const lang = ENV.get('LANGUAGE', 'zh');
    const key = 'genres:' + lang;
    const cached = await ctx.cache.get(key);
    if (cached !== undefined) return cached;
    const result = await ctx.req(new URL('/genres', ctx.rule.host).href, {
        data: {lang}, timeout: 3000,
    });
    if (result.headers.error || result.headers.status !== 'HTTP/1.1 200') {
        throw new Error('读取分类失败');
    }
    const genres = JSON.parse(result.content);
    if (!Array.isArray(genres)) throw new Error('分类格式异常');
    await ctx.cache.set(key, genres, 300);
    ctx.store.set('lastGenreCount', genres.length);
    ctx.log('分类数量', genres.length);
    return genres;
}
```

`await ctx.cache.delete(key)` 清除内存缓存。`ctx.store.get('lastGenreCount', 0)` 同步读取持久值，缺失时返回 0。不要把含授权的请求头和完整播放地址写入日志。

### 网络请求

#### ctx.req(url, options)

`await ctx.req(url, options)` 返回 `{content, headers}`。HTTP 状态在 `headers.status`，如 `'HTTP/1.1 200'`。请求发送失败时检查 `headers.error`。脚本应限制目标站点，避免直接请求来自搜索词或播放 ID 的任意 URL。

| 选项 | 类型 | 行为 |
|---|---|---|
| `method` | 字符串 | 默认 GET，支持 POST 等方法 |
| `headers` | 对象 | 与当前上下文请求头合并，可显式指定 Referer 和 User-Agent |
| `data` | 对象 | GET 或 HEAD 添加查询参数，其他方法按内容类型编码 |
| `body` | 字符串等 | 自行构造的请求体，非 GET/HEAD 时优先于 `data` |
| `timeout` | 数字 | 毫秒，宿主请求层上限 60000，不延长方法执行时间 |
| `redirect` | 数字 | 设为 0 禁用重定向，普通外部请求默认最多跟随 5 次 |
| `encoding` | 字符串 | 响应未指定 charset 时使用，缺省 UTF-8 |
| `buffer` | 数字 | 缺省文本，1 为字节数组，2 为 Base64 |

#### POST 与并发

```js
const result = await ctx.post(new URL('/api/list', ctx.rule.host).href, {
    headers: {'Content-Type': 'application/json'},
    data: {category: 'movie', page: 1},
    timeout: 4000,
});
```

- `ctx.request(url, options)` 与 `ctx.req` 等价。`ctx.post` 强制使用 POST。
- `await ctx.batchFetch([{url, options}])` 并发返回按输入顺序排列的正文数组，不含响应头。需要区分 HTTP 状态时使用 `ctx.req`。
- `await ctx.download(url, options)` 返回 Base64 内容。并发和下载都会占用本次方法的时间与内存。

#### 接入 JSON API

在示例脚本中添加下方函数，按实际响应映射分类和搜索字段。

```js
async function fetchPage(ctx, path, params) {
    const url = new URL(path, ctx.rule.host).href;
    const {content, headers} = await ctx.req(url, {data: params, timeout: 4000});
    if (headers.error) throw new Error('列表请求失败');
    if (!/^HTTP\/\S+ 2\d\d\b/.test(headers.status || '')) throw new Error('列表响应状态异常');
    const data = JSON.parse(content);
    if (!Array.isArray(data.items)) throw new Error('列表字段缺失');
    return {
        page: params.page,
        pagecount: Number(data.pages) || 0,
        list: data.items.map(item => ({
            vod_id: String(item.id),
            vod_name: item.title,
            vod_pic: item.pic ? new URL(item.pic, url).href : '',
            vod_year: String(item.year || ''),
            vod_remarks: item.remark || '',
        })),
    };
}
```

例如在 `search` 中调用 `return fetchPage(ctx, '/api/search', {wd, page: pg})`。网络失败可能返回空正文和 `headers.error`，HTTP 404 也可能带正文，因此要先检查状态，再解析内容。字段和分页算法按实际接口调整。

### 时间与缓存

| 操作 | 当前宿主行为 |
|---|---|
| 搜索 | 出队后执行上限 6 秒。多站并发、重试和解析要共用这段时间，建议预留返回时间 |
| 首页 | `home` 与 `homeVod` 分别计时，各 30 秒 |
| 分类、详情、播放、源代理 | 每次操作 30 秒 |
| 普通 `action` | 60 秒。宿主调用封面候选时单独限制为 2.5 秒 |

同一源串行执行。超时会回收所属 worker，内存状态会丢失。`ctx.req` 的超时不能延长宿主上限。

成功的合并首页按上下文缓存 5 分钟，并发请求合并。`homeRefresh=1` 主动更新首页，连续更新有 10 秒合并窗口。`refresh` 用于重新加载引擎。修改脚本、参数、ENV 或重置源进程会让缓存失效。分类、单源搜索、详情和播放不读首页缓存。临时播放地址尽量在 `play` 阶段获取。

### HTML 站点

#### 解析器与 URL 工具

| 方法 | 结果 |
|---|---|
| `ctx.pdfa(html, selector)` | 匹配多个节点，返回片段数组 |
| `ctx.pdfh(html, rule, base?)` | 读取文本或属性，例如 `h3&&Text`、`a&&href` |
| `ctx.pd(html, rule, base)` | 读取链接或图片地址，传入页面 URL 补全相对路径 |
| `ctx.pdfl(html, selector, textRule, urlRule, base)` | 批量提取 `标题$地址` 字符串数组 |
| `ctx.joinUrl(base, path)` | 将相对路径与基地址拼接 |
| `ctx.buildQueryString(params)` | 把对象编码为 URL 查询字符串 |
| `ctx.getHome(url)` | 取得站点协议与主机部分 |
| `ctx.md5(text)`、`ctx.base64Encode(text)`、`ctx.base64Decode(text)` | 摘要与格式转换，不用于保密 |

#### 从页面提取分类列表

```js
async category(ctx, tid, pg) {
    const url = `${ctx.rule.host}/list/${encodeURIComponent(tid)}/${pg}.html`;
    const html = (await ctx.req(url)).content;
    const items = ctx.pdfa(html, 'div.item');
    return {
        page: pg,
        pagecount: 1,
        list: items.map(item => ({
            vod_id: ctx.pdfh(item, 'a&&href'),
            vod_name: ctx.pdfh(item, 'h3&&Text'),
            vod_pic: ctx.pd(item, 'img&&src', url),
        })),
    };
}
```

jsoup 规则写法以编辑器实际验证结果为准。相对图片/播放地址要补成绝对 URL。

## HTTP API

客户端通过宿主访问启用的源。以下路径相对于 CokeTV 的服务地址，`:id` 代表源实例 ID。使用 `URLSearchParams` 处理中文、播放 ID 和 Base64 参数。

### 公开观影接口

| 方法与路径 | 参数 | 返回 |
|---|---|---|
| `GET /watch/sources` | 无 | 源数组，含 `id`、`name`、`searchable`、`filterable`、`navigation` 等字段 |
| `GET /watch/sources/:id` | 可选 `homeRefresh=1` | 合并后的首页，含 `class`、`list` 等 |
| `GET /watch/sources/:id` | `ac=list&t=movie&pg=1`，可选 `ext` | 分类分页列表 |
| `GET /watch/sources/:id` | `wd=山海&pg=1` | 单源搜索分页列表 |
| `GET /watch/sources/:id` | `ac=detail&ids=m1` | `{list: [Vod]}`，影片含线路与分集 |
| `POST /watch/sources/:id/play` | JSON 请求体，`play` 必填，`flag` 为线路名 | 播放响应，见下文 |
| `GET /watch/search` | `wd` 必填，可选 `pg`、逗号分隔的 `sources` | 跨源搜索结果，按源分组 |

### 从搜索到详情

在 CokeTV 网页同源环境运行以下代码。它从源列表中选择一个可搜索的源，查询第一页后读取第一项的详情。把关键词改成该源实际提供的片名。

```js
async function readJSON(path, options) {
    const res = await fetch(path, options);
    if (!res.ok) throw new Error('CokeTV HTTP ' + res.status);
    return res.json();
}

const sources = await readJSON('/watch/sources');
const source = sources.find(s => s.searchable);
if (!source) throw new Error('没有可搜索的源');
const api = '/watch/sources/' + encodeURIComponent(source.id);
const page = await readJSON(api + '?' + new URLSearchParams({wd: '山海', pg: '1'}));
if (!page.list?.length) throw new Error('没有匹配影片');
const query = new URLSearchParams({ac: 'detail', ids: page.list[0].vod_id});
const detail = await readJSON(api + '?' + query);
```

分类筛选使用 UTF-8 JSON 的标准 Base64 作为 `ext`，再由 `URLSearchParams` 编码进查询串。例如 `{"year":"2025"}` 对应 `eyJ5ZWFyIjoiMjAyNSJ9`。

### 选择分集并播放

从详情按相同的线路下标取出 `flag` 和分集列表。以下示例使用第一条线路的第一集，依赖上一段的 `readJSON`、`api` 和 `detail`。

```js
const item = detail.list[0];
const flag = item.vod_play_from.split('$$$')[0];
const episode = item.vod_play_url.split('$$$')[0].split('#')[0];
const play = episode.slice(episode.indexOf('$') + 1);
const media = await readJSON(api + '/play', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({flag, play}),
});
```

可选 `parser` 为解析器下标，`delivery` 接受 `direct` 或 `proxy`。普通网页视频一般得到 `{url, type, parses, parser}`，`url` 可为站内相对路径。网盘直连可含 `direct: true`。收到 `needsParse: true` 时需选择可用解析器，`iframe` 表示网页解析入口。媒体和封面票据会过期，应重新获取，不能作为长期地址保存。

### 聚合搜索

`GET /watch/search?wd=山海` 默认返回 JSON，包含 `query`、`page`、`truncated`、`limit`、`timeoutMs` 和 `groups`。每组有 `source`、`results`、`pagecount`、`took`，失败组另有 `error`。单个源失败时其他组仍然可用。点击结果时使用该组的 `source.id` 请求详情。

需要边搜边展示时发送 `Accept: application/x-ndjson`。按换行符解析每条完整 JSON，依次处理元数据、`{index, group}` 和 `{"done":true}`。各组可能乱序到达，不能把网络分块当作 JSON 边界。

### 订阅与受保护的源接口

- TVBox 用 `/tvbox/<令牌>` 获取配置，按配置中的站点 API 地址访问。猫影视使用 `/cat/<令牌>/index.js.md5` 导入。订阅地址包含凭据，请勿公开分享。
- `GET /api/:module` 和 `POST /api/:module` 接受源实例 ID。使用管理授权或覆盖该源的有效订阅凭据。POST 请求体的同名字段优先于查询参数。不要把管理员凭据放进公开前端。
- 该接口支持首页、分类、搜索、详情等查询。用 `flag` 和 `play` 取链，用 `ac=action&action=名称&value=值` 分派动作。源结果与网页播放响应不同，参见[方法契约](#方法契约)。
- 参数无效时检查 HTTP 400，凭据或权限问题检查 403，源不存在检查 404。对非成功状态先处理错误，再判断列表是否为空。


## 扩展功能

### 按需封面回退

#### 选择图片加载方式

| 需求 | 脚本写法 | 实际行为 |
|---|---|---|
| 普通封面 | `vod_pic` 填公开图片绝对地址 | 默认由客户端取图 |
| 需要来源头 | `vod_pic: 'https://img.example.invalid/a.jpg@Referer=https://example.invalid/'` | 宿主生成绑定源和目标的临时代理地址 |
| 原图不稳定或缺图 | 在条目中另加 `vod_pic_fallback: 'm1'`，并实现 `imageCandidates` | 宿主发放封面票据，收到图片请求后才尝试原图和候选图 |

`vod_pic_fallback` 用本源可识别的非空字符串，通常取 `vod_id`，最长 1000 字符。首页、分类、搜索和详情都应使用相同的条目转换逻辑。取图失败后网页使用片名样式占位，TVBox 和猫影视通过封面票据可得到宿主生成的片名海报。仅返回空的 `vod_pic` 无法触发宿主候选查询。

#### imageCandidates 动作

目录请求不探测图片。首次封面 GET/HEAD 优先读取原图。原图缺失、超时、状态错误、超限或格式不支持时，宿主才调用该源的标准 `action(ctx, 'imageCandidates', value)`。`value` 是 `{id, name, year}` 的 JSON 字符串，`id` 为本源返回的 `vod_pic_fallback`。源按站内影片身份匹配完整片名、季数和已知年份，返回 `{candidates: [{url, referer?}]}`，最多六张。不得模糊匹配不同季、上下部或同名翻拍。不要返回 Cookie、Authorization 或任意脚本。

候选方法只读取有限元数据，不自行下载图片、扫描全站或启动后台任务。宿主候选查找的执行上限为 2.5 秒，优先级低于播放、详情和搜索。没有可靠匹配时返回 `{candidates: []}`。下例中的 `findMatchingPosters` 由源作者实现。

```js
async action(ctx, name, value) {
    if (name !== 'imageCandidates') throw new Error('未知操作');
    const {id, name: title, year} = JSON.parse(value);
    // 校验本源ID，再在有限站内结果中核对完整标题、季数和年份。
    const candidates = await findMatchingPosters(id, title, year);
    return {candidates};
}
```

#### 取图限制与缓存

宿主逐跳检查公开图片地址，只发固定浏览器 UA 和有效 Referer。支持 JPEG、PNG、GIF 和 WebP，单图上限 2 MiB。原图限时 1.2 秒，每张候选限时 1.5 秒，含排队总计 8 秒。最多同时验证两张候选，成功后取消其余请求。

相同请求合并，最多同时执行 8 个取图任务，含排队共 64 个。内存缓存最多保存 512 张图片（合计 32 MiB，1 小时）、1024 个选中地址（7 天）和 2048 个失败 URL（5 分钟）。普通占位图缓存 1 分钟，暂时无法处理时只缓存 3 秒。修改脚本、参数或 ENV 后应刷新目录获取新票据。停用源或撤销订阅会使关联票据失效。

### 导航源

在通用模板中打开 `meta.navigation`，点击网页首页推荐或分类条目时，CokeTV 就用 `vod_name` 发起聚合搜索。下面的脚本只提供片单，因此关闭本源搜索。

```js
export default {
    meta: {
        navigation: true, // 点击影片时，true 按片名跨源搜索，false 打开本源详情
        searchable: false, // 本源是否支持按关键词搜索影片
        filterable: false, // 本源是否支持按年份、地区等条件筛选分类列表
        title: '示例导航',
        lang: 'dr3',
    },
    rule: {host: 'https://example.invalid'},
    async home() { return {class: []}; },
    async homeVod() {
        return {list: [
            {vod_id: 'hot-1', vod_name: '热播片名'},
        ]};
    },
};
```

#### 不同客户端的行为

只提供片单时可省略 `detail` 和 `play`。保持 `vod_name` 为准确片名，保留季数，把清晰度和更新进度放进 `vod_remarks`。订阅中至少要有一个可搜索的源。若本源也提供资源，开启 `searchable` 并实现 `search`、`detail` 和 `play`。本源返回的搜索结果应使用能直接交给 `detail` 的影片 ID。

| 客户端 | 点击推荐后的行为 |
|---|---|
| 网页 | `/watch/search?wd=<片名>` 查询最多 12 个已启用、可搜索的源。每组最多 50 项，整轮含排队最多等 30 秒，单源执行最多 6 秒。结果按源分组，允许部分失败，聚合缓存 30 秒 |
| TVBox | 宿主为导航源输出 `indexs: 1`。支持它的 FongMi 客户端按片名搜索订阅内可搜索的源。刷新订阅后生效，其他客户端和分类页的行为取决于客户端支持 |
| 猫影视 | 宿主按订阅顺序分批查询，最多 12 个源，每批 3 个，整轮上限 12 秒。搜索和详情的片名规范化后须与导航片名一致，双方年份已知时须相同。找到有线路的一批后即停止。直接打开搜索结果时只查询本源详情 |

### 首页轮播

所有源可在 `home` 返回 `banner: [{title, backgroundImage, genre?, subtitle?, actors?, description?}]`。网页最多显示五张，点击轮播按片名跨源搜索。省略 `banner` 时使用系统推荐，显式返回 `banner: []` 时隐藏轮播。轮播独立于三个开关。

### 网盘分享源

115 与光鸭分享由宿主处理。对已校验的标准分享链接 `shareUrl`，在 `detail` 中返回以下结构。也兼容已有 `push://` 编码分享。

```js
return {list: [{
    vod_id: id,
    vod_name: title,
    vod_play_from: '网盘',
    vod_play_url: '分享$' + shareUrl,
}]};
```

#### 账号和播放权限

账号在管理后台配置。宿主展开目录并生成限定作用域的 `coketv-netdisk:` 分集引用，源不应自行构造或解析这些引用，也不需要为这些分享实现平台登录和取链。默认由客户端直连临时地址，失败不会自动切换中转。账号、授权和转存细节见[网盘开发契约](AI_HANDOFF.md#网盘开发契约)。

## 导入与多文件

### ZIP 目录结构

单文件入口用 `.js`。ZIP 可以直接在根目录放入口文件，或按以下目录组织，辅助模块、资产和解析脚本按需提供。

```text
spider/js_dr3/源.js
spider/js_dr3/lib/helper.mjs
spider/js_dr3/lib/module.wasm
json/参数.json
jx/解析.js
```

### 文件限制与更新

- 仅 `spider/js_dr3/` 直属的非 `_` 开头 `.js` 文件注册为源。根目录文件自动映射到这个目录。文件名决定脚本 ID，改变版本号时保持入口文件名不变。
- 支持相对 ESM/CJS 模块。读取随包资产可写 `import bytes from './lib/module.wasm?bytes'`，得到 `Uint8Array`。`.wasm`、`.bin`、`.dat` 仅允许放在源目录内。
- ZIP 拒绝越界、隐藏路径和符号链接；最多 1000 个文件，单文件解压后不超过 8 MiB，总计不超过 32 MiB。已有同路径文件内容不同时整包拒绝，不覆盖原文件。
- 不支持远程依赖下载、`@dependencies` 自动安装或 OmniBox SDK。

## 调试与验收

### 验收清单

编辑器只执行已保存版本。查看“调试终端”和 JSON 返回，按脚本声明的功能逐项检查。

- [ ] **导入**后名称正确，搜索、筛选、导航标记符合预期。后台新建或导入会自动创建源。
- [ ] **首页和分类**有正确的分类 ID、推荐与封面。切换筛选、清空条件、翻到第二页和末页时无错页或重复整页。
- [ ] **搜索**测准确片名、同名不同季、无结果和超时。开启跨源点击时，检查能否找到本源和其他可搜索源的结果，点开结果不应重复搜索。
- [ ] **详情与播放**核对线路数和集数，逐条线路抽测首尾集、切集与重播。验证实际媒体可播放，不能只检查 `play` 返回了地址。
- [ ] **可选能力**分别测试原图成功、原图失败且候选可用、全部失败。网盘测试目录展开、选集播放和无授权时的提示。
- [ ] **交付**注明脚本版本、入口文件、所需 ENV 键名及用途、测试过的客户端和未验证事项。检查包内没有私密配置或真实凭据。

### 命令行诊断

可选的命令行诊断只抽查首页、首个分类和样本详情。交互终端会隐藏密码输入，也可用 `--password-stdin` 从管道读取。

```sh
npm run verify -- <源实例ID> [服务地址]
```

## 发布与使用

新源默认启用。先用网页验证，再到“订阅管理”将源加入目标订阅，刷新客户端配置。

| 客户端 | 路径 |
|---|---|
| 网页 | `/watch?source=<源ID>` |
| TVBox | `/tvbox/<Token>` |
| 猫影视 | `/cat/<Token>/index.js.md5` |

需要多套独立配置时，可用不同文件名创建独立源，分别设置名称、扩展参数和本源 ENV。

## 常见问题

| 现象 | 先检查 |
|---|---|
| 首页有分类但没影片 | 是否实现 `homeVod`，或 `home` 是否返回 `list` |
| 搜索不可用 | `meta.searchable` 是否为 `true`，`rule` 是否有同名字段覆盖声明，`search` 是否处理空关键词 |
| 详情没有线路 | `vod_play_from` / `vod_play_url` 是否都返回且线路数一致 |
| 播放 403/404 | 检查地址是否过期、是否需指定 `Referer` 或 `User-Agent`，勿把账号 Cookie 下发客户端 |
| 播放地址是网页 | 先找直链。`parse: 1` 需要解析器，不能指望所有客户端 |
| 请求超时 | 接口慢或分页过大时，缩短 timeout、加缓存、减少并发 |
| 中文乱码 | 先确认响应头的 charset，缺失时通过 `ctx.req` 的 `encoding` 指定编码 |
| 详情 ID 不稳定 | 用站点内稳定 ID，不要用会变的展示序号 |
| 导航源点击没反应 | 确认 `meta.navigation: true`，且条目有 `vod_name`，同时至少有一个启用的可搜索源 |

## 兼容性与实现依据

CokeTV 不运行 OmniBox 的 `omnibox_sdk`、`spider_runner` 或 Python 源。迁移时按本文的 `(ctx, ...)` 签名和返回字段重写，不能只改语言标记。运行和部署见 [README](../README.md)，可信脚本与访问控制见 [安全说明](../SECURITY.md)。

核对实现时可直接查看[导入检查](../src/sources.js)、[能力识别](../src/source-capabilities.js)、[方法分派](../src/worker.js)、[宿主适配](../src/drpy3.js)、[封面回退](../src/source-covers.js)和[协议测试](../tests/drpy3.test.js)。
