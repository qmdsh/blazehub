package model

import "time"

// SourceType 数据源类型
type SourceType string

const (
	SourceCatalog   SourceType = "catalog"    // awesome-dsh-plugin plugins.json / format-1 index.json
	SourceGitHub    SourceType = "github"     // GitHub topic:dsh-plugin 搜索
	SourceGitHubOrg SourceType = "github_org" // GitHub 组织/用户自研插件：列出仓库并读取各仓库 package.json
	SourceCustom    SourceType = "custom"     // 用户自定义 index.json (format-1)
)

// Source 一个可同步的数据源
type Source struct {
	ID         int64      `json:"id"`
	Name       string     `json:"name"`
	Type       SourceType `json:"type"`
	URL        string     `json:"url"`
	Enabled    bool       `json:"enabled"`
	Priority   int        `json:"priority"` // 数字越大优先级越高，冲突时由其覆盖
	Token      string     `json:"token,omitempty"`
	IntervalS  int        `json:"interval_s"` // 自动同步间隔（秒），0 表示不自动同步
	LastSyncAt *time.Time `json:"last_sync_at"`
	LastStatus string     `json:"last_status"`
	LastError  string     `json:"last_error"`
	CreatedAt  time.Time  `json:"created_at"`
}

// Plugin 统一后的插件主表（多源合并去重后）
type Plugin struct {
	ID            int64  `json:"id"`
	Key           string `json:"key"` // 去重键：owner/name 或 npm 包名
	Name          string `json:"name"`
	Owner         string `json:"owner"`
	Title         string `json:"title"` // 中文优先展示名
	TitleEn       string `json:"title_en"`
	Description   string `json:"description"`
	DescriptionEn string `json:"description_en"`
	Category      string `json:"category"`
	Categories    string `json:"categories"` // JSON 数组
	Tags          string `json:"tags"`       // JSON 数组
	RepoURL       string `json:"repo_url"`
	PageURL       string `json:"page_url"` // 源站详情页（仅记录，不跳转）
	Homepage      string `json:"homepage"`
	NPM           string `json:"npm"`
	IconURL       string `json:"icon_url"`
	IconLocal     string `json:"icon_local"`   // 本地镜像后的路径
	Screenshots   string `json:"screenshots"`  // JSON 数组（本地镜像路径）
	Capabilities  string `json:"capabilities"` // JSON 数组
	InstallHint   string `json:"install_hint"` // 源站给的安装命令（仅记录）
	SourceIDs     string `json:"source_ids"`   // JSON 数组，贡献此条目的源
	Stars         int    `json:"stars"`
	Downloads     int64  `json:"downloads"`
	Published     bool   `json:"published"`  // 本站是否上架
	Featured      bool   `json:"featured"`   // 精选
	LocalEdit     bool   `json:"local_edit"` // 是否被人工编辑（同步时保护本地字段）
	// 版本兼容元数据（用于按本地 DSH 版本过滤不兼容插件）
	DSHRange      string    `json:"dsh_range,omitempty"`     // engines.dsh（存在时单独决定）
	DSHPeerRanges string    `json:"-"`                       // JSON 数组：dsh 相关 peerDependencies 去重范围
	CompatVer     string    `json:"compat_ver,omitempty"`    // 兼容信息对应的插件版本
	CompatSrc     string    `json:"compat_source,omitempty"` // npm / github / catalog
	CompatAt      string    `json:"-"`                       // 最近一次兼容信息检查时间
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
	SyncedAt      time.Time `json:"synced_at"`
}

// Version 插件版本，每个版本可有本地制品
type Version struct {
	ID          int64      `json:"id"`
	PluginID    int64      `json:"plugin_id"`
	Version     string     `json:"version"`
	RepoRef     string     `json:"repo_ref"` // 锁定的 commit/tag
	NPM         string     `json:"npm"`
	InstallSpec string     `json:"install_spec"` // 生成给 DSH 的安装 spec（指向本站）
	SourceURL   string     `json:"source_url"`   // 原始制品地址（仅记录）
	LocalPath   string     `json:"local_path"`   // 本地制品相对路径
	Size        int64      `json:"size"`
	SHA256      string     `json:"sha256"`
	ArtifactOK  bool       `json:"artifact_ok"`
	ReleasedAt  *time.Time `json:"released_at"`
	IsPre       bool       `json:"is_pre"`
	CreatedAt   time.Time  `json:"created_at"`
}

