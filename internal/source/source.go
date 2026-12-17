package source

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"blazehub/internal/model"
)

// NormalizedPlugin 单个源解析出的统一条目
type NormalizedPlugin struct {
	Key           string
	Name          string
	Owner         string
	Title         string
	TitleEn       string
	Description   string
	DescriptionEn string
	Category      string
	Categories    []string
	Tags          []string
	RepoURL       string
	PageURL       string
	Homepage      string
	NPM           string
	Version       string
	RepoRef       string
	IconURL       string
	Screenshots   []string
	Capabilities  []string
	InstallHint   string
	Stars         int
	Downloads     int64
	ReleasedAt    *time.Time
	IsPre         bool
	DSHRange      string   // engines.dsh
	DSHPeerRanges []string // dsh 相关 peerDependencies 范围（去重）
	CompatVer     string   // 兼容信息对应的插件版本（自研组织源：直接来自仓库 package.json）
	CompatSrc     string   // 兼容信息来源（github / npm / catalog）；空表示由同步逻辑按 DSHRange 推断
}

type FetchResult struct {
	Items   []NormalizedPlugin
	Fetched int
	Skipped int
	ErrMsg  string
}

// Fetcher 数据源抓取接口
type Fetcher interface {
	Fetch(ctx context.Context, src *model.Source, client *http.Client) (*FetchResult, error)
}

// 去重键：优先 owner/repo，其次 npm 包名
func normalizeKey(repoURL, npm, name, owner string) string {
	if repoURL != "" {
		re := regexp.MustCompile(`github\.com[/:]([^/]+)/([^/\.]+)`)
		if m := re.FindStringSubmatch(repoURL); len(m) >= 3 {
			return strings.ToLower(m[1] + "/" + m[2])
		}
	}
	if npm != "" {
		return "npm:" + strings.ToLower(npm)
	}
	if owner != "" && name != "" {
		return strings.ToLower(owner + "/" + name)
	}
	if name != "" {
		h := sha1.Sum([]byte(strings.ToLower(name)))
		return "local:" + hex.EncodeToString(h[:8])
	}
	return ""
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

func pickLocalized(m map[string]string, zh, en string) (string, string) {
	if m == nil {
		return zh, en
	}
	return firstNonEmpty(m["zh"], m["en"], zh), firstNonEmpty(m["en"], m["zh"], en)
}

func parseLocalized(v any) map[string]string {
	out := map[string]string{}
	switch x := v.(type) {
	case string:
		out["en"] = x
	case map[string]any:
		for k, val := range x {
			if s, ok := val.(string); ok {
				out[k] = s
			}
		}
	}
	return out
}

func toStringSlice(v any) []string {
	out := []string{}
	switch x := v.(type) {
	case []any:
		for _, it := range x {
			if s, ok := it.(string); ok && s != "" {
				out = append(out, s)
			}
		}
	case []string:
		out = append(out, x...)
	case string:
		if x != "" {
			out = append(out, x)
		}
	}
	return out
}

func safeGetString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			if s, ok := v.(string); ok {
				return s
			}
		}
	}
	return ""
}

func safeGetInt(m map[string]any, keys ...string) int {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			switch n := v.(type) {
			case float64:
				return int(n)
			case int:
				return n
			}
		}
	}
	return 0
}

// Registry 各类型 Fetcher
type Registry struct {
	fetchers map[model.SourceType]Fetcher
}

func NewRegistry() *Registry {
	r := &Registry{fetchers: map[model.SourceType]Fetcher{}}
	r.Register(model.SourceCatalog, &CatalogFetcher{})
	r.Register(model.SourceGitHub, &GitHubFetcher{})
	r.Register(model.SourceGitHubOrg, &GitHubOrgFetcher{})
	r.Register(model.SourceCustom, &CustomFetcher{})
	return r
}

func (r *Registry) Register(t model.SourceType, f Fetcher) { r.fetchers[t] = f }
func (r *Registry) Get(t model.SourceType) (Fetcher, error) {
	f, ok := r.fetchers[t]
	if !ok {
		return nil, fmt.Errorf("不支持的数据源类型: %s", t)
	}
	return f, nil
}
