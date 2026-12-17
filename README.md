# BlazeHub

面向 DeepSeek Harness（DSH）的**自建插件市场**：把多个数据源的插件**同步数据**到你自己的 MySQL（不是跳转），详情、下载、安装全部走你自己的站点，插件包本地镜像。

**没有管理后台。数据源、站点信息、精选/下架/人工编辑、同步策略——全部写在一个 `config.json` 里，改完自动热加载生效，无需重启。**

## 四件事怎么落地

| 需求 | 实现 |
|---|---|
| 同步数据，不是跳转 | 定时把 `config.json` 里的数据源拉到你自己的 MySQL，去重合并 |
| 无后台，配置化管理 | 数据源 / 站点名 / 精选 / 下架 / 字段覆盖 / 同步间隔，全在 `config.json` |
| 详情走我的 | 独立网站 `/detail.html`，图标/截图经本站 `/api/media` 缓存，浏览器不碰源站 |
| 按数据源切换 | 首页顶部「数据源」菜单列出各源及插件数，点击只看该源；详情页显示来源标签并可反查 |
| 安装走我的 | 制品（npm tarball / GitHub 归档）镜像到本地，`/api/install/:key` 生成脚本，从本站下载 |
| AI 智能推荐 | 市场插件面板「✦ AI 推荐」：打开开关并选一个本地已配置的模型，把全量插件拉成本地 Wiki 知识库，按自然语言需求推荐 Top 10（自动排除不兼容当前 DSH 版本的插件） |

技术栈：Go 1.24 + MySQL（`go-sql-driver/mysql`）+ 无构建的原生 HTML/CSS/JS。

站点视觉为动漫风亮/暗双主题；页面背景叠了一层低透明度的原创铅笔素描二次元四人小队线稿（`web/static/img/anime-bg-squad.webp`，透明底，暗色主题自动反色为浅色线稿），人物在右侧、左侧留白，不遮挡正文与卡片。

## 快速开始

### 本机

```bash
# 1. MySQL 8（密码换成你自己的）
docker run -d --name blazehub-mysql \
  -e MYSQL_ROOT_PASSWORD=<你的root密码> -e MYSQL_DATABASE=blazehub \
  -e MYSQL_USER=blazehub -e MYSQL_PASSWORD=<你的应用密码> -p 3306:3306 mysql:8.0

# 2. 复制配置模板并编辑（config.json 已加入 .gitignore，不随仓库提交）
cp config.example.json config.json
# 编辑 config.json：数据源、站点、MySQL 连接（密码与上一步一致）

# 3. 构建运行
go build -o blazehub-server ./cmd/server
./blazehub-server -config ./config.json
```

访问 <http://127.0.0.1:8899/>。

### Docker Compose（推荐）

```bash
cp .env.example .env        # 编辑 .env，填入 MySQL root/应用密码与对外地址
./scripts/pack-plugin.sh "$BLAZEHUB_BASE_URL"   # 让站点可分发客户端插件（可选）
docker compose up -d --build
```

> 镜像内只带脱敏的 `config.example.json`，容器部署时由 `BLAZEHUB_*` 环境变量覆盖 `listen` / `port` / `base_url` / `data_dir` / `mysql.*`（优先级高于 `config.json`），密钥不必写进文件或镜像。
> 如果要让用户从 DSH 界面安装客户端插件，请在构建前先执行 `./scripts/pack-plugin.sh "$BLAZEHUB_BASE_URL"`（把带公网 `serverUrl` 的 `.tgz` 生成到 `web/plugin/`，再随镜像打进 `/app/web/plugin/`）。

## 配置化的一切（config.json 说明）

> 仓库只提交脱敏模板 `config.example.json`；真实 `config.json`、`.env` 已加入 `.gitignore`，不会被提交。部署时也可用 `BLAZEHUB_LISTEN` / `BLAZEHUB_PORT` / `BLAZEHUB_BASE_URL` / `BLAZEHUB_DATA_DIR` / `BLAZEHUB_MYSQL_HOST` / `BLAZEHUB_MYSQL_PORT` / `BLAZEHUB_MYSQL_USER` / `BLAZEHUB_MYSQL_PASSWORD` / `BLAZEHUB_MYSQL_DATABASE` 覆盖对应项（优先级高于配置文件）。

