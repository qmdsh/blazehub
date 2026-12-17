package config

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Config 全部"管理"行为的唯一来源：数据源、站点信息、精选/下架/人工编辑、同步策略。
// 改这个文件即可，服务会自动热加载（无需重启）。
type Config struct {
	Listen  string      `json:"listen"`
	Port    int         `json:"port"`
	BaseURL string      `json:"base_url"` // 对外地址，用于生成安装脚本
	DataDir string      `json:"data_dir"` // 制品/图标本地缓存目录
	Site    SiteConfig  `json:"site"`
	MySQL   MySQLConfig `json:"mysql"`
	Sync    SyncConfig  `json:"sync"`

	Sources      []SourceConfig            `json:"sources"`       // 数据源列表（替代原后台 CRUD）
	ManualSource string                    `json:"manual_source"` // 手动提交插件归属的数据源名称（默认「手动新增」）
	Featured     []string                  `json:"featured"`      // 精选插件 key 列表
	Hidden       []string                  `json:"hidden"`        // 下架插件 key 列表
	Overrides    map[string]PluginOverride `json:"overrides"`     // 按 key 人工覆盖展示字段
	DSHAuth      DSHAuthConfig             `json:"dsh_auth"`      // DSH 登录用户绑定（服务端校验 DSH 账号 token）
}

type DSHAuthConfig struct {
	PlatformOrigin    string `json:"platform_origin"`     // 校验 DSH 账号 token 的平台地址
	AllowLoopbackHTTP bool   `json:"allow_loopback_http"` // 仅本机开发：允许回环 HTTP 平台地址
	ClientVersion     string `json:"client_version"`      // 校验请求携带的 x-client-version
	HTTPTimeoutS      int    `json:"http_timeout_s"`      // 平台校验请求超时（秒）
}

type SiteConfig struct {
	Name         string `json:"name"`
	Description  string `json:"description"`
	Announcement string `json:"announcement"`
}

type SourceConfig struct {
	Name      string `json:"name"`
	Type      string `json:"type"` // catalog / github / github_org / custom
	URL       string `json:"url"`
	Enabled   bool   `json:"enabled"`
	Priority  int    `json:"priority"`   // 越大越优先
	Token     string `json:"token"`      // github 源用；也可用 GITHUB_TOKEN 环境变量
	IntervalS int    `json:"interval_s"` // 0 表示用 sync.default_interval_s
}

type PluginOverride struct {
	Title         string `json:"title"`
	TitleEn       string `json:"title_en"`
	Description   string `json:"description"`
	DescriptionEn string `json:"description_en"`
	Category      string `json:"category"`
}

type SyncConfig struct {
	AutoOnStart      bool `json:"auto_on_start"`      // 启动时自动同步一次
	DefaultIntervalS int  `json:"default_interval_s"` // 源未指定 interval_s 时的默认值
	MirrorBatch      int  `json:"mirror_batch"`       // 每轮镜像的制品数
	MirrorIntervalS  int  `json:"mirror_interval_s"`  // 制品镜像轮间隔
}

type MySQLConfig struct {
	Host     string `json:"host"`
	Port     int    `json:"port"`
	User     string `json:"user"`
	Password string `json:"password"`
	Database string `json:"database"`
	Charset  string `json:"charset"`
}

func Default() *Config {
	return &Config{
		Listen:       "0.0.0.0",
		Port:         8787,
		BaseURL:      "http://127.0.0.1:8787",
		DataDir:      "./data",
		Site:         SiteConfig{Name: "BlazeHub 插件市场"},
		MySQL:        MySQLConfig{Host: "127.0.0.1", Port: 3306, User: "blazehub", Database: "blazehub", Charset: "utf8mb4"},
		Sync:         SyncConfig{AutoOnStart: true, DefaultIntervalS: 21600, MirrorBatch: 20, MirrorIntervalS: 30},
		Sources:      []SourceConfig{},
		ManualSource: "手动新增",
		Featured:     []string{},
		Hidden:       []string{},
		Overrides:    map[string]PluginOverride{},
		DSHAuth: DSHAuthConfig{
			PlatformOrigin: "https://platform.deepseek.com",
			ClientVersion:  "0.3.0-rc.2",
			HTTPTimeoutS:   15,
		},
	}
}

// Load 从文件读取并合并默认值、应用环境变量补齐
func Load(path string) (*Config, error) {
	c := Default()
	b, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, fmt.Errorf("配置文件不存在: %s", path)
		}
		return nil, err
	}
	if err := json.Unmarshal(b, c); err != nil {
		return nil, fmt.Errorf("解析配置失败: %w", err)
	}
	c.applyEnv()
	c.normalize()
	return c, nil
}

// applyEnv 用 BLAZEHUB_* 环境变量覆盖部署相关配置（优先级高于 config.json）。
// 容器部署时可以把数据库密码、对外地址等敏感/环境相关项放在环境变量里，不必写进文件。
func (c *Config) applyEnv() {
	setStr := func(key string, dst *string) {
		if v := strings.TrimSpace(os.Getenv(key)); v != "" {
			*dst = v
		}
	}
	setInt := func(key string, dst *int) {
		if v := strings.TrimSpace(os.Getenv(key)); v != "" {
			if n, err := strconv.Atoi(v); err == nil && n > 0 {
				*dst = n
			}
		}
	}
	setStr("BLAZEHUB_LISTEN", &c.Listen)
	setInt("BLAZEHUB_PORT", &c.Port)
	setStr("BLAZEHUB_BASE_URL", &c.BaseURL)
	setStr("BLAZEHUB_DATA_DIR", &c.DataDir)
	setStr("BLAZEHUB_MYSQL_HOST", &c.MySQL.Host)
	setInt("BLAZEHUB_MYSQL_PORT", &c.MySQL.Port)
	setStr("BLAZEHUB_MYSQL_USER", &c.MySQL.User)
	setStr("BLAZEHUB_MYSQL_PASSWORD", &c.MySQL.Password)
	setStr("BLAZEHUB_MYSQL_DATABASE", &c.MySQL.Database)
}

