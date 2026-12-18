# CokeTV AI 交接

2026-12-17 整理。先读 [AGENTS.md](../AGENTS.md) 中的用户决定，再按下表找代码。本文只保留维护当前版本需要的信息。历史脚本修复、旧镜像摘要和逐次测试记录可从 `git log -- docs/AI_HANDOFF.md` 查找。

## 接手入口

CokeTV 用 Node.js 22 运行 drpy3 源，提供网页观影、TVBox 和猫影视订阅，支持 115 与光鸭。站点脚本由用户本地导入。新部署的源列表为空是正常状态。

| 先核对什么 | 依据 |
|---|---|
| 本地源码 | `git status -sb`、`git log -1 --oneline`、`node -p "require('./package.json').version"`。本次调整基于 `7b4f638`，版本为 `0.2.22` |
| 最近一次有验收记录的镜像 | 2026-12-16 发布 `ghcr.io/tardlk/coketv:sha-a8a7ced`，`linux/amd64`。见[发布记录](#发布记录) |
| 部署中的 NAS | 本次未连接。只读访问目标的 `GET /health` 查看 `ok` 和 `version`。同版本可能有多次构建，精确核对还要看运行容器的镜像 ID 和 revision |
| 本轮改动 | 统一脚本模板与能力声明。网页轮播按脚本返回内容选择，网页和猫影视聚合搜索按搜索能力选源。猫影视区分片单和搜索结果，避免重复搜索。无需迁移数据 |

不要把本地 HEAD、远端分支、镜像标签与 NAS 容器当作同一个状态。修改某站点脚本时，先确认部署机实际导入的版本和源实例 ID，源码仓库不能反映 NAS 上有哪些源。

### 本次验收

2026-12-17 在 macOS arm64、Node.js 22.23.5 上，将受版本控制的项目文件复制到独立空目录，按锁文件安装依赖后完成检查、构建和全量测试。依赖真实站点的用例因空目录无私有脚本而跳过。用固定样本验证同一源同时支持跨源点击和本源搜索，覆盖网页交互、猫影视详情与播放、TVBox 订阅字段。本轮未运行 Docker 矩阵，未对 NAS、真实网盘或播放器做实机验收。

## 本地复现

在仓库根目录执行。使用 Node.js 22 和锁文件安装依赖。若本机只有 `.tools/node-v22.*/bin`，先将对应的 `bin` 目录加入当前终端的 `PATH`。

```sh
node --version
npm ci
npm run check
npm run build
npm test
```

`npm run check` 检查语法、未定义标识符、引擎目录清单和来源哈希。先构建再测试，让静态资源测试使用新产物。后端为 node:test，前端为 Vitest。无私有站点脚本时，`tests/site-sources.test.js` 的相关用例会跳过，不能据此声称真实站点已验证。

需要在浏览器手动验证时，另起一个仅本机可访问的实例。以下为 macOS 和 Linux 示例，端口占用时换空闲端口。

```sh
demo_dir="$(mktemp -d)" && HOST=127.0.0.1 PORT=54059 DATA_DIR="$demo_dir" npm start
```

先访问 [健康检查](http://127.0.0.1:54059/health)，再进 [后台](http://127.0.0.1:54059/admin) 完成初始设密。在“源管理”粘贴[固定示例](SOURCE_DEVELOPMENT.md#可运行示例)，从[网页](http://127.0.0.1:54059/)测试分类、搜索、详情和取链。示例 URL 不提供真实视频。停止服务后，临时目录可能含凭据，按私密数据处理。

空目录启动时，`GET /watch/sources` 应返回 `[]`。未预设管理密码时，`GET /admin/state` 在首次设密前返回 `428 ACCESS_SETUP_REQUIRED`，设密后未登录返回 `401`，有效管理凭据返回 `200`。首次设密前只允许可信人员访问新实例。

## 代码与测试索引

先判断异常发生在哪一层。网页和订阅都缺数据时先查源返回和共享处理，只有单个客户端异常时先看对应适配代码。下表文件名以仓库根目录为起点。

| 任务 | 入口及关键文件 | 优先看的测试 |
|---|---|---|
| 入口、鉴权、路由、监听 | `src/server.js`、`src/auth.js`、`src/origin.js`、`src/listen.js` | `tests/access.test.js`、`tests/admin-origin.test.js`、`tests/listen.test.js` |
| 源排序 | `web/source-order.js`、`web/App.vue`、`src/server.js` 的 `PUT /admin/instances/order`，顺序保存在 `state.instances`，订阅独立排序 | `tests/ui/console.test.js`、`tests/source-deletion-api.test.js` |
| 管理台、脚本编辑与导入 | `web/App.vue`、`web/SourceWorkspace.vue`、`src/sources.js`、`src/store.js`、`src/source-capabilities.js` | `tests/ui/console.test.js`、`tests/ui/workspace.test.js`、`tests/source-deletion.test.js` |
| 首页、搜索、封面 | `web/WatchApp.vue`、`web/WatchPoster.vue`、`src/home-cache.js`、`src/source-covers.js`、`src/poster-image.js` | `tests/home-cache.test.js`、`tests/navigation-search.test.js`、`tests/source-covers.test.js` |
| 源执行与超时 | `src/runner.js`、`src/source-queue.js`、`src/worker.js`、`src/drpy3.js`、`src/drpy3-loader.mjs` | `tests/drpy3.test.js`、`tests/runner-pool.test.js`、`tests/source-scheduling.test.js` |
| TVBox 和猫影视 | `src/subscriptions.js`、`src/cat-subscriptions.js`、`src/cat-client.cjs`、`src/cat-navigation.js` | `tests/subscription-tokens.test.js`、`tests/cat-subscriptions.test.js`、`tests/cat-navigation.test.js` |
| 播放、媒体代理和出口 | `web/WebPlayer.vue`、`src/content.js`、`src/playback.js`、`src/media.js`、`src/outbound.js`、`src/ssrf.js` | `tests/playback-egress.test.js`、`tests/subscription-egress.test.js`、`tests/ui/web-player.test.js` |
| 网盘账号与分享 | `src/netdisk/service.js`、`src/netdisk/pan115.js`、`src/netdisk/guangya.js`、`web/NetdiskManager.vue` | `tests/netdisk-integration.test.js`、`tests/netdisk-direct.test.js`、`tests/netdisk-versions.test.js` |
| 日志、快照与恢复 | `src/activity.js`、`src/logging.js`、`src/backups.js`、`src/backup-worker.mjs` | `tests/activity.test.js`、`tests/logging.test.js`、`tests/backups.test.js` |

局部验证可以运行 `node --test tests/drpy3.test.js` 或 `npm run test:ui -- tests/ui/watch.test.js`。涉及新源时先读[脚本手册](SOURCE_DEVELOPMENT.md)。`npm run verify -- <源实例ID> [服务地址]` 只抽查首页、首个分类和详情，不能代替媒体传输测试。

## 常见问题的定位顺序

- **首页数据不对**。先看 `/watch/sources` 返回的 `home`。显式指定的可用源优先，否则回退首个可用源。所有源优先使用脚本轮播，省略 `banner` 时回退系统推荐，空数组隐藏轮播。服务端合并 `home` 与 `homeVod`，成功结果缓存 5 分钟。区分 `homeRefresh=1` 的首页更新与 `refresh` 的引擎重载。
- **搜索慢**。同源串行，`SOURCE_WORKERS` 默认 2，可设 1–4。单源搜索从出队后开始计时，执行上限 6 秒。网页聚合最多 12 个源，整轮含排队最多等 30 秒。先对照排队与实际执行耗时，再决定是否修改脚本。源代理、播放与详情优先于其他源尚未开始的搜索。
- **导航点开无结果**。网页按片名聚合搜索，开启 `searchable` 的本源也可参与。片单与搜索结果的点击行为分开验证。TVBox 通过 `indexs: 1` 交给支持的客户端。猫影视直接请求导航详情时，宿主在当前订阅内每批查询 3 个源，最多 12 个，合计 12 秒，核对片名与已知年份。先确认订阅包含可搜索源，更新后刷新客户端订阅。
- **封面缺失**。核对 `vod_pic`、来源头和 `vod_pic_fallback`。有回退声明时，图片请求才会触发原图探测和备用候选。`imageCandidates` 的执行上限为 2.5 秒。网页用 `WatchPoster` 渲染片名卡，订阅端由宿主生成图片。见[封面回退](SOURCE_DEVELOPMENT.md#按需封面回退)。
- **取链成功但不能播放**。按线路检查详情中的分集 ID、`play` 结果、解析方式和最终客户端。区分直连和中转，实际验证 GET、HEAD、Range、HLS 子清单与分片。不要把 URL、请求头、令牌或账号信息贴进公开日志。

## 网盘开发契约

脚本只返回[标准分享链接](SOURCE_DEVELOPMENT.md#网盘分享源)，兼容既有 `push://` 编码。宿主按账号展开目录、隔离不同分享版本的失败、生成并校验 `coketv-netdisk:` 引用。脚本不拼接内部引用，不接管平台登录。

客户端默认直连临时媒体地址，显式 `delivery: 'proxy'` 才请求中转。账号变更使旧引用失效，已下发直链仍由平台控制有效期。光鸭按需转存遵循 [AGENTS.md](../AGENTS.md) 的约定。115 独立诊断可用 `scripts/netdisk-verify.mjs`，使用独立的 `NETDISK_TEST_DIR` 和 `NETDISK_TEST_PASSWORD`，只在本机运行。

## 数据与兼容性

- `DATA_DIR` 默认是项目内 `data/`。`state.json` 管理实例与订阅，`admin.json`、`netdisk/`、`runtime/config/` 和 `backups/` 含私密内容。`runtime/spider/js_dr3/` 存放用户脚本，`runtime/data/drpy3/` 为实例 KV，`revisions/` 为脚本历史。不要对整个仓库执行清除忽略文件的命令。
- v1 首次升级在刷新运行库前创建 `backups/before-drpy3-*`，旧源保留为待迁移。迁移要保留实例 ID、参数、ENV 和订阅关系。遇到状态损坏先停机保护现场，按[快照恢复流程](../README.md#数据快照与恢复)恢复匹配的代码和数据。不要让两个进程同时写同一目录。
- `engine/UPSTREAM.json` 记录 drpy3 0.1.0 和宿主辅助库的来源与校验值。`src/host/controllers/` 由 worker 动态加载。`scripts/container-matrix.mjs` 会向测试容器注入验收脚本。清理时需核对动态引用和工作流。
- 公开、订阅和可信请求的出口权限不同。变更媒体代理或嵌套 HLS 时，检查子票据是否继承父级权限、源、订阅及适用的账号范围。详见[安全策略](../SECURITY.md)。

## 发布记录

最近一次确认发布于 2026-12-16。以下是该次发布的证据，`latest` 以后可能移动。

| 项目 | 值 |
|---|---|
| 版本与平台 | `0.2.22` · `linux/amd64` |
| 构建提交 | [a8a7ced](https://github.com/tardlk/CokeTV/commit/a8a7ced8d21964fb6e71f8f1176998eee66d49ab) |
| 固定标签 | `ghcr.io/tardlk/coketv:sha-a8a7ced` |
| 清单摘要 | `sha256:c3bcb34e8dfaf0f49de6180cb0a1471a8bbdaa323f86ac613921d66b5085a97e` |
| 镜像 ID | `sha256:7d433f0f7ab7f1aa8515f64c6ec3fc74cb5886976a8d20a27baf2e88dfd965b9` |
| 验收记录 | [Verify](https://github.com/tardlk/CokeTV/actions/runs/49702769988) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/49702769962) |

按用户要求推送。普通 `main` 或 `v*` 标签推送会触发[镜像工作流](../.github/workflows/docker.yml)，先在原生 amd64 上检查和构建，运行容器矩阵，再校验并发布同一个候选镜像。PR 不发布，手动运行默认 `dry_run`。[已发布镜像验证](../.github/workflows/image-verify.yml)可按固定标签或摘要复验。

## 下次交接怎么更新

1. 写清本轮真实改动、验证环境、未验证项和仍需处理的问题。测试数量以本次命令输出为准。
2. 确认发布后替换上表，保留构建提交、固定标签、摘要、镜像 ID 和 Actions 链接。单独注明是否实测 NAS，不推断设备已升级。
3. 长篇排障过程留在 Git 历史。站点专有信息、账号和私有调试记录不进公开交接。长期产品约定维护在 AGENTS，接口签名维护在源脚本手册。