```jsonc
{
  "listen": "127.0.0.1", "port": 8899,
  "base_url": "http://127.0.0.1:8899",   // 对外地址，用于生成安装脚本
  "data_dir": "./data",                  // 制品/图标本地缓存

  "site": { "name": "…", "description": "…", "announcement": "…" },

  "mysql": { "host": "…", "port": 3306, "user": "…", "password": "…", "database": "…", "charset": "utf8mb4" },

  "sync": {
    "auto_on_start": true,          // 启动时同步一次
    "default_interval_s": 21600,    // 源默认同步间隔（秒）
    "mirror_batch": 20,             // 每轮镜像制品数
    "mirror_interval_s": 30         // 制品镜像轮间隔（秒）
  },

  "sources": [                      // 数据源（替代原后台 CRUD）
    { "name": "…", "type": "catalog", "url": "https://…/plugins.json",
      "enabled": true, "priority": 10, "interval_s": 21600, "token": "" }
    // type: catalog | github | custom
  ],

  "featured": ["owner/repo", …],    // 精选插件 key 列表
  "hidden":   ["owner/repo", …],    // 下架插件 key（不对外展示）
  "overrides": {                    // 按 key 人工覆盖展示字段（最高优先级，不被同步覆盖）
    "owner/repo": { "title": "…", "description": "…", "category": "…" }
  },

  "dsh_auth": {                     // DSH 账号绑定校验（热加载）
    "platform_origin": "https://platform.deepseek.com",
    "allow_loopback_http": false,   // 仅本地 mock 调试时允许 http://127.0.0.1
    "client_version": "0.3.0-rc.2",
    "http_timeout_s": 15
  }
}
```

**改配置的生效方式**：服务每 5 秒检测文件 mtime，变更即热加载；`featured`/`hidden`/`overrides` 会在下一个 15 秒调度周期内应用到数据库，无需重新同步全量也无需重启。数据源增删改后，下次调度按新配置同步。

去重键 = `owner/repo`（回退 npm 包名）。多个源按 `priority` 合并：同步按 priority 从低到高串行执行，高优先级源最后写入；新源缺失的字段会保留已有值，不会用空值覆盖。

## 数据源

默认六个（可按需改 `sources`）：
- `https://awesome-dsh-plugin.com/plugins.json` — Awesome DSH Plugin 全量 catalog（约 1.6 万条，priority 10）
- `https://cdn.dsh.so/market/index.json` — DSH.SO 安装验证与安全审计市场，format-1（约 1.6 万条，priority 9）
- `https://dpharness.com/market/index.json` — DSH Harness 严选插件库，format-1（约 9.7 千条，priority 8）
- `https://dshopen.org/index.json` — Open Plugin Market 中文社区索引，format-1（约 1.7 千条，priority 7）
- `https://dshbazaar.io/api/index.json` — DSH Bazaar 社区索引，format-1（约 1 千条，priority 6）
- `https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json` — DSH Plugin Catalog format-1 镜像（约 8 千条，priority 5）

合并去重后约 2.8 万个插件；仅支持 GitHub topic / npm 的条目会按各自仓库或 npm 包入库，format-1 的 `repository.url`、`metadata.category`、`keywords`、`sortKeys` 以及 `versions[].source`（npm / git commit）都会被解析。旧版解析产生的无来源 `local:` 孤儿条目会在同步后被自动清理。

类型：
- **catalog**：兼容 awesome `plugins.json` 与 DSH format-1 `index.json`
- **github**：`topic:dsh-plugin`（需 `token` 或环境变量 `GITHUB_TOKEN`）
- **custom**：任意同结构 `index.json` URL

## 数据源标签与切换