func (c *Config) normalize() {
	if c.DataDir == "" {
		c.DataDir = "./data"
	}
	if c.Sync.DefaultIntervalS <= 0 {
		c.Sync.DefaultIntervalS = 21600
	}
	if c.Sync.MirrorBatch <= 0 {
		c.Sync.MirrorBatch = 20
	}
	if c.Sync.MirrorIntervalS <= 0 {
		c.Sync.MirrorIntervalS = 30
	}
	if c.MySQL.Port == 0 {
		c.MySQL.Port = 3306
	}
	if c.MySQL.Charset == "" {
		c.MySQL.Charset = "utf8mb4"
	}
	if strings.TrimSpace(c.ManualSource) == "" {
		c.ManualSource = "手动新增"
	}
	if strings.TrimSpace(c.DSHAuth.PlatformOrigin) == "" {
		c.DSHAuth.PlatformOrigin = "https://platform.deepseek.com"
	}
	if strings.TrimSpace(c.DSHAuth.ClientVersion) == "" {
		c.DSHAuth.ClientVersion = "0.3.0-rc.2"
	}
	if c.DSHAuth.HTTPTimeoutS <= 0 {
		c.DSHAuth.HTTPTimeoutS = 15
	}
	_ = os.MkdirAll(c.DataDir, 0o755)
	_ = os.MkdirAll(filepath.Join(c.DataDir, "artifacts"), 0o755)
	_ = os.MkdirAll(filepath.Join(c.DataDir, "media"), 0o755)
}

func (c *Config) DSN() string {
	m := c.MySQL
	host := m.Host
	if host == "" {
		host = "127.0.0.1"
	}
	port := m.Port
	if port == 0 {
		port = 3306
	}
	charset := m.Charset
	if charset == "" {
		charset = "utf8mb4"
	}
	return fmt.Sprintf("%s:%s@tcp(%s:%d)/%s?charset=%s&parseTime=true&loc=Local&multiStatements=true",
		m.User, m.Password, host, port, m.Database, charset)
}

func (c *Config) EnabledSources() []SourceConfig {
	out := []SourceConfig{}
	for _, s := range c.Sources {
		if s.Enabled {
			out = append(out, s)
		}
	}
	return out
}

func (c *Config) IntervalFor(s SourceConfig) int {
	if s.IntervalS > 0 {
		return s.IntervalS
	}
	return c.Sync.DefaultIntervalS
}

// ManualSourceName 手动提交插件归属的数据源名称
func (c *Config) ManualSourceName() string {
	if s := strings.TrimSpace(c.ManualSource); s != "" {
		return s
	}
	return "手动新增"
}

func (c *Config) IsFeatured(key string) bool { return contains(c.Featured, key) }
func (c *Config) IsHidden(key string) bool   { return contains(c.Hidden, key) }
func (c *Config) OverrideFor(key string) (PluginOverride, bool) {
	v, ok := c.Overrides[key]
	return v, ok
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// ---------- 热加载 ----------
// Holder 持有当前配置，检测文件变更后自动重载。所有读取方通过 Current() 取最新值。
type Holder struct {
	path  string
	mu    sync.RWMutex
	cfg   *Config
	modAt time.Time
	sum   uint64 // 内容 hash，兜底 mtime 未前进的情况（如 cp 保留时间戳）
}

func fileSum(path string) (uint64, time.Time, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return 0, time.Time{}, err
	}
	// FNV-1a
	var h uint64 = 1469598103934665603
	for _, c := range b {
		h ^= uint64(c)
		h *= 1099511628211
	}
	st, _ := os.Stat(path)
	var mt time.Time
	if st != nil {
		mt = st.ModTime()
	}
	return h, mt, nil
}

func NewHolder(path string) (*Holder, error) {
	c, err := Load(path)
	if err != nil {
		return nil, err
	}
	sum, mt, _ := fileSum(path)
	return &Holder{path: path, cfg: c, sum: sum, modAt: mt}, nil
}

func (h *Holder) Current() *Config {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.cfg
}

// ReloadIfChanged 若文件内容或 mtime 变化则重新加载；返回是否发生重载
func (h *Holder) ReloadIfChanged() bool {
	sum, mt, err := fileSum(h.path)
	if err != nil {
		return false
	}
	h.mu.RLock()
	changed := sum != h.sum || mt.After(h.modAt)
	h.mu.RUnlock()
	if !changed {
		return false
	}

	c, err := Load(h.path)
	if err != nil {
		return false
	} // 配置写坏时保留旧配置
	h.mu.Lock()
	h.cfg = c
	h.sum = sum
	h.modAt = mt
	h.mu.Unlock()
	return true
}

// StartWatch 后台定时检查配置变更
func (h *Holder) StartWatch(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 5 * time.Second
	}
	go func() {
		t := time.NewTicker(interval)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if h.ReloadIfChanged() {
					fmt.Printf("[config] 检测到配置变更，已热加载 %s\n", h.path)
				}
			}
		}
	}()
}
