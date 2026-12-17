# BlazeHub

面向 [DeepSeek Harness（DSH）](https://platform.deepseek.com) 的**自建插件市场**：把多个数据源的插件同步到自己的 MySQL，详情、下载、安装全部走自己的站点，插件制品本地镜像，并附带一个 DSH 客户端插件（市场面板）。

- **没有管理后台**：数据源、站点信息、精选 / 下架 / 字段覆盖、同步策略全部写在 `config.json` 里，改完自动热加载，无需重启。
- **技术栈**：Go 1.24 + MySQL 8（仅依赖 `go-sql-driver/mysql`）+ 无构建的原生 HTML/CSS/JS。
- **按 DSH 版本自动过滤不兼容插件**：服务端采集 `engines.dsh` / `@deepseek-ai/dsh*` peerDependencies 并按 npm semver 判定；网站、客户端面板和 AI 推荐都会排除不兼容当前 DSH 版本的插件。

## 目录

- [功能一览](#功能一览)
- [快速开始](#快速开始)
- [配置（config.json）](#配置configjson)
- [数据源与合并规则](#数据源与合并规则)
- [按 DSH 版本过滤不兼容插件](#按-dsh-版本过滤不兼容插件)
- [网站使用说明](#网站使用说明)
- [提交插件](#提交插件)
- [安装链路](#安装链路)
- [DSH 客户端插件](#dsh-客户端插件)
- [API](#api)
- [项目结构](#项目结构)
- [开发与测试](#开发与测试)
- [已知限制](#已知限制)
- [License](#license)

## 功能一览

**站点**

| 能力 | 说明 |
|---|---|
| 多源同步 | 定时把 `config.json` 里的数据源拉入 MySQL，按 `priority` 合并去重 |
| 配置化管理 | 数据源 / 站点 / 精选 / 下架 / 字段覆盖 / 同步间隔全在 `config.json` |
| 搜索与动态标签 | 关键词搜索（名称、作者、标题、中英文描述、npm 包名）；分类与数据源标签及计数随搜索和筛选实时联动（`/api/facets`） |
| 数据源切换 | 顶部「数据源」栏列出各源及插件数，点击只看该源；可与搜索、分类、排序叠加 |
| 详情页走本站 | 独立 `/detail.html`，展示图标与截图（点击放大预览），图片经本站 `/api/media` 缓存，浏览器不接触源站 |
| 安装走本站 | 制品（npm tarball / GitHub 归档）镜像到本地，`/api/install/:key` 生成脚本，从本站下载 |
| 提交插件 | 首页 / 详情页填 GitHub 地址即可提交收录 |
| 亮 / 暗双主题 | 默认深色，可切换；背景为原创铅笔素描四人小队线稿（暗色主题自动反色） |

**DSH 客户端插件（`blazehub-client`）**

| 能力 | 说明 |
|---|---|
| 市场面板 | 侧栏「BlazeHub 市场」：浏览、搜索、来源 / 分类筛选、分页、详情弹窗 |
| 账号绑定与收藏 | 复用 DSH 登录态绑定 DeepSeek 账号，收藏跨机器同步 |
| 一键安装 | 优先下载本站镜像制品交给 DSH `pluginManager.installBundle`，未镜像时回退源站 spec；失败时展示版本要求 / 本地版本 / 平台等详细原因 |
| 版本兼容过滤 | 默认开启「仅显示兼容当前 DSH 版本的插件」，可关闭查看全部；不兼容项标红并在详情弹窗中禁用安装 |
| AI 智能推荐 | 选一个本机已配置的模型，把全量插件构成本地 Wiki 知识库，按自然语言需求推荐 Top 10，并自动排除不兼容插件 |
| 自更新 | 对比站点 `/plugin/version.json`，面板顶部一键更新市场插件自身 |

## 快速开始

### Docker Compose（推荐）

```bash
cp .env.example .env                               # 填入 MySQL root/应用密码与对外地址
./scripts/pack-plugin.sh "$BLAZEHUB_BASE_URL"      # 可选：生成可分发的客户端插件包到 web/plugin/
docker compose up -d --build
```

> 镜像内只带脱敏的 `config.example.json`；容器部署由 `BLAZEHUB_*` 环境变量覆盖 `listen` / `port` / `base_url` / `data_dir` / `mysql.*`（优先级高于 `config.json`），密钥不必写进文件或镜像。
> 如需让用户从 DSH 界面安装客户端插件，请在构建镜像前先执行 `./scripts/pack-plugin.sh "$BLAZEHUB_BASE_URL"`，把带公网 `serverUrl` 的 `.tgz` 生成到 `web/plugin/`。

### 本机

```bash
# 1. MySQL 8（密码换成你自己的）
docker run -d --name blazehub-mysql \
  -e MYSQL_ROOT_PASSWORD=<你的root密码> -e MYSQL_DATABASE=blazehub \
  -e MYSQL_USER=blazehub -e MYSQL_PASSWORD=<你的应用密码> -p 3306:3306 mysql:8.0

# 2. 复制配置模板并编辑（config.json 已加入 .gitignore）
cp config.example.json config.json

# 3. 构建运行
go build -o blazehub-server ./cmd/server
./blazehub-server -config ./config.json
```

访问 <http://127.0.0.1:8899/>。

## 配置（config.json）

> 仓库只提交脱敏模板 `config.example.json`；真实 `config.json` 与 `.env` 已加入 `.gitignore`。

```jsonc
{
  "listen": "127.0.0.1", "port": 8899,
  "base_url": "http://127.0.0.1:8899",   // 对外地址，用于生成安装脚本
  "data_dir": "./data",                  // 制品 / 图标缓存

  "site": { "name": "…", "description": "…", "announcement": "…" },

  "mysql": { "host": "…", "port": 3306, "user": "…", "password": "…", "database": "…", "charset": "utf8mb4" },

  "sync": {
    "auto_on_start": true,          // 启动时同步一次
    "default_interval_s": 21600,    // 源默认同步间隔（秒）
    "mirror_batch": 20,             // 每轮镜像制品数
    "mirror_interval_s": 30         // 制品镜像轮间隔（秒）
  },

  "manual_source": "手动新增",      // 手动提交插件归属的数据源名称

  "sources": [                      // 数据源（替代后台 CRUD）
    { "name": "…", "type": "catalog", "url": "https://…/plugins.json",
      "enabled": true, "priority": 10, "interval_s": 21600, "token": "" }
    // type: catalog | github | custom
  ],

  "featured": ["owner/repo"],       // 精选插件 key 列表
  "hidden":   ["owner/repo"],       // 下架插件 key（不对外展示）
  "overrides": {                    // 按 key 人工覆盖展示字段（最高优先级，不被同步覆盖）
    "owner/repo": { "title": "…", "description": "…", "category": "…" }
  },

  "dsh_auth": {                     // DSH 账号绑定校验（热加载）
    "platform_origin": "https://platform.deepseek.com",
    "allow_loopback_http": false,   // 仅本地 mock 调试时允许 http://127.0.0.1
    "client_version": "0.3.0-rc.2", // 校验请求携带的 x-client-version
    "http_timeout_s": 15
  }
}
```

**生效方式**：服务每 5 秒检测文件 mtime，变更即热加载；`featured` / `hidden` / `overrides` 会在下一个 15 秒调度周期内应用到数据库，无需重新同步全量或重启。数据源增删改后，下次调度按新配置同步。

**环境变量**（优先级高于配置文件）：

| 变量 | 作用 |
|---|---|
| `BLAZEHUB_LISTEN` / `BLAZEHUB_PORT` | 监听地址 / 端口 |
| `BLAZEHUB_BASE_URL` | 对外地址（生成安装脚本、安装提示） |
| `BLAZEHUB_DATA_DIR` | 制品与图片缓存目录 |
| `BLAZEHUB_MYSQL_HOST` / `_PORT` / `_USER` / `_PASSWORD` / `_DATABASE` | MySQL 连接 |
| `BLAZEHUB_COMPAT_ENRICH=0` | 关闭后台兼容元数据补全任务 |
| `BLAZEHUB_NPM_REGISTRY` | 指定抓取 npm 清单使用的 registry（默认 `https://registry.npmjs.org`） |
| `GITHUB_TOKEN` | GitHub API 令牌（`github` / `github_org` 数据源或提交插件时提高配额） |
| `BLAZEHUB_DSH_VERSION` / `DSH_VERSION` | 仅客户端插件：覆盖探测到的本机 DSH 版本 |

## 数据源与合并规则

默认七个数据源（可按需修改 `sources`）：

| 数据源 | 地址 | 类型 | 线上约收录 |
|---|---|---|---|
| 站长自研插件（GitHub 组织） | `https://github.com/qmdsh` | github_org | 本组织自研插件，priority 20 |
| Awesome DSH Plugin（全量 catalog） | `https://awesome-dsh-plugin.com/plugins.json` | catalog（awesome 格式） | 1.5 万，priority 10 |
| DSH.SO 安全审计市场 | `https://cdn.dsh.so/market/index.json` | catalog（format-1） | 1.7 万，priority 9 |
| DSH Harness 严选插件库 | `https://dpharness.com/market/index.json` | catalog（format-1） | 9.7 千，priority 8 |
| Open Plugin Market（中文社区） | `https://dshopen.org/index.json` | catalog（format-1） | 1.6 千，priority 7 |
| DSH Bazaar 社区索引 | `https://dshbazaar.io/api/index.json` | catalog（format-1） | 1 千，priority 6 |
| DSH Plugin Catalog（format-1 镜像） | `https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json` | catalog（format-1） | 8 千，priority 5 |

- 合并去重后约 **2.8 万**个插件；各源计数有重叠，单个来源计入自身收录数量。
- 去重键 = `owner/repo`（回退 npm 包名）。
- 多个源按 `priority` 合并：同步按 priority 从低到高串行执行，高优先级源最后写入；新源缺失的字段保留已有值，不会用空值覆盖。兼容字段例外：`npm` / `github` 补全结果优先于 `catalog`，不被同步覆盖。
- 同步时会解析 format-1 的 `repository.url`、`metadata.category`、`keywords`、`sortKeys`、`versions[].source`（npm / git commit）以及 `versions[].engines.dsh`；旧版解析产生的无来源 `local:` 孤儿条目会在同步后被清理。
- 每个插件记录来源数据源（`plugin_sources` 关联表，同步该源时先清旧关联再写入）；列表与统计口径只计入仍归属至少一个数据源的插件。

数据源类型：

- **catalog**：兼容 awesome `plugins.json` 与 DSH format-1 `index.json`
- **github**：`topic:dsh-plugin`（需 `token` 或环境变量 `GITHUB_TOKEN`）
- **github_org**：站长自研插件源（推荐 priority 设最高，如 20）。`url` 填 GitHub 组织或用户地址（如 `https://github.com/qmdsh`）；定时同步时列出组织公开仓库（自动跳过 fork / 私有 / 禁用仓库），并发读取各仓库 HEAD 的 `package.json`，仅收录 DSH 插件（含 `dsh` 字段、dsh 相关 `peerDependencies`，或 topics / keywords 含 `dsh-plugin`），普通仓库（如市场站点自身）自动跳过。插件的名称、描述、版本、keywords、图标、`engines.dsh` / dsh peers 直接取自 `package.json`，`compat_source=github`；`token` 可选（公开仓库无需，填了可提高 GitHub API 配额）
- **custom**：任意同结构 `index.json` URL

新增数据源配置后，同步完成即自动出现在「数据源」栏；删除源配置后其关联随下次同步清除。

## 按 DSH 版本过滤不兼容插件

**判定规则**（与 DSH 运行时 `evaluatePluginCompatibility` 一致）：

- 插件声明了 `engines.dsh` → 只看它；
- 否则要求所有 `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*` 的 `peerDependencies` 都满足（`workspace:^` / `~` / `*` 视为当前版本）；
- 使用 npm semver 范围且 `includePrerelease=true`；
- 没有任何版本要求的插件视为兼容；不满足即判定不兼容。

**兼容元数据来源**（`plugins.dsh_range` / `dsh_peer_ranges` / `compat_ver` / `compat_src`）：

- `catalog`：format-1 数据源的 `versions[].engines.dsh`（DSH.SO、DSH Harness、DSH Plugin Catalog、DSH Bazaar、Open Plugin Market 提供）；
- `npm`：`registry.npmjs.org/<pkg>/latest` 的 `engines.dsh` 与 dsh peers（7 天内不重复检查）；
- `github`：`raw.githubusercontent.com/<owner>/<repo>/HEAD/package.json`（14 天内不重复检查）；
- 服务启动后后台任务每 10 秒补全一批（npm / GitHub），失败也会记录检查时间避免反复重试；可用 `BLAZEHUB_COMPAT_ENRICH=0` 关闭。

**缓存与性能**：判定结果按 DSH 版本缓存于 `plugin_compat_cache`（`plugin_compat_meta` 记录版本与元数据修订号）；单插件元数据变化时增量刷新缓存，整表同步变更兼容字段时递增修订号后重建；最多同时缓存 16 个 DSH 版本，超出淘汰最旧版本。Go 版语义化版本实现位于 `internal/compat`，与 node-semver 的差分测试见 `internal/compat/semver_oracle_test.go`。

**接口参数**：`/api/plugins`、`/api/facets`、`/api/categories`、`/api/sources` 支持 `compat=1&dsh=<版本号>`：

- 列表响应在带 `dsh` 时附带 `compat: { dsh, enabled, filtered?, unfiltered_total? }`，每项附带 `compat_ok` 与不兼容时的 `compat_req`；
- 详情 `/api/plugins/:key?dsh=` 附带 `compat: { dsh, compatible, known, requirement, source, version }`。

## 网站使用说明

- **搜索**：顶部与首屏两个搜索框同步，输入 240ms 防抖后查询；搜索时隐藏 0 命中的来源 / 分类标签（当前选中的保留）。
- **数据源栏**：列出各源及插件数，点击只看该源；「全部来源」看全量。
- **分类标签**：搜索时只显示有命中的分类，未搜索时显示前 20；点击「加载更多」翻页。
- **排序**：按 Stars、最近更新、最新收录、名称。
- **详情页** `/detail.html?key=owner/repo`：图标与截图（点击大图预览，经本站 `/api/media?u=` 代理并缓存，仅允许 http(s) 与 `image/*`，单张上限 12 MB）、描述、能力、版本列表与镜像状态、来源标签（可反查该源全部插件）、一键安装脚本。
- **顶栏按钮**：「安装市场插件」（展示本站插件包地址、复制 / 下载、三步安装说明）、「提交插件」、主题切换。
- **视觉**：亮 / 暗双主题；页面背景叠一层低透明度原创铅笔素描四人小队线稿（`web/static/img/anime-bg-squad.webp`，透明底，暗色主题自动反色），人物在右侧、左侧留白，不遮挡正文与卡片。

## 提交插件

首页和详情页顶栏的「提交插件」按钮打开弹窗，填 GitHub 仓库地址：

- 支持完整链接 `https://github.com/owner/repo`、`github.com/owner/repo`、`owner/repo`、`git@github.com:owner/repo.git`
- 后端调用 GitHub API 读取仓库信息（名称 / 描述 / Stars / topics / 默认分支），并尝试读取 `package.json` 获取 npm 包名、版本、关键词、描述与图标
- 没有 `package.json` 时锁定最新 commit（短 sha 作版本号），制品回退为 GitHub 源码归档
- 新插件写入 `plugins` / `versions`，来源标签记为「手动新增」数据源（名称由 `manual_source` 控制），并在后台立即镜像制品，完成后详情页自动刷新出「一键安装」
- 同一仓库重复提交不会重复入库，只补「手动新增」来源标签并直接跳到详情页
- 提交记录存在 `submissions` 表（`repo_url` / `plugin_key` / `status` / `message` / `client_ip` / `created_at`）

接口：`POST /api/submit`，body `{ "url": "https://github.com/owner/repo" }`，返回 `{ key, title, version, existing, message }`。未认证 GitHub API 限 60 次/小时，可在任意 `type:"github"` 数据源里填 `token` 或设置 `GITHUB_TOKEN` 提高配额。

## 安装链路

详情页「一键安装」给出：

```sh
curl -fsSL "<本站>/api/install/<key>?profile=web" | sh
```

脚本由本站生成，从 `<本站>/api/artifacts/<id>/download` 下载制品后调用 `dsh plugin add <tgz>`——不访问源站。

## DSH 客户端插件

`plugin/` 是一个完整的 DSH bundle（Host 半 + Client 半），安装后在 DSH 侧栏出现 **「BlazeHub 市场」** 入口：

- 浏览本站插件、关键词搜索、来源 / 分类筛选（标签计数与网站一致，使用 `/blazehub/facets`）、分页；
- 点 ☆ 收藏，收藏跟随当前 DSH 登录的 DeepSeek 账号，换机器登录同一账号即可恢复；
- 「详情」弹窗查看描述、能力、版本与本地镜像状态、图标与截图（可放大预览）；
- 「一键安装到本地」优先下载本站已镜像制品，未镜像时回退 `install_hint` / npm / GitHub 源站 spec，安装失败展示可读原因（插件名@版本、要求的 DSH 版本范围、本地 DSH 版本、平台支持、诊断输出等）；
- **「仅显示兼容当前 DSH 版本的插件」** 开关：默认开启，按本机 DSH 运行时版本判定并显示已过滤的不兼容数量；关闭后显示全部，不兼容卡片标红并注明要求范围，详情弹窗禁用一键安装；
- **「✦ AI 推荐」**：见下文 [AI 智能推荐](#ai-智能推荐)；
- 面板顶部自动对比站点 `/plugin/version.json`，有新版本时显示 **「更新到 vX.Y.Z」**，可一键更新市场插件自身。

### 安装

**方式 A：本地目录（开发 / 本机）**

在 DSH 桌面端「设置 → 插件 → 添加插件」里直接填插件目录绝对路径（无需退出）：

```
/path/to/blazehub/plugin
```

或命令行（先完全退出 DSH 桌面端）：

```bash
DSH_CLI="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
"$DSH_CLI" plugin --profile desktop add link:/path/to/blazehub/plugin
```

**方式 B：公网分发（推荐给其他用户）**

```bash
# 1. 把插件里的默认 serverUrl 写成你的公网地址并打包（生成到 web/plugin/）
./scripts/pack-plugin.sh https://你的域名
# 产出 blazehub-client-<版本>.tgz、固定地址的 blazehub-client-latest.tgz 与 version.json

# 2. 确认压缩包 URL 可访问（应返回 200）
curl -I https://你的域名/plugin/blazehub-client-latest.tgz
```

用户在 DSH 桌面端「设置 → 插件 → 添加插件」粘贴下面地址即可安装（或命令行 `dsh plugin --profile desktop add <地址>`）：

```
https://你的域名/plugin/blazehub-client-latest.tgz
```

- 站内入口：首页与详情页顶栏都有「安装市场插件」按钮，弹窗展示当前站点的插件包地址（含版本号）并可一键复制或下载。
- 公网包**必须**用公网地址重新执行打包脚本生成，不要复用 `127.0.0.1:8899` 的本地包；脚本会改写 `cordis.patch.yml` 的 `serverUrl` 后写入压缩包。
- 站点地址与插件默认不一致时，可在用户 profile 的 `cordis.patch.yml` 覆盖：

  ```yaml
  - id: blazehub
    config:
      serverUrl: https://你的域名
  ```

- 公网部署建议 HTTPS；服务器需能出网访问 `dsh_auth.platform_origin`（默认 `https://platform.deepseek.com`）校验 DSH 登录态，`dsh_auth.allow_loopback_http` 保持 `false`。
- 安装器会把 `blazehub-client` 写入用户 profile 的 `dependencies` 与 `dsh.profile.bundles`，并应用 `cordis.patch.yml`；装完按提示重启 DSH。
- 卸载：`"$DSH_CLI" plugin --profile desktop remove blazehub-client`，或在 DSH 插件页卸载。
- 更新：2.0.2 及以上版本支持面板内自更新（Host 先 `removeBundle` 再 `installBundle` 新版 tgz，由 DSH 热重载）；结果写入 `$DSH_HOME/blazehub/self-update.json`（`running` → `done` / `failed`），重载后顶部 toast 提示，失败时尝试重装旧版 tgz。更早版本需按「方式 B」重新添加一次。
- 通过本市场详情页 `/api/install/:key` 安装的是列表里的普通插件，与本客户端插件无关。

### 绑定与收藏原理

1. Host 半插件通过 DSH 账号服务读取当前登录凭据（`getPlatformSession()`），交给本站 `POST /api/auth/dsh`。
2. 本站带着凭据向 `dsh_auth.platform_origin` 的 `/auth-api/v0/users/current` 校验，拿到平台用户 ID（`biz_data.id`）后写入 `users` 表（按 `dsh_user_id` 唯一）。
   - 部分云服务器出口会被平台 WAF 拦截该资料接口（返回 202 challenge），此时插件在用户本机读取资料并随 `client_profile` 提交；服务端改用 `/api/v0/users/get_user_summary` 验证令牌有效后采用该资料，保证绑定仍可用。
3. 校验通过后签发本站会话令牌（只存 SHA-256 到 `user_tokens`），Host 缓存到 `$DSH_HOME/blazehub/session.json`；令牌失效时自动用当前 DSH 登录态重新绑定。
4. 收藏写入 `favorites(user_id, plugin_id)`；另一台机器登录同一 DeepSeek 账号时平台用户 ID 相同，会自动映射到同一 `users` 行，收藏即恢复。
5. 当前 DSH 未登录 DeepSeek 时面板提示并提供「重新绑定」按钮；平台校验被限流 / 不可达时提示稍后重试。
6. 客户端面板通过同源 `/blazehub/*` 代理访问本站，令牌不暴露给网页脚本。

### 插件注册的同源接口（需 DSH 已认证 Cookie，插件内部使用）

- `GET /blazehub/status`、`POST /blazehub/rebind`：绑定状态 / 强制重新绑定
- `GET /blazehub/plugins?q=&category=&source=&sort=&page=&size=&compat=1`、`GET /blazehub/facets?q=&category=&source=&compat=1`、`GET /blazehub/categories?source=&compat=1`、`GET /blazehub/sources?compat=1`：本站数据的只读代理；Host 自动注入本机 DSH 版本 `dsh`，`compat=1` 时只返回兼容该版本的插件
- `GET /blazehub/compat`：返回 Host 探测到的本机 DSH 运行时版本 `{ dsh_version, supported }`（读取 `app.asar` 内 `@deepseek-ai/dsh-app-boot/package.json`，兜底 `runtime/primary-runtime/runtime.json` 的 `desktopVersion` 与 `dsh/package.json`；可用 `BLAZEHUB_DSH_VERSION` / `DSH_VERSION` 覆盖）
- `GET /blazehub/favorites?q=&page=&size=`、`POST /blazehub/favorites {key, action}`：收藏列表与增删
- `GET /blazehub/detail?key=`：插件详情（描述、能力、版本与镜像状态、来源、图标与截图地址、当前 DSH 版本的兼容判定）
- `GET /blazehub/media?u=`：详情弹窗图片代理（经本站 `/api/media?u=` 下载并缓存后返回图片，客户端用同源地址加载）
- `GET /blazehub/installed`：当前 DSH profile 已安装的依赖包名
- `POST /blazehub/install {key}`：在本地一键安装插件——优先下载本站制品到 `$DSH_HOME/blazehub/artifacts/` 后交给 DSH `pluginManager.installBundle`；未镜像时回退源站 spec；返回 `{ ok, message, mode, application, version, bundle, error, details }`，失败时 `details` 给出可读详情并支持一键复制
- `GET /blazehub/self`：市场插件自身版本自检（读取已安装版本、对比站点 `/plugin/version.json`），返回 `{ current, latest, has_update, url, installed, can_update, error, last_update }`
- `POST /blazehub/self-update`：更新市场插件自身——返回 `{ ok: true, started: true, from, to }`，随后后台 `removeBundle('blazehub-client')` + `installBundle(新版 tgz)`；无更新时返回 `{ ok: false, error: 'up_to_date' }`
- `POST /blazehub/self-update/ack`：标记已展示更新结果
- `GET /blazehub/ai/config`：AI 智能推荐状态——开关、已选模型、本机可用模型列表（`ctx.llm.listProviders()/listModels()`，只保留支持文本输入的模型，最多 300 个）、默认模型（`agentDefaultModel.currentSelection()`）、本机 DSH 版本（`dsh_version`）、本地知识库状态（`kb.compat` 表示是否包含版本兼容信息）与构建进度
- `POST /blazehub/ai/config { enabled?, provider?, model? }`：开关与模型选择（写入 `$DSH_HOME/blazehub/ai.json`，0600）；开启时校验所选模型可用，否则返回 `model_invalid` / `no_model` / `llm_unavailable`
- `POST /blazehub/ai/kb/build`：后台构建本地知识库并立即返回 `{ ok: true, started: true }`（重复调用返回 `running: true`）；从本站 `GET /api/plugins/export` 流式拉取全量插件（含 `dsh_range` / `dsh_peer_ranges`），生成 `$DSH_HOME/blazehub/wiki/`（`plugins.jsonl`、`categories/<分类>.md`、`index.md`、`meta.json`，`meta.version` 当前为 2），先写临时目录再整体替换，进度通过 `/blazehub/ai/config` 轮询
- `POST /blazehub/ai/recommend { query }`：用本地知识库做关键词 / 分类检索出候选（最多 60 个，按本机 DSH 版本排除不兼容插件，判定规则与服务端 `internal/compat` 一致，见 `plugin/lib/compat.js`），交给所选模型（`ctx.llm.stream`，`maxTokens` 约 1500）只从候选中选出最多 10 个并给出一句话推荐理由；返回 `{ ok, items: [{ key, title, name, owner, category, stars, downloads, has_artifact, featured, npm, description, latest_version, reason }], provider, model, candidates, filtered_incompatible, dsh_version, elapsed_ms, message }`；旧版知识库会自动后台重建并返回 `kb_outdated`；失败返回中文 `message` 与 `details`

### AI 智能推荐

- 默认关闭；开启只保存开关与所选模型，不会自动调用模型。知识库构建只下载本站插件元数据（约 30 MB），不消耗模型额度；点击「✦ 推荐 Top 10」才会调用一次所选本地模型（单次最多约 1500 输出 token）。
- 每个插件只保存精简元数据（key、名称、作者、分类、标签、中英文描述截断到约 600 / 400 字、能力、仓库、安装提示、星星 / 下载、是否精选 / 已镜像、最新版本、DSH 版本要求 `dsh_range` / `dsh_peer_ranges`），按分类生成 Markdown Wiki 页，可直接查看和检索，不抓取插件源码。
- 推荐时先按关键词 + 分类同义词 + 热度离线打分检索候选，并过滤掉不兼容当前 DSH 版本的插件（`known && compatible=false`；无版本要求视为兼容），再把带编号的候选列表交给模型挑选；模型输出经容错解析，只接受候选列表内的编号，避免推荐不存在的插件。结果统计显示已过滤的不兼容插件数量。
- 相关文件：`$DSH_HOME/blazehub/ai.json`（`{enabled, provider, model}`）；`$DSH_HOME/blazehub/wiki/`（知识库，可随时重新构建）。

### 版本与发布

- 版本号写在 `plugin/package.json`，遵循语义化版本：同一功能主题的后续迭代 / 修复只递增修订号（patch），进入新的功能主题才递增次版本号（minor）。
- 升版本后执行 `./scripts/pack-plugin.sh <公网地址>`，产出 `web/plugin/blazehub-client-<版本>.tgz`、`blazehub-client-latest.tgz` 与 `version.json`，随站点构建发布即可被客户端面板检测到更新。

## API

**公开（无鉴权）**

- `GET /api/health`、`GET /api/meta`（站点名、描述、公告）、`GET /api/stats`（插件 / 版本 / 制品数量）
- `GET /api/plugins?q=&category=&source=&sort=&page=&size=&compat=1&dsh=`：列表（`sort`: `stars` / `updated` / `new` / `name`）
- `GET /api/plugins/:key?dsh=`：详情（插件、版本列表、来源标签、兼容判定）
- `GET /api/plugins/export`：全量已发布插件精简元数据（含 `dsh_range` / `dsh_peer_ranges`），NDJSON 流式输出，`Accept-Encoding: gzip` 时压缩，供 AI 知识库拉取
- `GET /api/facets?q=&source=&category=&compat=1&dsh=`：分类与来源标签实时计数（受 `q` / `source` / `category` 约束）
- `GET /api/categories?source=&compat=1&dsh=`、`GET /api/sources?compat=1&dsh=`
- `GET /api/media?u=`：图片代理缓存
- `GET /api/install/:key?profile=`：生成安装脚本；`GET /api/artifacts/:id/download`：下载镜像制品
- `POST /api/submit`：提交插件

**账号与收藏（`Authorization: Bearer <token>`）**

- `POST /api/auth/dsh`：body `{ dsh_token, client?, device?, client_profile? }`，用 DSH 登录凭据换取本站令牌；令牌失效返回 401 `dsh_token_invalid`，平台校验失败返回 502 `platform_verify_failed`
- `GET /api/auth/me`：当前绑定用户与收藏数
- `POST /api/auth/logout`：注销本站令牌
- `GET /api/favorites?q=&page=&size=`：我的收藏列表（含 `keys`、`total`、`user`）
- `POST /api/favorites`：body `{ key, action?: "toggle" | "add" | "remove" }`，返回 `{ key, plugin_id, favorited, total }`

## 项目结构

```
cmd/server/            服务入口（加载配置、打开数据库、启动调度与后台任务）
internal/api/          HTTP 接口：列表 / 详情 / 导出 / 提交 / 认证 / 收藏 / 下载 / 图片代理
internal/artifact/     制品镜像（下载、校验、落盘）
internal/compat/       npm semver 与 DSH 版本兼容判定（+ 差分测试）
internal/config/       config.json 加载与热更新
internal/model/        数据模型
internal/source/       数据源解析：catalog（awesome / format-1）、github、custom
internal/store/        MySQL 访问：插件、来源、收藏、兼容元数据与缓存
internal/sync/         同步引擎、定时调度、兼容元数据后台补全
web/                   静态站点：首页、详情页、CSS/JS、图标与背景图
plugin/                DSH 客户端插件（Host / Client / AI / 兼容判定）
scripts/pack-plugin.sh 客户端插件打包脚本
```

## 开发与测试

```bash
# 构建与运行
go build -o blazehub-server ./cmd/server
go test ./...

# 检查客户端插件语法
node --check plugin/lib/index.js
node --check plugin/lib/client.js
node --check plugin/lib/ai.js
node --check plugin/lib/compat.js
```

- 数据表由服务启动时自动迁移（`plugins` 兼容字段、`plugin_compat_cache`、`plugin_compat_meta` 等），老库直接升级即可。
- `internal/compat/semver_oracle_test.go` 会读取 `/tmp/oracle.json` 的 node-semver 对照数据做差分测试；文件不存在时自动跳过。

## 已知限制

- 全量同步约 2.8 万条（去重后），采用批量事务写入；耗时主要取决于各源站响应速度（分钟级）。
- GitHub 搜索单次上限 1000 条 / 分页，需 Token；限流时保留已抓部分。
- 制品镜像受源站网络影响；GitHub 源国内自动尝试加速代理。
- 兼容元数据补全依赖 npm registry 与 GitHub raw 的可达性；后台按批逐步补全，未覆盖到的插件先按「无版本要求」视为兼容。

## License

代码采用 MIT 许可，详见 [LICENSE](LICENSE)。所同步的插件元数据与制品归各自作者，请遵守其许可。