每个插件会记录它来自哪些数据源（存在 `plugin_sources` 关联表，同步该源时先清旧关联再写入，保证准确）。

- 首页顶部「数据源」菜单自动列出所有源及收录数量，点「全部来源」看全量，点某个源只看该源插件；可与搜索、分类、排序叠加。
- 详情页「同步来源」区显示该插件的来源标签，点击可反查该源的全部插件。
- 新增数据源配置后，同步完成即自动出现在菜单里；删除源配置后其关联随下次同步清除。

相关 API：`/api/sources`（源+数量，始终包含「手动新增」）、`/api/plugins?source=<源名>`、详情里的 `source_tags`。
手动提交的插件统一归到独立数据源「手动新增」，名称由 `config.json` 的 `manual_source` 控制（热加载生效）。

## 提交插件（填 GitHub 地址即可）

首页和详情页顶栏的「提交插件」按钮打开弹窗，填 GitHub 仓库地址后提交：

- 支持完整链接 `https://github.com/owner/repo`、`github.com/owner/repo`、`owner/repo`、`git@github.com:owner/repo.git`
- 后端调用 GitHub API 读取仓库信息（名称/描述/Stars/topics/默认分支），并尝试读取 `package.json` 获取 npm 包名、版本、关键词、描述与图标
- 没有 `package.json` 时，锁定最新 commit（短 sha 作版本号），制品回退为 GitHub 源码归档
- 新插件写入 `plugins`/`versions`，来源标签统一记为「手动新增」数据源（通过 `config.json` 的 `manual_source` 可改名称），并在后台立即镜像制品，完成后详情页自动刷新出「一键安装」
- 同一仓库重复提交不会重复入库，只补「手动新增」来源标签并直接跳到详情页；已收录的插件手动提交后也会出现在「手动新增」数据源中
- 提交记录存在 `submissions` 表（`repo_url`/`plugin_key`/`status`/`message`/`client_ip`/`created_at`）

接口：`POST /api/submit`，body `{ "url": "https://github.com/owner/repo" }`。返回 `{ key, title, version, existing, message }`。
GitHub 未认证 API 有 60 次/小时限制；在 `config.json` 的任意 `type:"github"` 数据源里填 `token` 或设置 `GITHUB_TOKEN` 环境变量可提高配额。

## 安装链路（都走本站）

详情页「一键安装」给出：

```sh
curl -fsSL "<本站>/api/install/<key>?profile=web" | sh
```

脚本由本站生成，从 `<本站>/api/artifacts/<id>/download` 下载制品后调用 `dsh plugin add <tgz>`——不访问源站。

## DSH 客户端插件：账号绑定 + 收藏跨机器同步

`plugin/` 是一个完整的 DSH bundle（Host 半 + Client 半），安装后在 DSH 侧栏出现 **「BlazeHub 市场」** 入口：直接浏览本站插件、点 ☆ 收藏，收藏跟当前 DSH 登录的 DeepSeek 账号走，换一台机器登录同一账号即可看到之前的收藏。点「详情」在面板内弹窗查看描述、能力、版本与本地镜像状态，并可直接**一键安装到本地当前 DSH profile**（优先下载本站已镜像制品；尚未镜像时自动回退到 `install_hint`/npm/GitHub 源站安装，安装结果会提示已启用或需重启 DSH）。面板顶部还会自动对比站点的 `/plugin/version.json`，有新版本时显示「更新到 vX.Y.Z」按钮，可直接把**市场插件自身**更新到最新版。「全部插件」默认开启 **「仅显示兼容当前 DSH 版本的插件」** 过滤（按本机 DSH 运行时版本判定 `engines.dsh` / `@deepseek-ai/dsh*` peerDependencies，与 DSH 安装时的 `evaluatePluginCompatibility` 规则一致），并显示已过滤掉的不兼容插件数量；关闭过滤后可查看全部插件，不兼容的卡片会标红并在详情弹窗中禁用一键安装。来源/分类标签计数随搜索与兼容过滤实时联动。「✦ AI 推荐」同样按本机 DSH 版本过滤：知识库条目带版本要求，检索候选时排除不兼容插件，并在结果中显示已过滤数量。