// SyncLog 同步日志
type SyncLog struct {
	ID         int64      `json:"id"`
	SourceID   int64      `json:"source_id"`
	SourceName string     `json:"source_name"`
	StartedAt  time.Time  `json:"started_at"`
	EndedAt    *time.Time `json:"ended_at"`
	Status     string     `json:"status"` // running/ok/partial/failed
	Fetched    int        `json:"fetched"`
	Added      int        `json:"added"`
	Updated    int        `json:"updated"`
	Skipped    int        `json:"skipped"`
	Message    string     `json:"message"`
}

// Setting 键值配置
type Setting struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// InstallEvent 安装记录（安装都走本站，这里留痕）
type InstallEvent struct {
	ID        int64     `json:"id"`
	PluginID  int64     `json:"plugin_id"`
	Version   string    `json:"version"`
	Profile   string    `json:"profile"`
	ClientIP  string    `json:"client_ip"`
	CreatedAt time.Time `json:"created_at"`
}

// Submission 用户提交记录（填 GitHub 地址收录）
type Submission struct {
	ID        int64     `json:"id"`
	RepoURL   string    `json:"repo_url"`
	PluginKey string    `json:"plugin_key"`
	Owner     string    `json:"owner"`
	RepoName  string    `json:"repo_name"`
	Status    string    `json:"status"` // created / existing / failed
	Message   string    `json:"message"`
	ClientIP  string    `json:"client_ip"`
	CreatedAt time.Time `json:"created_at"`
}

// 前端列表项
type PluginListItem struct {
	Plugin
	HasArtifact   bool `json:"has_artifact"`
	ArtifactCount int  `json:"artifact_count"`
	// 请求携带 dsh 版本时计算的兼容性（便于客户端标记不兼容项）
	CompatOK  *bool  `json:"compat_ok,omitempty"`
	CompatReq string `json:"compat_req,omitempty"`
}

// User DSH 登录用户绑定的站内账号（按 DeepSeek 平台稳定用户 ID 识别）
type User struct {
	ID            int64  `json:"id"`
	DSHUserID     string `json:"dsh_user_id"`
	Name          string `json:"name"`
	Avatar        string `json:"avatar"`
	Contact       string `json:"contact"`
	CreatedAt     string `json:"created_at,omitempty"`
	LastLoginAt   string `json:"last_login_at,omitempty"`
	FavoriteCount int64  `json:"favorite_count"`
}

// Deadline 帮助类型推导
var _ = time.Now

// ExportPlugin 提供给客户端「本地 Wiki 知识库」构建使用的插件摘要（/api/plugins/export NDJSON）
type ExportPlugin struct {
	Key           string `json:"key"`
	Name          string `json:"name,omitempty"`
	Title         string `json:"title,omitempty"`
	TitleEn       string `json:"title_en,omitempty"`
	Owner         string `json:"owner,omitempty"`
	Category      string `json:"category,omitempty"`
	Categories    string `json:"categories,omitempty"`
	Tags          string `json:"tags,omitempty"`
	Description   string `json:"description,omitempty"`
	DescriptionEn string `json:"description_en,omitempty"`
	Capabilities  string `json:"capabilities,omitempty"`
	NPM           string `json:"npm,omitempty"`
	RepoURL       string `json:"repo_url,omitempty"`
	InstallHint   string `json:"install_hint,omitempty"`
	Stars         int    `json:"stars"`
	Downloads     int64  `json:"downloads"`
	Featured      bool   `json:"featured,omitempty"`
	HasArtifact   bool   `json:"has_artifact,omitempty"`
	LatestVersion string `json:"latest_version,omitempty"`
	UpdatedAt     string `json:"updated_at,omitempty"`
	// 兼容性元数据（供客户端本地知识库按本机 DSH 版本过滤不兼容插件）
	DSHRange      string `json:"dsh_range,omitempty"`
	DSHPeerRanges string `json:"dsh_peer_ranges,omitempty"`
}
