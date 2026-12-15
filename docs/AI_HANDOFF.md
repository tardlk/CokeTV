# CokeTV 接手记录

更新：2026-12-15。当前源码版本 **0.2.21**，用户已明确 **只保留 drpy3 一个源执行引擎**；工作方式继续直接在 `main` 工作，不主动创建分支或 PR。

## 0. 当前接手入口（先看本节）

- **当前 latest（2026-12-15，Emby 按需搜索）**  `ghcr.io/tardlk/coketv:latest` 与 `:sha-e35463c` 已发布。版本 0.2.21，平台 `linux/amd64`，源码 `e35463c2b95a35a4d85b4bb83f40ddf844e22c2b`。两个标签的清单摘要均为 `sha256:d5d9a0016afd8e81043c42db14a49f2f6e42e14787b1fb56d798bb4c2eef58ef`，镜像 ID `sha256:ee7cfff5c051ef6073b3b5b060c6ccf3b3899189a55c643867121b677d5ce796` 与容器验收结果一致。0.2.20 的 Emby 只查有限推荐目录，搜《老友记》只命中《古宅老友记》。本版已将 `Items` 和 `Search/Hints` 的片名搜索接入订阅内启用的自动媒体库搜索源，跳过导航源和旧手动目录。每源取第一页最多 50 条，合并已有目录，优先同名和各季。相同请求复用结果，首批最多等待 7 秒，慢源可在后续同词请求中补齐。点击后才加载分集和版本，临时条目只存在内存，重启或缓存淘汰后需重搜。已签发的 ID 沿用原值。Mac 测试副本通过 Emby 接口实测 3Q 第一季 24 集、首集 19 条线路，一条线路分片返回 429，另一条读取到 MPEG-TS 数据。网盘观影能搜到并打开详情，源返回的分集列表较长，未逐集核对。未在 VidHub 界面验证。检查、构建通过，后端 339 项通过、11 项跳过，前端 99 项通过。未修改 NAS。[Verify](https://github.com/tardlk/CokeTV/actions/runs/49504916277) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/49504916450)

- **历史镜像（2026-12-15，Emby 网盘播放）**  `ghcr.io/tardlk/coketv:latest` 与 `:sha-5e16965` 已发布。版本 0.2.20，平台 `linux/amd64`，源码 `5e169652c0d234ffc34fbba083f67b0cfd123ff1`。两个标签的清单摘要均为 `sha256:9bc6d7eb40009c5dc359d742959ee035fe5baaa8334be53dc842477dbcb25135`，镜像 ID `sha256:3cd0a053a912963eaef84075b3493f79305bde977ee85223b3b746d6ed0d5ae2` 与容器验收结果一致。网盘版本的线路序号、名称可能随源站返回顺序改变。播放时在同一作品的最新详情内用已有的网盘类型、分享 ID 和文件 ID 定位文件，按最新线路与引用取链。匹配失败仍返回 409，普通源仍按线路与分集名匹配。光鸭电影、115 剧集已覆盖线路换序、改名、文件替换、分享消失和跨网盘同名冲突。实际光鸭分享中两个文件从版本 1 移至版本 3，重放旧目录后都匹配正确。光鸭要求转存后才能下载。验证时未写入网盘，使用模拟媒体地址测试重定向，未实测视频播放。后端 336 项通过、11 项跳过，前端 99 项通过，容器验收通过。[Verify](https://github.com/tardlk/CokeTV/actions/runs/49490755529) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/49490755550)

- **历史镜像（2026-12-15，Infuse 两层封面）**  `ghcr.io/tardlk/coketv:latest` 与 `:sha-5e436df` 已发布。版本 0.2.19，平台 `linux/amd64`，源码 `5e436df4310f61db98702a76737b5a9375903412`。两个标签的清单摘要均为 `sha256:43f89ae47f510bbb9abf6d6b5283dda30b7b999a5559d6da920e5e0d83c5464b`，镜像 ID `sha256:f837ff12b8421e970ab62163eec1d98efa8ef916c7ca44ae8576a2656e9cab2b` 与容器验收结果一致。Emby 媒体库按名称和类型生成 16∶9 入口图。详情缺图时沿用同一影片 ID 的列表图，保留图片来源头，按需校验原图和候选，失败显示片名卡。更新 Primary 标签和 Etag，保留条目 ID 和订阅范围。本机 Infuse 直连测试服务，重启后可重新进入剧集列表。通过本地 Emby 接口抽测，24 张入口图和 33 张条目图均可解码，条目图含 5 张片名卡。测试副本、账号、辅助工具和本机 DNS 配置均不随镜像发布。后端 334 项通过、11 项跳过，前端 99 项通过，容器验收通过。[Verify](https://github.com/tardlk/CokeTV/actions/runs/49478215582) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/49478215533)

- **历史镜像（2026-12-15，Infuse 与 Emby 目录性能）**  `ghcr.io/tardlk/coketv:latest` 与 `:sha-e08087f` 已发布。版本 0.2.18、`linux/amd64`，构建源码 `e08087ff30a8d2a8061c045d0b3b76de409c3d52`。匿名核对两标签的清单 digest 均为 `sha256:8bd52913b5087731cff0911b317d7fd803d43442395d62c5cb1d74939285b7b0`，image ID 为 `sha256:e4c41e81ce3f945bc75f709a6be4f542b5af95e7abb89d919dc01ad7fd6dc5ec`，与验收镜像和 revision 一致。Emby 按订阅权限和媒体 ID 读取条目，按当前用户的观看记录查询续播与下一集，按剧集定位季和分集，补齐 SpecialFeatures 接口。本机 Infuse 8.5.12 启动请求 11 次及历史目录请求回放 241 次均返回 200，测试视频请求返回 206。后端 331 项通过、11 项跳过，界面 99 项和容器 14 项检查通过。发布后 NAS `/health` 仍为 0.2.17。[Verify](https://github.com/tardlk/CokeTV/actions/runs/49434424422) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/49434424593)

- **历史镜像（2026-12-14，猫影视导航源详情与播放）**  `ghcr.io/tardlk/coketv:latest` 与 `:sha-71a2852` 已发布。版本 0.2.17、`linux/amd64`，构建源码 `71a2852cd2296314ce23c3258b6133c6d57b9ed3`。匿名核对两标签的清单 digest 均为 `sha256:87f7b50ffd7ece3b40994fc80ba4f3ec201e3378c37df9416c19cdb9057e3d1a`，image ID 为 `sha256:5b3e1134bec5d150db78d9d88e46516560fdaf0be7bac7a7ed08b2e10cf358d4`，与验收镜像和 revision 一致。猫影视为导航源下发 `indexs: 1`。直接请求详情的客户端可按片名和年份匹配订阅内的播放源，选集后由对应源取链。升级后刷新订阅并重新打开片单。后端 329 项通过、11 项跳过，界面 99 项和容器 14 项检查通过。发布后 NAS `/health` 仍为 0.2.16。[Verify](https://github.com/tardlk/CokeTV/actions/runs/49243181364) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/49243181397)

- **历史镜像（2026-12-09，修复网页全源搜索排队超时）**  `ghcr.io/tardlk/coketv:latest` 与 `:sha-cf781ee` 已发布。版本 0.2.16、`linux/amd64`，构建源码 `cf781ee6f5309ecaccac6ebb70f61af56cb7654d`。匿名核对两标签的清单 digest 均为 `sha256:0fc66628d2c3ec4bf85f0a864bc806b111a5a2831c9ab7e05b0403f03c0dc3b8`，image ID 为 `sha256:3ea0b8fe2cc02f4106aa0a8fc1627de9cf714868930c4b853fd2ac1a4b593e70`。全源搜索逐源返回结果，整轮最多等待 30 秒，单源从开始执行起仍限 6 秒。离开搜索页取消未执行任务，详情和播放继续优先。按 NAS《两京十五日》日志耗时模拟两个执行进程和 11 个源，首条约 0.37 秒，全部约 15.27 秒通过。源码后端回归 326 项通过、11 项跳过，界面测试 99 项通过，14 项容器检查通过。[Verify](https://github.com/tardlk/CokeTV/actions/runs/48263476127) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/48263476208)

- **历史镜像（2026-12-09，网页首页源单选）**  `ghcr.io/tardlk/coketv:latest` 与 `:sha-377f329` 已发布。版本 0.2.15、`linux/amd64`，构建源码 `377f3291faaf858e80687aaaee513b7c6971c940`。匿名核对两标签的清单 digest 均为 `sha256:bf0358bc853cb987f1b2a94de98ee4994c98711c1ccc126d5ecb6eeeeae2ffc5`，image ID 为 `sha256:cb12d9a24c4357bdca290ef44cfec09262a77904f3da442d73db3dcad61adf63`。管理后台「源管理」可单选已启用的首页源，选择写入宿主配置。停用或删除当前首页源后回退到第一个可用源，指定源的直达链接仍使用链接中的源。源码后端回归 325 项通过、11 项跳过，界面测试 97 项通过，14 项容器检查通过。[Verify](https://github.com/tardlk/CokeTV/actions/runs/48258331126) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/48258331029)

- **历史镜像（2026-12-09，移除网页观看历史和收藏）**  `ghcr.io/tardlk/coketv:latest` 与 `:sha-e43bade` 已发布。版本 0.2.14、`linux/amd64`，构建源码 `e43bade95b339710eb8faddbed0d8cb8756828b3`。匿名核对两标签的清单 digest 均为 `sha256:3d59600e34681fbdba650a5e0cf3709bce00f45b8329c9d3f4a04c936f29c04f`，image ID 为 `sha256:886b0830c5fe47097cd67685bd32af65daafdfc3bd86c39013281515511edfae`，与验收镜像和 revision 一致。移除网页“我的”、收藏及后台入口，网页播放器停用本地观看进度，旧 `/watch/history` 地址返回观影首页，后台通过 `/admin` 访问。14 项容器检查、323 项容器后端回归及 95 项界面测试通过。发布后 NAS `/health` 回报 0.2.13。[Verify](https://github.com/tardlk/CokeTV/actions/runs/48250689499) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/48250689619)

- **历史镜像（2026-12-09，精简网页站点按钮）**  固定标签 `ghcr.io/tardlk/coketv:sha-c549953`。版本 0.2.13、`linux/amd64`，构建源码 `c54995343357b6660e416878199830fbef105b77`。发布时核对的清单 digest 为 `sha256:0a2d747ca4cea9af81e73307af8dbdf46339f40366a5bfffaf7a834f304c6353`，image ID 为 `sha256:9804cfd150f49051ef9e10a93bfdad69c37cc0b412c281c8f60fb9421e35d5dd`，与验收镜像和 revision 一致。移除桌面顶部“影视站”、分类栏右侧站点按钮和右下角悬浮按钮，搜索框的切换入口可用。14 项容器检查、323 项容器后端回归及 93 项界面测试通过。发布后 NAS `/health` 回报 0.2.12。[Verify](https://github.com/tardlk/CokeTV/actions/runs/48214206237) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/48214206225)

- **懂片帝三条线路修复（2026-12-09，脚本 1.0.2）** 《凡人修仙传》第 1 集的高清-官方B返回无扩展名且带 `mime_type=video_mp4` 的头条 CDN 地址。脚本现在按 MP4 返回，并过滤该 CDN 会拒绝的页面请求头。西瓜资源和电影天堂资源在缺 User-Agent 时返回 403，脚本为这两组媒体域名补默认 User-Agent，优先保留源端给出的值。NAS 已原位更新，脚本 SHA256 为 `c8c38c87b33a02ea8db360b5b104dcb53a6f6dd11663ec34829a3ed6a61ca4cf`。网页实机三条均起播，分别为 720p、1080p、1080p，TVBox 订阅接口取链及上游媒体验证通过。第 1 集 37 条线路取流由 29 条恢复至 32 条。4 项脚本回归及宿主测试、检查、构建通过。现有源实例、订阅、设置、ENV、账号和其他脚本校验一致。

- **Auete 入口迁移与搜索恢复（2026-12-09，脚本 1.0.1）** NAS 访问旧入口 `www.au1080.top` 超时，首页空列表，搜索超出 6 秒。脚本切换到官方发布的 `www.au325.com`，以已验证的 `www.aeete.com` 为公用备用入口，保留自定义 `AU_HOST` 和旧条目及选集 ID。分类页按页并行搜索，所有请求共用 4.75 秒预算。无站内已验证会话时仍按公开分类列表匹配近期内容。NAS 已原位更新，脚本 SHA256 为 `bcce0fe668d755253becf5b33f68e8594473705bac7d07a259f722f13721d314`。网页和 TVBox 订阅首页均返回 39 条，搜索“异人之下”各返回 2 条。原域名格式的《风生水起2026》详情及选集可用，网页 HLS 清单 HTTP 200，TVBox 接口取链成功。现有源实例、订阅、设置、ENV、账号和其他脚本校验一致。4 项脚本回归和宿主测试、检查、构建通过。

- **4KVM 首页名次图标（2026-12-09，脚本 1.0.4）** 源站榜单在影片海报前放置数字 SVG，且榜单与其他板块共用影片卡片类。脚本现在跳过名次图标，首页合并已有正常卡片的榜单副本，并保留榜单独有作品。NAS 已原位更新，脚本 SHA256 为 `6af9eda5306b58a591095dac6e327b5e5f14e69244161a9d180095ef09524b1e`。网页和 TVBox 订阅首页实测均为 104 条、零数字图标，原 8 部作品均保留正式海报。搜索、电影分类与详情分集抽查通过。现有源实例、订阅、设置、ENV、网盘账号和其他脚本的部署前后校验一致。私有 ZIP 已更新，宿主继续使用 0.2.12。

- **历史镜像（2026-12-08，TVBox 缺图片名卡）**  固定标签 `ghcr.io/tardlk/coketv:sha-ee37636`。版本 0.2.12、`linux/amd64`，构建源码 `ee3763693f703e48336d2f91e84cb3a229bf1b0c`。发布时核对的清单 digest 为 `sha256:e00888cc85cb2f2b0643bd8b31dd61178a0e82ecb5c17561d2faa9525ea4c3c0`，image ID 为 `sha256:87b8386d14a331f17f6750e5543f033d30c4772e73e091ad9e4c9b65d2a0134e`，与验收镜像和 revision 一致。14 项容器检查和容器内 323 项后端回归通过，包含 TVBox 片名卡 JPEG。发布后 NAS `/health` 回报 0.2.11。[Verify](https://github.com/tardlk/CokeTV/actions/runs/48017247125) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/48017246875)

- **TVBox 缺图片名卡（2026-12-08，随 0.2.12 发布）** 封面票据原图与备用图均失败时，宿主按需生成 320×400 的 JPEG。与网页共用片名拆分和配色，同一剧集各季沿用配色，年份与现有备注随片名排版。JPEG 使用有容量上限的内存缓存。TVBox 订阅接口回归验证图片解码、分季、HEAD 与网页像素占位，源端回退和订阅鉴权沿用原逻辑。Docker 运行镜像安装文泉驿微米黑，已使用同字体渲染样张。

- **3Q 搜索相关性（2026-12-08，脚本 1.1.5）** NAS 宿主实读 0.2.11，现有 3Q 脚本已更新。搜索匹配完整片名、可核对的别名和演员或导演姓名，支持季号简写。上游满页混入宽泛结果时，最多额外检查紧接的一页以判断是否还有匹配。网页和 TVBox 订阅接口搜索“生活大爆炸”均由首屏 50 条收窄为 13 条，含 12 季和幕后特辑，下一页无匹配。“生活大爆炸11”只返回第十一季，短词“生活”仍可翻页。脚本 SHA256 为 `72dec8078329309f553d6ff70ab44fd5552a694a06ac146a21031b6125e39d0b`。其他脚本、源实例、订阅、设置、ENV 和网盘账号前后校验一致。私有脚本及验收记录留在 Git 忽略目录；12 项脚本回归和宿主测试、检查、构建通过。

- **历史镜像（2026-12-08，TVBox 缺图占位）**  固定标签 `ghcr.io/tardlk/coketv:sha-2fc45ff`。版本 0.2.11、`linux/amd64`，构建源码 `2fc45ffb8d26d042bc24fb07f258e464424bbe5f`。发布时核对的清单 digest 为 `sha256:e9ac541478f4921d2e5c31e9241237191f50013bcb9a4958035564a569dfacf2`，image ID 为 `sha256:48605fd2c16e9460053244acf33f6eb369d27dae3e54015cd2810e5bc258e6f0`，与验收镜像和 revision 一致。14 项容器检查和容器内 323 项后端回归通过，包含 TVBox 占位海报回归。发布后 NAS `/health` 回报 0.2.10。[Verify](https://github.com/tardlk/CokeTV/actions/runs/48009149671) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/48009149682)

- **TVBox 缺图占位（2026-12-08，随 0.2.11 发布）** 用 NAS 的真实 TVBox 订阅复现缺图时收到 68 字节的 1×1 PNG。宿主现在为 TVBox 等直接取图的客户端返回 320×400 的 JPEG 占位海报。网页票据继续返回像素占位，由界面绘制片名卡。协议回归覆盖 TVBox 订阅配置、GET 与 HEAD、网页片名卡信号及上游请求合并。

- **历史镜像（2026-12-08，重排占位海报）** 版本 0.2.10、`linux/amd64`，固定标签 `ghcr.io/tardlk/coketv:sha-75447ea`，构建源码 `75447ea9e597ba709581f24ae45a451aa6591ec3`。清单 digest 为 `sha256:46ee0e34467ad7852f6adb004882523e3b5d508eb19fe8c4dd9c9016de0ac88e`，image ID 为 `sha256:2a875f8ddb74dbfa8a15f9a39b634a83766e8e217af1bcc667a3e4cab350f92c`，与验收镜像和 revision 一致。14 项容器检查和容器内 322 项后端回归通过。[Verify](https://github.com/tardlk/CokeTV/actions/runs/48004760144) · [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/48004760173)

- **网页占位海报版式（2026-12-08，0.2.10）**：去掉有片名时的居中图标，将片名、季号与已有备注分别排版。相同剧名的各季使用同一配色，长片名限制三行。仅调整网页缺图状态，继续使用原有海报比例与重试行为。真实海报、占位和重试恢复样本已在本地网页混排核验。

- **历史镜像（2026-12-08，片名卡与封面排队）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-c758bd7` 已发布，版本 0.2.9、`linux/amd64`，构建源码 `c758bd7d9a34d38b97ffa41046ca613ea4d06211`。两标签的匿名清单 digest 均为 `sha256:3ecb732cecab72b368e7a0da959ea3044fa6df9708dde49111782c8e74187401`，image ID 为 `sha256:825bf2b578fb3db23c9f2017cdbb01f36d5b11e94829890de104a6c54ba0564e`，与发行验收镜像和 revision 一致。[Verify](https://github.com/tardlk/CokeTV/actions/runs/47969999182) 和 [Docker amd64](https://github.com/tardlk/CokeTV/actions/runs/47969999301) 成功，14 项容器检查及容器内 322 项后端回归通过，按原流程发布同一验收镜像。发布后 NAS `/health` 仍回报 0.2.8，需使用原配置和数据卷更新容器。本机未拉取或部署 Docker 镜像。

- **网页缺图片名卡（2026-12-08，随 0.2.9 发布）**：首页、分类、搜索、聚合搜索及观看历史和收藏共用 `WatchPoster`。封面加载中显示骨架，缺地址、加载错误或极小占位图显示深色片名卡，保留原有年份和备注。视口内的 CokeTV 封面票据最多重试一次，重试期间保留当前片名卡。临时网页实测同一行真海报和缺图卡高度一致，等待重试后海报在原位替换。`npm test`、`npm run check` 和 `npm run build` 通过。

- **封面并发排查与修复（2026-12-08）**：NAS 0.2.8 搜索“生活大爆炸”，并发 12 取图 50 张时 18 张返回占位。抽 14 张逐张对照，10 张恢复。日志显示 11 个候选任务在 worker 队列等约 2.5 秒后被取消。宿主本地改为任务实际开始后使用 worker 的 2.5 秒执行上限，排队仍计入封面 8 秒总预算。过载、总预算耗尽和候选任务异常返回仅缓存 3 秒的临时占位，明确无可用候选的占位仍按 60 秒处理。固定样本模拟 50 张、12 路并发、18 张需串行候选，旧宿主 36 张成功，修复后 50 张成功。该宿主修改随 0.2.9 发布，NAS 仍运行 0.2.8。独立的 3Q 私有脚本 1.1.4 已部署（`88aee061b5d09c56d458884126360b7dd23d64de434895205a7c7a255a94d32a`），可查询电影与剧集条目，并在带副标题的完整查询无结果时缩短检索词，仍要求匹配完整标题及年份。更新脚本后 NAS 逐张抽查 14 张有 13 张成功，剩下《生活大爆炸幕后揭秘》的站内图源不可用，未找到可信备用元数据。现有源实例、其他脚本、账号状态、ENV、设置和订阅校验一致。源码回归、检查与构建通过。

- **3Q 通用海报回退（2026-12-08，脚本 1.1.3）**：删除逐片海报表。宿主原图失败后，3Q 并行查站内候选和豆瓣元数据。豆瓣先按片名和年份匹配唯一结果，没有可靠匹配时从站内详情读取豆瓣条目 ID，校验条目、年份及片名或已声明别名后再接受海报。无可靠结果继续使用站内候选，宿主按原协议校验图片。NAS 已部署 1.1.3，SHA256 为 `09b5fc206f79a4699dd63a010361e73c2354aed90a281538556f2fa67e48a921`。此前三张首页缺图全部通过通用路径返回 JPEG，《湿热》通过详情携带的豆瓣条目及原名匹配；“老友记”第 1 页 50 张均取到真实图片。TVBox 订阅首页三张图片及 Emby 原有《消逝于黑暗中》主图实测通过，Emby 匿名取图仍返回 401。源实例、其他脚本、ENV、设置、订阅、网盘账号状态前后一致。

- **3Q 搜索缺图修复（2026-12-08，脚本 1.1.2）**：NAS 搜索“老友记”第 1 页共 50 条。旧版有《老友有喜》《贝尔法斯特天堂路》《古宅老友记：2022圣诞特别集》3 张返回占位。《贝尔法斯特天堂路》原图返回 404，部分站内候选超时。另两张所在图床可返回图片，故障时本次取图未拿到有效结果。3Q 在原图失败后并行查询固定的豆瓣公开建议接口，超时上限 900 ms，只采纳片名及年份匹配且结果唯一的海报，站内候选保留。NAS 已部署 1.1.2，SHA256 为 `62d815ab353499ef1a62716436b80f1dd686ef28ec831ca14ef2d1013add6860`。部署后首屏 50 张均取到真实图片，浏览器和 TVBox 订阅接口验证三张均正常。其中《贝尔法斯特天堂路》和《古宅老友记：2022圣诞特别集》取得豆瓣海报，《老友有喜》此次取得原图。源实例、其他脚本、账号状态、ENV、设置与订阅的前后校验一致。

- **3Q 首页缺图修复（2026-12-08，脚本 1.1.1）**：《湿热》和《做鬼都不放过你》的原图及唯一候选依赖 NAS 无法解析的图床，《消逝于黑暗中》的候选也未通过取图。3Q 私有脚本按条目 ID、规范片名和可用年份补充独立海报候选，继续由 0.2.8 宿主在取图时回退和校验。NAS 已通过原脚本入口更新 3Q，SHA256 为 `2712d8de26146258a31bc2a24ff3455c6973ff5f647d48480bc9ec12bae9119a`。浏览器首页三张海报分别解码为 166×236、240×320、960×1440，宿主日志均记录 `fallback`。真实 TVBox 订阅接口三张均返回 JPEG，Emby 原有《消逝于黑暗中》条目主图返回 JPEG，匿名仍为 401。验收前后源实例、其他脚本、ENV、设置、订阅和网盘账号状态一致。私有脚本和验收记录继续留在 Git 忽略目录。

- **NAS 升级与三端封面验收（2026-12-08）**：NAS `/health` 实读 **0.2.8**；3Q 脚本 **1.1.0**，SHA256 为 `a7c3950c2dad292498d07122f4558ab8b99929ac522e666e7a4c7027f7b1036c`，与上次部署包一致。本次未读取 Docker image ID/revision，不将版本接口结果视为镜像 digest 核验。网页和真实订阅 TVBox 配置内的 type4 API 搜索“捕风追影”各返回5条，查询约570ms且无封面解析事件，目录返回随机图片票据、不泄露回退字段；随后 GET 触发 `cover.resolve outcome=fallback`（2649ms），返回37695字节JPEG，重复10ms命中缓存，TVBox HEAD返回200、图片类型且无响应体。NAS网页实机5张搜索海报均加载，《捕风追影》270×401。Emby通过既有订阅登录，正常有限推荐刷新后，抽样取图、HEAD、重复取图与匿名401均已验证，既有抽样条目ID及UserData保持一致；《消逝于黑暗中》原图失败后确实调用候选action、返回3个候选，但均未通过图片检查，最终返回68字节PNG占位（2418ms），**本次未在NAS现有推荐条目中取得Emby成功回退海报样本**。隔离环境14项封面回归通过，覆盖Emby成功回退、重启/Host变化与订阅鉴权；不能代替TVBox/Emby实际客户端界面验收。本次源脚本内容、源实例、全部源ENV、设置、订阅及网盘账号API状态前后摘要一致，未修改NAS配置；验收会话已退出，临时浏览器标签已关闭。私密请求/日志和报告留在忽略的 `.tools/nas-cover-acceptance-20261208/`，不提交。

- **历史镜像（2026-12-07 按需封面）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-e85d300`，版本0.2.8、`linux/amd64`，源码 `e85d300901d7e552aab164cf415fb481535bbc11`。匿名核对两标签manifest均为 `sha256:c3d09de423667be437bb7e62f0252ccf682cee98b1ef8e71216be2348290a97d`，config/image ID均为 `sha256:452164926a64e2ab4ec047109a7bfc940febe0945a6e26f7a10dcf5458b45e09`，匹配验收镜像与revision。[Verify](https://github.com/tardlk/CokeTV/actions/runs/47768054226) 与 [Docker](https://github.com/tardlk/CokeTV/actions/runs/47768054353) 成功，14项容器检查及容器内321项后端回归通过，发布复用同一验收镜像。本机无Docker，未实际pull；发布当时NAS实读0.2.7，2026-12-08已实读0.2.8，见本节最新验收。站点脚本继续作为私有包单独部署，未进入源码/镜像。

- **按需封面回退（2026-12-07，0.2.8）**：源在条目声明 `vod_pic_fallback`，目录只铸造源/脚本/ENV/订阅范围绑定的随机图片票据；实际GET/HEAD原图超时/错误/非栅格内容才以低优先级调用标准action `imageCandidates`取得有限候选。图片检查在宿主执行，最多两个候选并发、赢家取消其它请求，原图1.2秒/单候选1.5秒/含排队8秒总预算，单图2MiB。完整图片最多512项/32MiB内存一小时、备用地址1024项/七天、失败URL2048项/五分钟、占位一分钟；合并在途、最多8执行/64在途，无全站扫描、定时爬虫或图片落盘。Emby私有目录保存原始封面及引用，取图共用服务，重启/Host变化不依赖旧票据；播放、观看记录和目录ID保持不变。图片一律公开出口并逐跳DNS/IP固定、TLS校验，客户端凭据不转发。HTTP助手断连也取消上游请求。新增14项封面回归及1项调度回归，后端333项（322通过、11跳过）与界面90项、check/build通过。原生drpy3结合NAS真实站点数据验证：搜索先返回且零图片探测，原图超时后备用图实际返回JPEG，浏览器加载270×401，重复取图命中缓存；临时本地数据清理。站点脚本作为私有导入包单独适配，发行源码与镜像仍零预置源；NAS需升级宿主镜像后使用新协议。

- **网盘多版本错误隔离（2026-12-04，0.2.7）**：用户要求按影视条目展示，详情内选择115/光鸭及多个版本。脚本作为私有导入包交付；宿主改进为同次详情最多8个分享、最多2个并发展开，提前校验上限，坏分享不再让其他可用版本一起失败。移除失败的空线路时同时整理线路名与选集，保留普通线路、数据形态与源/账号范围；全部不可用时保留明确错误。客户端取消后不再启动剩余分享。新增按请求关联的展开耗时/视频数/失败跳过日志，不记录分享地址或提取码。账号、源、订阅、持久数据与官方引擎不变。本地新增6项多版本回归通过，相关网盘/三端回归19项通过，npm test后端318项（307通过、11跳过）和界面90项、check/build通过。原生drpy3固定站点响应结合NAS真实目录只读验证了坏版本跳过与115/光鸭媒体HTTP206；临时本地服务和数据已清理。镜像已通过CI与容器验收并发布；NAS当前仍是0.2.6，已提示用户更新宿主后完成多版本实机复测。

- **历史镜像（2026-12-04 网盘多版本）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-c735c2c`，版本0.2.7、`linux/amd64`，源码 `c735c2c9b2a7c1eb25aa4edb06839966b90dd543`。匿名核对两标签manifest均为 `sha256:48a0e2e42c0e3a127f5097d5aa6bbc3b7c5801da8aacddd054ded4e5cbe00f60`，config/image ID均为 `sha256:97eee3da11ff08e7fa11153d53606ca9446efc4f2b82483f041ea7de19dff0aa`，与验收镜像及revision一致。[Verify](https://github.com/tardlk/CokeTV/actions/runs/47300105449) 与 [Docker](https://github.com/tardlk/CokeTV/actions/runs/47300105439) 成功：源码后端318项（307通过、11跳过）、界面90项，容器14项检查与容器内306项后端回归通过。发布复用已验收镜像。本机无Docker，未实际pull；NAS容器待用户更新。
- **全源搜索阻塞详情/播放（2026-12-04，0.2.6）**：NAS 日志复现其他源搜索占满 worker 30 秒，所选源详情排队 34.5 秒，TVBox 在 30 秒取消。保留源实例固定 worker、同源 FIFO、官方引擎和网关/WS；改用可取消的优先级队列，取链/解析/源代理、详情优先于其他源的排队搜索。搜索执行上限 6 秒，超时回收所属 worker；其他操作与首页分阶段计时不变。总请求上限 64、搜索最多 48，保留交互名额。HTTP 断连和网页聚合搜索 6 秒截止会删除未启动的任务，取消结果不填充聚合缓存；已开始的任务继续串行至完成或原定超时。共享首页不跟随单个观众取消，源执行完毕后若请求已取消则不再展开网盘。修改不涉及源、订阅、账号、运行设置和官方引擎，站点调研仍留在忽略目录。本地验证：新增9项调度回归通过，固定IPC对照显示旧版顺序为慢搜索→排队搜索→详情→播放，新版为慢搜索→播放→详情→排队搜索；原生drpy3卡死搜索约6秒后恢复详情及取链，真实HTTP断连和共享首页取消回归通过。npm test 后端312项（301通过、11跳过）与界面90项通过，npm run check/build通过。镜像已完成GitHub Actions容器验收与发布，NAS仍需更新。

- **历史镜像（2026-12-04 调度修复）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-2101e20`，版本0.2.6、`linux/amd64`，源码提交 `2101e20a1b56a6669ccff265080b54f67751d787`。匿名读取两标签manifest均为 `sha256:4e6a98502bfdc2abe380648e110da92abc16fc778a899d655a9219ef7d77c720`，config/image ID均为 `sha256:04ca5b0595d15a3aa99f07cc548e83ac8b97d856c13403bbb8aadd83748f7382`，匹配验收报告及revision。[Verify](https://github.com/tardlk/CokeTV/actions/runs/47294090624) 与 [Docker](https://github.com/tardlk/CokeTV/actions/runs/47294090650) 均成功：源码后端312项（301通过、11跳过）、界面90项通过，容器14项检查及容器内300项后端回归全部通过。发布复用同一验收镜像。本机无Docker，未实际pull；没有修改NAS容器、源、订阅或账号，用户需拉取新镜像并重建容器后在FongMi复测。
- **先读顺序**：`AGENTS.md`（用户已确认的产品与安全决定）→ 本文件 → `README.md`、`SECURITY.md`；写站点源时读 `docs/SOURCE_DEVELOPMENT.md`。原 CONFIGURATION/DEVELOPMENT/NETDISK_DEVELOPMENT/THIRD_PARTY 已并入 README 与本文件后删除。
- **当前验证**（2026-11-24，macOS arm64 / Node 22.23.5）：`npm run check`、`npm run build` 通过；`npm test` 为后端 303 项（292 通过，11 项 data 目录站点脚本回归在空壳环境按设计跳过）+ 界面 90 项，共 393 项。本地 Node 位于忽略的 `.tools/`，`start.sh` 可自动发现。
- **Infuse 本地目录调试（2026-11-24，已发布）**：稳定媒体 ID 改为每部作品一次事务分配，避免逐条提交阻塞 HTTP；按媒体库读取目录，权限检查使用本次请求的源/媒体库集合，去掉逐条 SQLite 查询，准备状态不再解析完整目录。自动推荐目录在原有 10000/20000 条与 20MiB 限制内跳过超预算作品，继续保存能容纳的作品，并预留有观看/收藏记录的旧作品；未调高上限，手动同步保持原有失败回滚。新增目录范围/查询数量、ID 批量提交及条数/字节预算和观看记录回归。本机 17000 条相同数据、指定 100 条媒体库/返回 10 条的实际协议请求，旧版 1297–1318ms，修复后 3–4ms；该对照不代表 NAS 实测性能。Infuse 已连接独立本地实例，先以真实固定详情样本验证电影目录，随后借 NAS 已有 HTTP 助手读取真实页面，完成 20 部作品的有限同步（3935 条目录记录、0 个详情错误），并实际打开真实剧集的季与分集列表。临时页面转发只在本地忽略的调试工具内，不进入产品；重名线路修复作为私有源包单独交付，不进入源码/镜像。本机 Node 独立直连仍超时，尚未验证真实媒体播放；NAS 脚本与配置未部署更新。
- **Emby 每影视一个条目（2026-11-24，已发布）**：按源/影视 ID 合并电影及剧集根条目。电影全部线路和片段映射为 MediaSources，剧集按季/集号或无编号名称合并，保留分集并集及实际可选线路。存量缓存也在本库同步时离线整理，不额外抓取旧作品。旧线路条目收藏及最近进度按订阅迁移，保留原记录；旧条目/季/分集 ID 经 aliases 兼容访问，仍受订阅范围限制，既有规范条目 ID 保持稳定。本地 20 部真实作品由 840 个入口合并为 20 个（12 电影、8 剧集），目录记录 3935→106；Infuse 已实见单条目列表和电影“选择版本”菜单。新增电影片段、缺集线路、非编号分集、存量迁移/不补抓及别名越权回归。镜像已发布；NAS 待用户更新。
- **Emby 查询参数兼容（2026-11-24）**：原实现只识别 PascalCase 查询项，`searchTerm`/`parentId` 等 camelCase 参数会被忽略，搜索或目录请求可能错误返回全部媒体库。协议路由现在对已支持的非凭据查询项做大小写归一，冲突值拒绝；凭据别名保留原鉴权与冲突检查。固定回归覆盖搜索/空结果、自动电影与剧集视图、分页、搜索提示、播放版本及订阅身份。NAS 原版接口复现了两种大小写返回不同内容；日志可见 VidHub Android，但未记录原始查询，尚不能确认该客户端此次问题的全部原因。真实站点脚本、目录和观看状态未修改。Emby 搜索仍只检索有限已准备目录，不是网页/TVBox 的实时源搜索。
- **历史镜像（2026-11-24 Emby 目录性能及线路合并）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-6797e49`，manifest digest `sha256:25c4841cab5cf5d0bd96e177c5553c756b91dfb6a2d3a954db99380c44af0641`，image ID `sha256:33c56da1289fa387b8f498910d2c158e4b91dc09338f04e4c558841c486f038c`，源码提交 `6797e492cb722963d81b22b6a275e05284f3ee17`，版本 0.2.5，`linux/amd64`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/45349539527) 与 [容器验收并发布](https://github.com/tardlk/CokeTV/actions/runs/45349539549) 成功，14 项容器检查与容器内 291 项后端回归通过。两标签匿名 manifest/config digest 一致并匹配验收镜像及 revision。本机无 Docker，未实际 pull；NAS 尚未更新。站点脚本修复保持独立导入包交付，发行树与镜像继续零预置源。
- **Emby 查询参数兼容构建（2026-11-24）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-1b2c6d5`，manifest digest `sha256:c11fd05216788b826201ddcd44a7d59fe0fdd1e66a97d4143fc97c9083ea5a97`，image ID `sha256:3bae0681df461317f3d59ec7438cd72764eb4e0d770cc12d5945029c52e00aea`，源码提交 `1b2c6d5b313cf1e85d6d576b087132d517ccc07f`，版本 0.2.5，`linux/amd64`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/45320268890) 与 [容器验收并发布](https://github.com/tardlk/CokeTV/actions/runs/45320268951) 成功，14 项容器检查与容器内 282 项后端回归通过。两个标签匿名 manifest/config digest 相同并匹配验收镜像 revision。本机无 Docker，未实际 pull；NAS 待用户更新并在 VidHub 刷新目录复测，尚未确认实际客户端恢复。
- **FongMi 导航搜索构建（2026-11-23）**：`:sha-fac4058`，manifest digest `sha256:6135a6d88d29a4109e842a18c5e44fd508879dc21c595ff51e57451541f15261`，image ID `sha256:5cccb656b7b504227daa3e9c59a464bf2deacd911bbd638c2892fbb01cd51043`，源码提交 `fac40589311c32b2d2a5d0353fd00d9cbd0f689f`，版本 0.2.5，`linux/amd64`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/45132978595) 与 [容器验收并发布](https://github.com/tardlk/CokeTV/actions/runs/45132978421) 成功，14 项容器检查和容器内 280 项后端回归通过；当时标签匿名清单与验收镜像核对通过。本机无 Docker，未实际 pull。
- **豆瓣图片 UA 修复构建（2026-11-23 豆瓣图片 UA 修复）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-835b601`，manifest digest `sha256:ba2530d2218c548450f3516567656203fb6be8308229667959c2be3dad094d9a`，image ID `sha256:4014b8ec74c634a6eb6fc8b17c61de698e7e460a2457fbac1042e5edd6472bcc`，源码提交 `835b6014f3635e6b5f9f618f489120593f095652`，版本 0.2.5，`linux/amd64`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/45106029342) 与 [容器验收并发布](https://github.com/tardlk/CokeTV/actions/runs/45106029360) 成功，14 项容器检查和容器内 280 项后端回归通过。latest 与 sha 标签匿名 manifest/config digest 一致并匹配验收镜像。本机无 Docker，未实际 pull。NAS 待用户更新镜像，豆瓣脚本无需重新导入。
- **导航脚本轮播构建（2026-11-23 导航脚本轮播/图片）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-32e0384`，manifest digest `sha256:742cc12663df8846110615a42cfca06e7f5ee938e3bade9aea1c28aa57130258`，image ID `sha256:b4ef57196f859d2d71d64b96ce876477d422352871e8b7f721cd23228a5f5577`，源码提交 `32e0384d70665d4f166e00823deac76d11ad0b38`，版本 0.2.5，`linux/amd64`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/45104480537) 与 [容器验收并发布](https://github.com/tardlk/CokeTV/actions/runs/45104480512) 成功，14 项容器检查和容器内 279 项后端回归通过。latest 与 sha 标签匿名 manifest/config digest 一致并匹配验收镜像。本机无 Docker，未实际 pull。豆瓣脚本单独交付供导入，NAS 需用户升级。
- **首页轮播初版（2026-11-23 首页热播轮播）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-250a440`，manifest digest `sha256:72a0b1305dc0a65743a084b6cf88455e52ce19e276141f57d407f7e5a94560c7`，image ID `sha256:eccc9441472f250f5641b4ebef3006a4c77f5b7611069909505ce034f2a7e629`，源码提交 `250a440f32e935b69ae0eead6cde02d565cef87d`，版本号仍为 0.2.5，平台 `linux/amd64`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/45102476208) 与 [容器验收并发布](https://github.com/tardlk/CokeTV/actions/runs/45102476218) 成功，14 项容器检查、容器内 277 项后端回归通过。latest 与 sha 标签匿名 manifest 摘要、config digest 相同且匹配已验收镜像。本机无 Docker，未实际 pull。实机对照和本地浏览器验收见下文轮播架构条目；生产依赖审计 0 项，全量 11 项开发依赖告警保持原范围。NAS 容器需用户更新，未部署此构建。
- **脚本声明搜索/筛选构建（2026-11-20）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-8c678e7`，manifest digest `sha256:e7386c0b405da1526aa0dea5b242f0ce0e61501595cca1ceb37e2f432b13521c`，image ID `sha256:e794607f91de6484c1bf531aad8bfaa5479e728a61a9834c0b4f3711e929f799`，源码提交 `8c678e7490304c61b12dca791506c1ac7adcd862`，版本号仍为 0.2.5，平台 `linux/amd64`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/44669407566) 与 [容器验收并发布](https://github.com/tardlk/CokeTV/actions/runs/44669407547) 成功，14 项容器检查、容器内 273 项后端回归通过。latest 与 sha 标签匿名 manifest 摘要、config digest 相同且匹配已验收镜像。能力由脚本声明自动同步，管理列表改为只读；兼容修复生产依赖补丁，`npm audit --omit=dev` 为 0，全量开发依赖审计见 SECURITY。NAS 容器需用户更新，尚未部署此构建。
- **移除首页刷新按钮构建（2026-11-20）**：`ghcr.io/tardlk/coketv:latest` 与 `:sha-7adc8d4`，manifest digest `sha256:2c14c301794c704a9c576486ae66e6060ecf26695515b347e4d90b781f6cb558`，image ID `sha256:b74223c19d095c3482dafcd4c5dc8038cb49d97186016e41228a73e7de32853a`，源码提交 `7adc8d41a35414cf99bfa7a4e4e26f94f94b5214`，版本号仍为 0.2.5，平台 `linux/amd64`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/44662963061) 与 [容器验收并发布](https://github.com/tardlk/CokeTV/actions/runs/44662963051) 成功，14 项容器检查、容器内 268 项后端回归通过。latest 与 sha 标签匿名 manifest 摘要、config digest 相同且匹配已验收镜像。用户要求去掉首页刷新按钮，已删除按钮/图标/处理逻辑/专属样式及失效的 UI 用例；保留 5 分钟到期后的按需更新，不增加后台定时抓站点。NAS 容器需用户更新。
- **首页缓存初版（2026-11-20）**：`:sha-0c8f927`，manifest digest `sha256:d0dec240c7414b00ef3b112cefd4554836c04c3cb2d4b1dd22a4ea068262b192`，image ID `sha256:de1db7a47c5cc80a10da0c05496e66e3501e068c877c18a6b6716b1422d3f7a1`，源码提交 `0c8f927ef35beb41a14bcb9fcc9a8b5fcdf56c61`，版本号仍为 0.2.5，平台 `linux/amd64`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/44660986599) 与 [候选镜像验收并发布](https://github.com/tardlk/CokeTV/actions/runs/44660986575) 成功；14 项容器检查与容器内 268 项后端回归通过，发布复用同一已验收 image ID。两个标签的匿名 manifest 读取、摘要和 config digest 核对通过；本机无 Docker，未实际 pull。桌面及 390px 手机页面检查通过，临时样本验证主动更新后刷新网页继续复用首页。临时预览已停止并清理数据；NAS 容器待用户更新。
- **默认双栈构建（2026-11-20）**：`:sha-436df3f`，manifest digest `sha256:7e36e35c257b8b0297db72ce7a4456d002ab19495126e4b6988e2316c9c4a5b8`，image ID `sha256:30e8386a4be23593f5c8a5c92ab26089c7b953fc70848e24b9acab02c6331410`，源码提交 `436df3fcd8eb4f263377d8285ab5e8fc029cea49`，版本号仍为 0.2.5，平台 `linux/amd64`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/44651632129) 与 [候选镜像验收并发布](https://github.com/tardlk/CokeTV/actions/runs/44651632121) 成功；容器内 262 项后端回归、host 网络双栈/自定义端口/实际健康检查、禁用 IPv6 的 IPv4 启动兼容均通过，发布复用同一已验收 image ID。两个标签的匿名 manifest 读取、摘要与 config digest 核对通过；本机无 Docker，未实际 pull。用户已更新双栈镜像并反馈目前使用 IPv6；首页缓存构建待用户再次更新。
- **活动日志构建（2026-11-19）**：`:sha-ac02861` 保持 manifest digest `sha256:935e2dd005e2dd88174ed93f74d8e0d7d2597709ee88dfcd10b86110cc55b3df`，image ID `sha256:4ff9bbc5b2413b807ad08cb08df54b7720fcd0b627548a56aaba0a1357ea6d4a`，源码提交 `ac028617febbef54eda2a0240932203d9c64ab6c`。[Verify](https://github.com/tardlk/CokeTV/actions/runs/44485967465) 与 [候选镜像验收并发布](https://github.com/tardlk/CokeTV/actions/runs/44485967469) 成功，容器内 259 项后端回归通过。NAS 已由用户升级到此构建并确认新日志实际出现；其默认仍仅监听 IPv4。
- **固定版本镜像（2026-11-18 重建发布）**：`ghcr.io/tardlk/coketv:0.2.5`、`:0.2`、`:sha-d9f0ce8` 保持旧版 manifest digest `sha256:929bfc017c7ed0e716d5fc3246b1152813ab635dc059f03a21857a3efae8bd09`（image ID `sha256:7a858ab85381d1dcee8572adedf7516eb0277490b629faffc863354123775148`），源码提交 `d9f0ce8`，平台 `linux/amd64`。[GitHub Packages](https://github.com/tardlk/CokeTV/pkgs/container/coketv) 已显示 Public，当时发布的四个标签（含当时 latest）匿名清单/配置读取与摘要核对通过。[重建发布记录](https://github.com/tardlk/CokeTV/actions/runs/44215391262) 的源码检查、构建、测试、12 项容器检查及容器内 254 项后端回归均通过，然后发布同一已验收镜像。GitHub Release：https://github.com/tardlk/CokeTV/releases/tag/v0.2.5 。
- **删除与恢复背景**：用户确认此前删除了镜像，仓库也删除后恢复，恢复时 Actions 被禁用；2026-11-18 经用户授权重新启用并恢复发布。旧 0.2.5 digest `sha256:dd7474ac9353793f93ed45455b8873d22ecd401f21ea888fb62415441949bbf3` 只作历史记录，不再作为当前镜像身份。0.2.4 及更早镜像本轮未恢复；旧 Actions 记录也未恢复。另有 [main 重建记录](https://github.com/tardlk/CokeTV/actions/runs/44214809779)，发布 `:sha-da4a34f`，digest 为 `sha256:209b722d7c7c61815b3132d2194eeb9ecb237b9991e0e9d153aefc3e7b84d7c4`；随后 v0.2.5 发布将 `latest` 更新为上条固定版本镜像。
- **发布门禁**：推送 `main`/`v*` 触发 `.github/workflows/docker.yml`；候选镜像先在原生 amd64 跑容器矩阵，再用同一镜像（不重建）发布 GHCR。本机没有 Docker，容器结论只能来自 Actions。
- **本机私有**：`HANDOFF.md`、`.tools/`、`data/` 不入库；不要拿正式用户 data 做删除、迁移或恢复实验。
- **Compose 简化（2026-11-18，用户确认）**：删除 `stop_grace_period`、`security_opt`、`cap_drop`、`cap_add` 及对应注释，采用 Docker 默认停止等待时间和容器权限。PUID/PGID 默认仍为 1000:1000；镜像入口继续初始化 data 权限，再切换普通用户、清除全部能力并设置 no-new-privileges。本次仅修改部署配置和说明，继续使用上面已验收发布的镜像。
- **客户端、播放与爬虫日志（2026-11-19）**：`src/activity.js` 关联匹配路由、客户端 IP/UA/Emby 设备、源与订阅名称、影片/分集及请求编号；记录 HTTP 状态/耗时、取链传输方式、worker 开始/推荐阶段/完成/错误/排队/条数及源输出。媒体和源代理首条立即记录，后续按 30 秒汇总且内存有界，错误即时记录；流错误与客户端取消分别记录。后台按客户端/播放/爬虫/系统筛选、搜索并每 5 秒刷新，可暂停，离开页面清理轮询。仅记录白名单元数据，匹配路由不含凭据值；参数、ENV、原始 URL、请求体与播放 ID 不进入新增元数据。客户端名称为自报标识，直连后流量及实际解码无法观测，不是在线设备统计。2026-11-20 用户自行升级 Docker 后，NAS 已实际出现新增日志；切换 host 网络后记录到公网 IPv4 来源，之前为 Docker 网桥地址。只读核对未修改 NAS 配置。
- **默认双栈监听（2026-11-20）**：用户反馈 host 网络下 IPv6 不通，原因是旧镜像和启动代码默认 `HOST=0.0.0.0`。`src/listen.js` 与镜像改为 `::`、`ipv6Only:false`；仅 IPv6 不可用的三类绑定错误回退 IPv4 并记日志，端口占用仍报错，显式 IPv4 监听保留。启动日志显示实际绑定地址；Docker 健康检查跟随 PORT。IPv4 映射地址在活动日志中显示为普通 IPv4。新增真实双栈 socket/IPv6 订阅与原生及网页 HLS/流量日志、禁用 IPv6 的回退与端口占用回归。容器矩阵增加真实 host 网络双栈、非默认端口与原版健康检查，以及禁用 IPv6 场景；后端回归容器显式启用自身 IPv6 loopback。已有容器若显式保存旧 `HOST=0.0.0.0`，需用户移除或改 `::` 并重建；host 模式本身不会改变应用监听。用户已自行更新此修复，并确认目前均走 IPv6。

## 当前架构

- **FongMi 原生导航搜索（2026-11-23，用户确认）**：buildSubscription 为 navigation 实例输出站点级 indexs:1，普通源不增加该字段；豆瓣仍 searchable:0。已核对 FongMi/fongmi 分支 Site.isIndex、leanback HomeActivity.onItemClick 和 CollectActivity：点击首页推荐以 vod_name 进入客户端搜索，候选站点来自订阅中 searchable:1 的源。与网页 /watch/search 独立，无服务端新增聚合/取链逻辑。现有导航回归扩充 TVBox 与 /s 订阅标记、推荐片名到其他源搜索的真实接口链及未订阅源 403。NAS 已导入豆瓣且将其加入默认订阅；旧输出缺 indexs，日志显示客户端误入豆瓣详情/取链。新镜像需用户升级并刷新 FongMi 订阅；实体客户端点击仍需用户实测，不泛称所有 TVBox 或分类页均支持。

- **豆瓣部分海报 403 修复（2026-11-23）**：用户反馈《两京十五日》海报缺失；NAS 日志及对应图片请求确认该图源返回 403，而其他分片图片可用。原 source-images.js 只绑定 Referer，原生 streamMedia 请求不带 UA；同一张图片通过原生 HTTPS 验证，无 UA 为 403，加入 Mozilla/5.0 为 206。修复在图片票据中绑定固定 UA，保留公开出口/目标/源/Range 约束，不转发客户端 Cookie/Authorization。新增真实 HTTP 端到端回归，以同时要求来源头和 UA 的模拟图源验证首页转换、票据、媒体转发、Range、二进制及篡改拒绝。脚本无需重新导入，NAS 需用户更新镜像后刷新页面。

- **导航脚本轮播与图片来源头（2026-11-23）**：用户要求转换 OmniBox 豆瓣推荐脚本；单文件与 ZIP 位于忽略的 releases，不进入源码或镜像。meta.navigation=true、searchable=0、filterable=1，保留六分类/全部筛选、腾讯轮播和豆瓣推荐，不带原脚本的 Cookie/标识；真实临时运行得到 6 分类/5 轮播/20 推荐，全部分类和翻页/筛选通过。框架选中导航源时读取该源 home.banner（与源 ID 关联），禁用内置轮播请求；空 banner 不混入内置推荐，普通源保持已有机制；修复空成功内置轮播重复请求。source-images.js 为带 @Referer= 声明的 vod_pic 铸造随机目标/源绑定图片票据，公开出口，不改变源首页缓存原值，不暴露订阅或管理凭据；处理位于共享内容查询层。图片上游无 Referer 返回 418，有 Referer 实际返回 206。新增来源/空轮播/切源/图片票据范围测试。NAS 未新增豆瓣源，需用户更新镜像后导入并在影视站选择；导航源不加入视频订阅。

- **OmniBox 同款首页轮播（2026-11-23，用户确认）**：`web/WatchCarousel.vue` 独立实现同款全宽、三层遮罩、响应式字号/高度/容器/箭头/圆点，Embla Vue 8.6.0（仅开发依赖，前端打包）与参照相同的滚动交互；五秒切图、可拖动/键盘/圆点，页面隐藏或减少动态效果时暂停自动切换，卸载清理定时器。`/watch/banner` 固定请求腾讯公开推荐接口，不接受调用方 URL/头/请求体，无 Cookie 或账号标识，无重定向和任意代理；最多五张，五分钟按需缓存与并发复用，失败一分钟退避并保留一天内旧成功结果，首轮失败隐藏横幅。图片只接受 HTTPS tv.puui.qpic.cn 且无端口/凭据，由浏览器直接读取，沿用 no-referrer。点击走现有 `/watch/search` 聚合搜索（最多 12 个可搜索源），不改变源/订阅/播放和源首页缓存。首次进首页单独加载轮播，分类/搜索/播放/我的不显示，返回首页复用。实测 1105×865 横幅 y=60/h=346、标题 x=56.5/y=153/48px、箭头 32px、圆点位置与参照一致；390×844 横幅高 200px、标题 20px、无横向溢出，五张实际图片均加载，点击搜索和拖动已验收。截图在忽略的 `.tools/carousel/`，临时预览已停止并清理数据。NAS 容器需用户升级，未修改 OmniBox 或用户源数据。

- **脚本声明搜索/筛选（2026-11-20，用户确认）**：移除管理列表的手动能力开关，改为只读展示。`source-capabilities.js` 使用生产依赖 Acorn 8.19 静态读取 default 导出的 rule/meta 声明（rule 优先），支持数字/布尔/常量引用/对象展开，忽略注释、示例字符串和无关对象，不执行脚本。未声明或无法静态判断时兼容搜索开、筛选关，建议明确填写常量。Store 导入/保存同步同脚本所有实例；旧引擎转换同步新声明，升级启动同步既有实例并跳过缺失/不可读脚本；不改变名称、启用、参数、ENV、订阅和原脚本内容。PUT 实例接口忽略旧客户端 searchable/filterable 字段，禁止恢复独立覆盖。新增声明解析、静态不执行、保存/重启保留用户数据、API 与网页/TVBox 同步回归。此前 NAS ivdy 脚本声明两项均为 1，但实例搜索/筛选均为 false；用户反馈后仅通过现有管理 API 打开搜索，实测返回 20 条；新自动同步机制仍需更新镜像后生效。

- **首页复用与缓存（2026-11-20）**：用户在查看 OmniBox 后授权沿用首页数据复用流程。`src/home-cache.js` 在源执行服务层缓存 home/homeVod 的合并结果 5 分钟，100 条/32 MiB/单条 2 MiB，合并同键在途请求；只缓存成功首页，结果逐请求反序列化，失败不覆盖旧成功缓存，失效后在途结果不重新填充。键使用源/脚本/ENV内容指纹、参数、origin/代理凭据、协议/UA、filter 的摘要，原始密钥不入日志。管理变更和 worker 重置清空缓存，公开 homeRevision 为随机启动标识+计数，不能含配置或凭据。网页内首页按服务端剩余 TTL 复用；分类、翻页、返回首页不重复请求首页，用户随后要求去掉网页“更新首页”按钮，当前界面已移除该按钮及处理逻辑，缓存到期后下次加载自动获取，不增加后台定时轮询。首页失败保留原有“重试”，`homeRefresh` API 和十秒合并窗口保留兼容。缓存命中/合并写 spider.cache，不伪造执行日志。播放取链继续按需，源检查接口直接执行以便诊断；原有聚合搜索缓存独立。NAS 尚未部署此功能；用户已确认此前双栈镜像更新后正常使用 IPv6。

- `engine/libs/drpy3/`：上游 e5b89fd779de2a7552feec74d5bd020962ccd2f2 四文件原包，MIT；engine/UPSTREAM.json 登记哈希。内置 load2x 保持原样，CokeTV 不提供独立 DR2 入口。
- `src/drpy3.js`、`drpy3-loader.mjs`：HostEnv、标准库投影、ESM/CJS 和字节资产、持久 KV、多个详情 ID 聚合、多清晰度默认地址。源调用自己的服务地址时改走内部回环，重定向移除内部凭据。
- `src/worker.js` / `runner.js`：按需 drpy3 worker 池（`SOURCE_WORKERS`，默认 2）、每源串行、超时回收与脱敏日志；worker 0 保留网关/WS，无 Python 守护或旧插件启动。FTP/WebDAV 和源自定义 WS 仍按需提供宿主能力。
- `src/host/`：独立 HTML 解析、JSONPath、ENV 及网关辅助；来源与本地哈希在 UPSTREAM。宿主修改进入 src，不修改官方引擎原包。
- `src/store.js`：数据版本 v2、事务/历史、v1 预备份与旧源标记、显式代码迁移；源保存时解析 `meta.navigation` 并更新实例标记。数据只在 data，发行始终零预置源。
- `src/logging.js`、`src/backups.js`：stdio + 轮转文件日志（脱敏）、data 快照（定时/手动、保留份数、下载）；快照 zip 由 `worker_threads` 生成，避免阻塞主事件循环。
- 网页、TVBox、猫影视、Emby 和 115/光鸭继续通过统一内容服务。CatVod 执行器已删除，猫影视连接程序保留；TVBox 配置链接导入和采集 JSON/XML 脚本生成器已移除。导航源由 `meta.navigation: true` 标记，网页点击条目走 `/watch/search` 聚合搜索（最多 12 个可搜索源、单源 6 秒超时、30 秒缓存）；TVBox 输出 indexs:1 交给 FongMi 原生导航搜索，Emby 仍不承担跨源交互。

## 网盘开发契约

CokeTV 只有 drpy3 源引擎；网盘账号、分享展开与取播放地址由独立宿主服务管理。源负责搜索和返回用户有权访问的分享链接，宿主负责按账号读取目录和获取临时媒体地址。

drpy3 详情返回标准分享即可：

```js
export default {
    meta: {title: '我的资源源', lang: 'dr3'},
    rule: {},
    async detail(ctx, id) {
        return {list: [{
            vod_id: id,
            vod_name: '资源名称',
            vod_play_from: '网盘',
            vod_play_url: '分享$' + id,
        }]};
    },
};
```

支持 115 与光鸭的标准分享链接，以及既有 `push://` 编码分享形式。不要将账号 Cookie 或 Token 塞入播放地址、vod_id、图片 URL 或日志。详情返回分享后，宿主展开为作用域内的分集引用；`coketv-netdisk:` 等内部引用由宿主处理，不重新交给源拼接。

账号通过管理后台配置，存放在 `data/netdisk`，文件 0600。网页、TVBox、猫影视和 Emby 复用宿主账号，源无需实现平台登录或将凭据下发客户端；账号更新/移除后旧引用失效。115 默认使用与客户端匹配的 User-Agent 取临时地址，Cookie 不下发；光鸭保留平台账号权限与流量限制。网页视频元素不能随意设置 User-Agent，跨浏览器/IP/客户端应分别验证。

默认由客户端直连临时地址。`delivery: 'proxy'` 是显式中转模式，仍需符合票据和出口权限；失败不自动回退代理。光鸭按需转存默认关闭，开启后只在 CokeTV 专用目录添加所选视频副本并复用，不移动、删除或覆盖原内容。

调试与验收使用独立临时数据目录，不拿正式账号文件做删除实验；固定样本覆盖分页、目录、临时地址、平台错误、账号撤销、引用作用域和播放权限。可用 `node scripts/netdisk-verify.mjs` 启动本机临时验证入口，按脚本要求设置独立 `NETDISK_TEST_DIR`、`NETDISK_TEST_PASSWORD` 和可选端口；不要公开该调试服务或在日志里记录账号凭据。

## 旧数据处理

v1 首次启动先备份原数据至 backups/before-drpy3-*（排除备份本身与依赖链接），再刷新运行库。旧源停止执行、标记待迁移，原脚本/历史/ENV/参数和订阅引用保留。公开/订阅目录过滤旧源，API 不能重新启用旧引擎。

后台读取旧代码后人工改写，保存为 drpy3；保持共享该脚本的原实例 ID、ENV、参数与订阅引用，并恢复原启用状态。文件名冲突自动采用独立名称，不覆盖已有源；迁移失败回滚文件和状态。回退应停止服务并成对恢复旧代码及升级前 data 备份，不让两个版本同时写同一目录。

升级与协议回归在临时目录完成。历史本机预览曾初始化 data 并导入站点脚本，但这些运行数据不随仓库分发；实际源、账号与配置以部署机的磁盘数据为准，不能自动覆盖或清空。站点脚本与本机调试资料不进入发行树。2026-11-20 NAS 已由用户升级活动日志和双栈监听构建（版本号仍为 0.2.5），自行改为 host 网络并确认使用 IPv6；首页缓存构建尚待更新。

## 已完成实现

移除 drpyS、独立 DR2 客户端库、CatVod、HIPY、PHP 执行器、桥接及旧源专用库；移除旧基线对照脚本与专项测试，保留并迁移公共协议/安全回归。后台新建/导入固定 drpy3，设置中不再出现 Python/PHP/浏览器路径或旧引擎插件。本地 JS/ZIP 导入支持模块和 WASM；旧格式明确拒绝。TVBox 链接导入页面、预览/提交 API、远程依赖下载、CMS 生成器及 coketv/cms 别名已删除，直接 JSON5 生产依赖已移除。新建与上传不再自动识别或选择引擎；观影和订阅选择器删除引擎筛选，管理列表只在有旧源时提供迁移状态筛选，不再重复显示引擎类型列。删除旧 map.txt 自动导入，保留版本升级备份与待迁移代码读取。本地解析器固定使用 drpy3，并覆盖网页播放和 /parse 入口。

2026-10-25：删除整个“连接与运行”设置模块及 `/admin/dependencies`，移除可配置对外地址和执行超时。订阅窗口直接使用 window.location.origin，TVBox/猫影视/Emby 一致；后端使用 Fastify 请求 protocol/host 生成接口与代理地址，默认忽略转发头，显式 TRUST_PROXY=1 时按可信代理转发头还原地址。同源保护使用同一来源规则，旧 publicUrl 不再额外放行其他 Origin。旧数据中的 publicUrl/timeout 不再影响运行，保存设置时不再写入；未手动修改现有用户配置。普通源操作默认 30 秒，action 60 秒；保留超时回收保护。

同日删除“代理与参数安全”整个界面与前端表单状态，当时设置页仅保留全局默认 ENV 及订阅扩展。后台策略与高级配置兼容保留；保存其他设置时，不重置被隐藏的 jsonPublic/allowPrivateTargets/targetAllowlist。用户 data 保持不变。

随后按用户要求删除整个设置页面和侧栏入口，以及其前端状态、保存逻辑与专属样式。后台运行配置/高级管理接口保留兼容，已有全局 ENV、解析器、直播及安全策略不清空；本源参数和 ENV 仍在源编辑页管理。

本轮按用户要求改为脚本级真删除：DELETE /admin/scripts/:id 和 /admin/scripts/batch 调用 Store.deleteScripts，实际删除脚本/历史/全部关联源 ENV 与持久 KV 并移除订阅引用，事务失败回滚。共享脚本的全部源一并删除，确认框明确提示数量；遗留孤立脚本进入管理列表可删除。移除实例新建与目录扫描入口/API，以及旧实例删除 API 和软删除选项，不再内部扫描；导入/新建脚本自动注册对应源。现有运行脚本仍留给用户确认删除，未自动清理 s.js 或爱看机器人。

网页观影对没有分类和首页影片、但可以搜索的源显示“请搜索影片”与直接聚焦搜索框的按钮，不再一律显示“暂无影片”。首页/搜索响应可选的 notice 仅按纯文本显示（最多 500 字符），用于说明站点浏览限制；切换查询时清除旧提示，不修改官方引擎。站点脚本和登录资料仍仅保存在忽略的本机运行目录。

2026-10-26（0.2.4，并发与备份线程化）：源执行从全局单队列改为 worker 池（`SOURCE_WORKERS`，1–4，默认 2）；每个源固定一个 worker 且串行，不同源可并行，任一 worker 超时/崩溃只回收该 worker，worker 0 保留网关/WS，含 `fServer`/`ws` 的源固定到 worker 0。备份 zip 改由 `worker_threads` 生成，主进程只做目录遍历、容量校验与原子重命名；Emby `VACUUM INTO` 副本以文件路径交给压缩线程并在结束后清理。新增 runner-pool 并发/同源串行回归。

2026-10-26（0.2.3，冗余清理）：移除 `src/host/utils/` 中无调用方的 457 行死代码（proxy-util 的 verifyAuth/decodeParam/makeRemoteRequest 链/isInternalIp 等、proxy-common 的 rewriteM3u8、两个 client 工厂、pathHelper 的 resolvePath/isSafePath），同步更新 `engine/UPSTREAM.json` 的宿主文件哈希；运行时版本改为从 `package.json` 读取（`src/version.js`），前端由 Vite/Vitest `define` 注入 `__APP_VERSION__`，消除服务端/前端/侧栏的版本号重复。复核网关日志：worker 已在入口把 `console.log/warn/error` 重定向为 IPC 日志，实际进入统一 sink，无需再改 host log.js。

2026-10-26（0.2.2，安全修复）：图片上传收紧为管理员/源内部，仅接受 PNG/JPEG/GIF/WebP 并按魔数校验，SVG 与订阅 Token 上传被拒绝，/image 响应加 CSP；WebDAV/FTP 网关的 /config 测试接口只允许管理员/源内部，其他请求剥离 body 中的 config，堵住订阅 Token 驱动的内网 SSRF；数据快照补 `netdisk/` 与 Emby `VACUUM INTO` 一致副本；日志脱敏覆盖 JSON 形态的 token/password/cookie/authorization，并在内存日志入口统一脱敏；`/api`、`/parse`、`/image`、`/json`、`/webdav`、`/ftp` 纳入公开限流；实现文档中的 `LOG_STDOUT=0`。生产依赖执行 `npm audit fix --omit=dev`（undici 7.30.1、fastify 5.12.7、fast-uri 4.2.3），`npm audit --omit=dev` 为 0；开发依赖仍有 vitest/tinypool 等 6 项，见 SECURITY。新增 hardening 回归，补充快照/Emby 备份/脱敏/限速测试。

2026-10-26（0.2.5，导航源与聚合搜索）：新增导航源标记（`meta.navigation: true`，保存时解析、管理列表显示“导航”）；网页观影支持点击导航源条目后对全部启用且可搜索的非导航源执行 `/watch/search` 聚合搜索，结果按源分组并可切换到结果所属源播放；单次最多 12 个源、单源 6 秒超时、每组最多 50 条、30 秒缓存，失败/超时返回部分结果。TVBox/Emby 不提供跨源交互。新增后端导航聚合与网页导航源回归。

2026-10-26（文档收敛）：README 吸收配置与使用、开发与验证、第三方与许可；网盘开发契约并入本文件；删除 CONFIGURATION/DEVELOPMENT/NETDISK_DEVELOPMENT/THIRD_PARTY 四个独立文档，当前保留 README、SECURITY、AGENTS、AI_HANDOFF 与源开发指南 SOURCE_DEVELOPMENT。

2026-10-26（0.2.1）：运行日志改为 stdio 单行 JSON + `data/logs/coketv.log`（0600，5 MiB × 3 个历史文件），写入前隐藏 URL token、Authorization/Cookie 与 password 类赋值；后台新增“运行维护”页，可看最近 400 条、按级别过滤、下载日志。新增进程内数据快照：启动 60 秒后检查，默认每 24 小时创建、保留 7 份，zip 0600，包含状态/凭据/脚本与历史/ENV/KV/参数文件/解析脚本，不含运行库；后台可立即创建与下载；删除脚本、批量迁移、导入配置前自动补快照（10 分钟节流，失败不阻断）。恢复步骤写入 README「数据快照与恢复」。静态资源启用 gzip/br（阈值 1 KiB）与一年 immutable 缓存，HTML 统一 no-cache。版本升至 0.2.1；新增 logging/backups/maintenance-api/static-delivery 测试与运行维护 UI 测试。

生产依赖只保留宿主所需包，前端构建工具和测试库归开发依赖；新增 `@fastify/compress` 为生产依赖。Docker 不安装 Python/PHP、浏览器或 ffmpeg，保留证书和权限初始化工具。GitHub Verify 与原生 amd64 候选矩阵已同步；发布仍须核对同一 artifact/image ID/revision，不能重建后直接发布。

## 验证与发行边界

2026-11-18 本机为 macOS arm64 / Node 22.23.5。最新 0.2.5 的 `npm test` 为后端 266 项（255 通过、11 项 data 站点脚本在空壳下跳过）+ 界面 78 项，合计 344 项；0.2.4 历史为 265 项（254 通过）+ 77 项 = 342 项；`npm run check` 与 `npm run build` 均通过。新增回归覆盖图片上传权限/SVG/魔数、WebDAV/FTP 配置越权阻断、日志 JSON 脱敏与 stdout 开关、快照含网盘凭据与 Emby 一致副本、`/api` 限流、worker 池并发/同源串行、导航源聚合分组/换源，以及原有日志/快照/维护接口/静态资源用例。

2026-10-26 的 `70bcf98` 已在 GitHub Actions 原生 Linux amd64 上通过 Verify 与 Docker 候选矩阵（12 项容器检查、容器内 237 项回归 fail 0 / skipped 0），并用同一镜像发布 `ghcr.io/tardlk/coketv:latest` 与 `:sha-70bcf98`（manifest digest 见 §0）。0.2.1 的 `cce9666`、0.2.2 的 `40b1303`、0.2.3 的 `a4f972b` 均在 Verify 与 Docker amd64 上全绿。0.2.4 的 `cc3cb77` 与 `v0.2.4` 的 Verify/Docker amd64 均成功；0.2.5 的 `d9f0ce8` 与 `v0.2.5` 也已全绿。本机仍无 Docker 及原生 amd64 环境，真实站点、真实 WASM 解密、异地客户端和 NAS 实机不在本轮验证范围。

上游百忙无果1、央视频-1 仅在临时目录经 CokeTV HTTP 接口运行上游固定响应；六环节、多清晰度、m3u8 与 WASM 桩 TS 代理通过，示例未进入发行树。完整真实 GET/HEAD/Range/HLS/二进制代理、CLI 和重启持久化脚本也在本机服务验证；另以仅安装生产依赖的独立临时副本复验。以上不等于原生 Linux amd64 Docker 验收、真实站点/真实 WASM 解密或异地客户端验收。

历史版本的 NAS 部署、镜像 digest 和过程记录留在 Git 历史。当前正式说明为 `README.md`、`SECURITY.md`、`docs/SOURCE_DEVELOPMENT.md`、`docs/AI_HANDOFF.md` 与代理约定 `AGENTS.md`；私密 HANDOFF 和 .tools 不提交。