### 安装

**方式 A：本地目录（开发 / 本机）**

在 DSH 桌面端「设置 → 插件 → 添加插件」里直接填插件目录的绝对路径（无需退出）：

```
/path/to/blazehub/plugin
```

或命令行（先完全退出 DSH 桌面端）：

```bash
DSH_CLI="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
"$DSH_CLI" plugin --profile desktop add link:/path/to/blazehub/plugin
```

**方式 B：公网分发（推荐给其他用户）**

DSH 安装器支持 npm 包名、GitHub 仓库地址、`.tgz` 压缩包 URL，之前发布的站点自己就能托管插件包：

```bash
# 1. 把插件里的默认 serverUrl 写成你的公网地址并打包
./scripts/pack-plugin.sh https://你的域名
# 产出 web/plugin/blazehub-client-2.0.2.tgz 和固定地址的 blazehub-client-latest.tgz，
# 这两个文件位于站点静态目录 web/plugin/，会随站点以
# https://你的域名/plugin/blazehub-client-latest.tgz 提供下载。
```

```bash
# 2. 测试压缩包 URL 可访问（应返回 200）
curl -I https://你的域名/plugin/blazehub-client-latest.tgz
```

用户在 DSH 桌面端「设置 → 插件 → 添加插件」粘贴下面这个地址即可安装（或命令行 `dsh plugin --profile desktop add <地址>`）：

```
https://你的域名/plugin/blazehub-client-latest.tgz
```

- 站内一键获取：首页与详情页顶栏都有「安装市场插件」按钮，弹窗会展示当前站点的插件包地址（附带版本号，来自打包脚本生成的 `web/plugin/version.json`），可以「一键复制地址」或直接「下载安装包」，按弹窗里的三步操作即可。
- 打包脚本会改写 `plugin/cordis.patch.yml` 的 `serverUrl` 并写入压缩包；公网包**必须**用公网地址重新执行脚本生成，不要直接复用 `127.0.0.1:8899` 的本地包。
- 版本升级：改 `plugin/package.json` 的 `version` 后重新执行 `./scripts/pack-plugin.sh https://你的域名`；`latest.tgz` 地址不变，用户重新安装即可。
- 站点地址与插件默认不一致时，可在用户 profile 的 `cordis.patch.yml` 覆盖：

  ```yaml
  - id: blazehub
    config:
      serverUrl: https://你的域名
  ```

- 公网部署要求：站点建议 HTTPS；服务器需要能出网访问 `dsh_auth.platform_origin`（默认 `https://platform.deepseek.com`）以校验 DSH 登录态，`dsh_auth.allow_loopback_http` 保持 `false`。
- 也可以不用自托管：把 `plugin/` 发布到 npm 后在对话框填包名；或推到 GitHub 仓库后填仓库地址（仓库根目录需是插件包）。
- 安装器会把 `blazehub-client` 写入用户 profile 的 `dependencies` 与 `dsh.profile.bundles`，并应用 `plugin/cordis.patch.yml`；装完按提示重启 DSH。
- 卸载：`"$DSH_CLI" plugin --profile desktop remove blazehub-client`，或在 DSH 插件页卸载。
- 更新：装好 2.0.2 及以上版本后，面板顶部会自动检测站点 `/plugin/version.json` 并显示「更新到 vX.Y.Z」按钮；点击后 Host 半会先移除旧版、再通过 `installBundle` 安装新版 tgz，由 DSH 热重载新插件，无需手动操作文件。旧版本（≤2.0.1）没有该按钮，需按「方式 B」重新添加一次（建议填带版本号的 `plugin/blazehub-client-2.0.2.tgz` 地址）才能用上自更新。
- 自更新流程写入 `$DSH_HOME/blazehub/self-update.json`（`running` → `done` / `failed`），重载后新面板会读取并在顶部 toast 提示结果；安装失败时会尝试重新安装旧版本 tgz。
- 通过本市场详情页 `/api/install/:key` 安装的是列表里的普通插件，与本客户端插件无关。

### 绑定与收藏原理

1. Host 半插件通过 DSH 账号服务读取当前登录凭据（`getPlatformSession()`），交给本站 `POST /api/auth/dsh`。
2. 本站优先带着该凭据向 `dsh_auth.platform_origin` 的 `/auth-api/v0/users/current` 校验，拿到平台用户 ID（`biz_data.id`）后写入 `users` 表（按 `dsh_user_id` 唯一）。
   - 部分云服务器出口会被平台 WAF 拦截该资料接口（返回 202 challenge），此时插件会在用户本机读取资料并随 `client_profile` 提交；服务端会改用 `/api/v0/users/get_user_summary` 验证令牌确实有效（无效/过期同样返回 401）后采用该资料，保证绑定仍可用。
3. 校验通过后签发本站会话令牌（只存 SHA-256 到 `user_tokens`），Host 半缓存到 `$DSH_HOME/blazehub/session.json`；令牌失效时自动用当前 DSH 登录态重新绑定。
4. 收藏写入 `favorites(user_id, plugin_id)`；另一台机器安装同一插件并登录同一 DeepSeek 账号时，因为平台用户 ID 相同，会自动映射到同一 `users` 行，收藏即恢复。
5. 若当前 DSH 未登录 DeepSeek，面板显示提示和「重新绑定」按钮；若平台校验被限流/不可达，会提示稍后重试。
6. 客户端面板通过同源 `/blazehub/*` 代理访问本站，不把令牌暴露给网页脚本；面板提供浏览、搜索、来源/分类筛选、收藏、弹窗详情、本机一键安装（调用 DSH 的 `pluginManager.installBundle` 写入当前 profile）以及市场插件自身检查更新/一键更新。弹窗详情会展示插件图标与最多 8 张截图（如有，点击可放大预览，经本站代理缓存）；没有图片时回退为名称首字母色块。

### 插件注册的同源接口（需 DSH 已认证 Cookie，插件内部使用）

- `GET /blazehub/status`、`POST /blazehub/rebind`：绑定状态 / 强制重新绑定
- `GET /blazehub/plugins?q=&category=&source=&sort=&page=&size=&compat=1`、`GET /blazehub/facets?q=&category=&source=&compat=1`、`GET /blazehub/categories?source=&compat=1`、`GET /blazehub/sources?compat=1`：本站数据的只读代理；Host 会自动注入本机 DSH 版本 `dsh`，`compat=1` 时只返回兼容该版本的插件
- `GET /blazehub/compat`：返回 Host 探测到的本机 DSH 运行时版本 `{ dsh_version, supported }`（读取 app.asar 内 `@deepseek-ai/dsh-app-boot/package.json`，兜底 `runtime/primary-runtime/runtime.json` 的 `desktopVersion` 与 `dsh/package.json`；可用 `BLAZEHUB_DSH_VERSION` / `DSH_VERSION` 覆盖）
- `GET /blazehub/favorites?q=&page=&size=`、`POST /blazehub/favorites {key, action}`：收藏列表与增删
- `GET /blazehub/detail?key=`：插件详情（描述、能力、版本与镜像状态、来源、图标与截图地址）
- `GET /blazehub/media?u=`：详情弹窗的图标/截图图片代理——经本站 `/api/media?u=` 下载并缓存后返回图片（校验 http(s) 与 `image/*`，单张上限 12 MB）；客户端用同源地址加载，浏览器不直接接触外链图床
- `GET /blazehub/installed`：当前 DSH profile 已安装的依赖包名
- `POST /blazehub/install {key}`：在本地一键安装插件——优先下载本站制品到 `$DSH_HOME/blazehub/artifacts/` 后交给 DSH `pluginManager.installBundle`；未镜像时回退到源站 spec；返回 `{ ok, message, mode, application, version, bundle, error, details }`。失败时 `details` 给出可读详情（如不兼容时：插件名@版本、要求的 DSH 版本范围、本地 DSH 版本；平台不支持时列出支持平台与当前平台；有诊断输出时附末尾几行），弹窗中展示并支持一键复制
- `GET /blazehub/self`：市场插件自身版本自检——读取当前已安装版本、请求站点 `/plugin/version.json` 对比，返回 `{ current, latest, has_update, url, installed, can_update, error, last_update }`
- `POST /blazehub/self-update`：更新市场插件自身——先返回 `{ ok: true, started: true, from, to }`，随后在后台 `removeBundle('blazehub-client')` + `installBundle(新版 tgz)`（tarball 来源不走 `updateBundle`），结果写入 `$DSH_HOME/blazehub/self-update.json`；无更新时返回 `{ ok: false, error: 'up_to_date' }`
- `POST /blazehub/self-update/ack`：标记已展示更新结果（避免每次打开面板重复提示）
- `GET /blazehub/ai/config`：AI 智能推荐状态——开关、已选模型、本机可用模型列表（来自 DSH `ctx.llm.listProviders()/listModels()`，只保留支持文本输入的模型，最多 300 个）、默认模型（`agentDefaultModel.currentSelection()`）、本机 DSH 版本（`dsh_version`）、本地知识库状态（`kb.compat` 表示是否包含版本兼容信息）与构建进度
- `POST /blazehub/ai/config { enabled?, provider?, model? }`：开关与模型选择（写入 `$DSH_HOME/blazehub/ai.json`，0600）；开启时校验所选模型当前可用，否则返回 `model_invalid` / `no_model` / `llm_unavailable`
- `POST /blazehub/ai/kb/build`：后台构建本地知识库并立即返回 `{ ok: true, started: true }`（重复调用返回 `running: true`）；构建从本站 `GET /api/plugins/export` 流式拉取全量插件（含 `dsh_range` / `dsh_peer_ranges`），生成 `$DSH_HOME/blazehub/wiki/`（`plugins.jsonl`、`categories/<分类>.md`、`index.md`、`meta.json`，`meta.version` 当前为 2），先写临时目录再整体替换，进度通过 `/blazehub/ai/config` 轮询
- `POST /blazehub/ai/recommend { query }`：用本地知识库做关键词/分类检索出候选（最多 60 个，按本机 DSH 版本排除不兼容插件，判定规则与服务端 `internal/compat` 一致，见 `plugin/lib/compat.js`），交给所选模型（`ctx.llm.stream`，`maxTokens` 约 1500）只从候选中选出最多 10 个并给出一句话推荐理由；返回 `{ ok, items: [{ key, title, name, owner, category, stars, downloads, has_artifact, featured, npm, description, latest_version, reason }], provider, model, candidates, filtered_incompatible, dsh_version, elapsed_ms, message }`；旧版知识库（缺兼容字段）会自动在后台重建并返回 `kb_outdated`；失败返回中文 `message` 与 `details`（错误代码、模型/提供方、原始输出等）

### AI 智能推荐说明

- 默认关闭；开启只是保存开关与所选模型，不会自动调用模型。知识库构建只下载本站插件元数据（约 30 MB），不消耗模型额度；只有点击「✦ 推荐 Top 10」才会调用一次所选本地模型（单次最多约 1500 输出 token）。
- 每个插件只保存精简元数据（key、名称、作者、分类、标签、中英文描述截断到约 600/400 字、能力、仓库、安装提示、星星/下载、是否精选/已镜像、最新版本、DSH 版本要求 `dsh_range` / `dsh_peer_ranges`），按分类生成 Markdown Wiki 页，可直接查看和检索，不抓取插件源码。
- 推荐时先按关键词+分类同义词+热度离线打分检索出候选，并过滤掉与当前 DSH 版本不兼容的插件（`known && compatible=false`；无版本要求的视为兼容），再把带编号的候选列表交给模型挑选并给出理由；模型输出经容错解析，只接受候选列表内的编号，避免推荐不存在的插件。结果统计中会显示已过滤的不兼容插件数量。
- 涉及文件：`$DSH_HOME/blazehub/ai.json`（`{enabled, provider, model}`）；`$DSH_HOME/blazehub/wiki/`（知识库，可随时重新构建）。

## API

公开（无鉴权）：`/api/health`、`/api/meta`、`/api/plugins`、`/api/plugins/:key`、`/api/plugins/export`（全量已发布插件精简元数据，含 `dsh_range` / `dsh_peer_ranges`，NDJSON 流式输出，`Accept-Encoding: gzip` 时压缩，供 AI 知识库拉取）、`/api/facets`（分类与来源标签实时计数，受 `q`/`source`/`category` 约束）、`/api/categories`（支持 `?source=` 按源聚合）、`/api/sources`、`/api/stats`、`/api/media?u=`、`/api/install/:key`、`/api/artifacts/:id/download`、`POST /api/submit`（提交插件）

### 按 DSH 版本过滤（兼容性元数据）

`/api/plugins`、`/api/facets`、`/api/categories`、`/api/sources` 支持 `compat=1&dsh=<版本号>`：只返回兼容该 DSH 版本的插件（规则与 DSH 运行时一致：有 `engines.dsh` 只看它，否则要求所有 `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*` peerDependencies 都满足，范围用 npm semver 且 `includePrerelease`）。

- 列表响应在带 `dsh` 时附带 `compat: { dsh, enabled, filtered?, unfiltered_total? }`，每项附带 `compat_ok` 与不兼容时的 `compat_req`；详情 `/api/plugins/:key?dsh=` 附带 `compat: { dsh, compatible, known, requirement, source, version }`。
- 兼容元数据来源：`plugins.dsh_range` / `plugins.dsh_peer_ranges` / `compat_ver` / `compat_src`（`catalog` 来自 format-1 数据源的 `versions[].engines.dsh`；`npm` 来自 npm registry latest 清单；`github` 来自仓库 HEAD 的 `package.json`）。服务启动后后台任务每 10 秒补全一批（npm 7 天内不重复检查、GitHub 14 天），可用 `BLAZEHUB_COMPAT_ENRICH=0` 关闭，或用 `BLAZEHUB_NPM_REGISTRY` 指定 npm 镜像源。
- 判定结果按 DSH 版本缓存在 `plugin_compat_cache`（`plugin_compat_meta` 记录版本与元数据修订号）；元数据变化时增量刷新单插件缓存，整表同步变更兼容字段时递增修订号后重建；最多同时缓存 16 个 DSH 版本，超出淘汰最旧版本。语义化版本实现位于 `internal/compat`，与 node-semver 的差分测试见 `internal/compat/semver_oracle_test.go`。

账号与收藏（`Authorization: Bearer <token>`）：
- `POST /api/auth/dsh`：body `{ dsh_token, client?, device?, client_profile? }`，用 DSH 登录凭据换取本站令牌；token 失效返回 401 `dsh_token_invalid`，平台校验失败返回 502 `platform_verify_failed`
- `GET /api/auth/me`：当前绑定用户与收藏数
- `POST /api/auth/logout`：注销本站令牌
- `GET /api/favorites?q=&page=&size=`：我的收藏列表（含 `keys`、`total`、`user`）
- `POST /api/favorites`：body `{ key, action?: "toggle" | "add" | "remove" }`，返回 `{ key, plugin_id, favorited, total }`

## 已知限制

- 首次全量同步约 2.3 万条，采用批量事务，数秒内完成。
- GitHub 搜索单次上限 1000 条/分页，需 Token；限流时保留已抓部分。
- 制品镜像受源站网络影响；GitHub 源国内自动尝试加速代理。

## License

代码 MIT。所同步的插件元数据与制品归各自作者，请遵守其许可。
