package source

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"blazehub/internal/model"
)

// categoryAliases 把各 format-1 索引里的分类 id 归一到站点既有分类体系
var categoryAliases = map[string]string{
	"skin": "theme", "appearance": "theme",
	"web":    "browser",
	"office": "docs", "files": "tools", "tool": "tools", "search": "tools", "finance": "tools", "creator": "tools",
	"knowledge": "memory",
	"connect":   "integration", "integrations": "integration", "platform": "integration",
	"ai": "agi", "agent": "agi", "agents": "agi",
	"runtime": "dev", "development": "dev", "client": "dev",
	"interface": "ui", "desktop": "ui",
	"chat": "session",
	"life": "fun", "ads": "fun",
	"providers": "model",
	"skills":    "skill",
	"other":     "",
}

func canonicalCategory(raw string) string {
	c := strings.ToLower(strings.TrimSpace(raw))
	if mapped, ok := categoryAliases[c]; ok {
		return mapped
	}
	return c
}

// CatalogFetcher 解析 awesome-dsh-plugin plugins.json 与 DSH format-1 index.json
type CatalogFetcher struct{}

func (f *CatalogFetcher) Fetch(ctx context.Context, src *model.Source, client *http.Client) (*FetchResult, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, src.URL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "BlazeHub-Sync/1.0")
	if src.Token != "" {
		req.Header.Set("Authorization", "Bearer "+src.Token)
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 200<<20)) // 200MB 上限
	if err != nil {
		return nil, err
	}

	var root map[string]any
	if err := json.Unmarshal(data, &root); err != nil {
		return nil, fmt.Errorf("JSON 解析失败: %w", err)
	}

	// 判断格式：plugins.json (顶层 plugins 数组) vs format-1 index.json
	titleMap := parseLocalized(root["title"])
	meta := map[string]any{}
	if m, ok := root["metadata"].(map[string]any); ok {
		meta = m
	}
	categoriesMap := map[string]any{}
	if c, ok := root["categories"].(map[string]any); ok {
		categoriesMap = c
	} else if c, ok := meta["categories"].(map[string]any); ok {
		categoriesMap = c
	}
	_ = categoriesMap

	res := &FetchResult{Items: []NormalizedPlugin{}}
	rawPlugins, _ := root["plugins"]
	switch arr := rawPlugins.(type) {
	case []any:
		for _, item := range arr {
			m, ok := item.(map[string]any)
			if !ok {
				res.Skipped++
				continue
			}
			p := parseCatalogItem(m, titleMap)
			if p.Key == "" {
				res.Skipped++
				continue
			}
			res.Items = append(res.Items, p)
		}
	case map[string]any:
		// format-1 index.json plugins 可能是 map[name]def
		for name, item := range arr {
			m, ok := item.(map[string]any)
			if !ok {
				res.Skipped++
				continue
			}
			if _, has := m["name"]; !has {
				m["name"] = name
			}
			p := parseCatalogItem(m, titleMap)
			if p.Key == "" {
				res.Skipped++
				continue
			}
			res.Items = append(res.Items, p)
		}
	default:
		return nil, fmt.Errorf("未识别的 catalog 结构：缺少 plugins 数组/对象")
	}
	res.Fetched = len(res.Items)
	return res, nil
}

func parseCatalogItem(m map[string]any, fallbackTitle map[string]string) NormalizedPlugin {
	name := safeGetString(m, "name", "id", "plugin")
	owner := safeGetString(m, "owner", "author")
	repoURL := safeGetString(m, "url", "repo", "repo_url")
	if repoURL == "" {
		// format-1 的 repository 是对象：{ "url": "...", "directory": "..." }
		switch r := m["repository"].(type) {
		case string:
			repoURL = r
		case map[string]any:
			repoURL = safeGetString(r, "url", "html_url")
		}
	}
	npm := safeGetString(m, "npm", "package")
	// 有些条目 npm 是对象
	if np, ok := m["npm"].(map[string]any); ok {
		npm = safeGetString(np, "name", "package")
	}
	version := safeGetString(m, "version", "latest")
	pageURL := safeGetString(m, "page", "page_url")
	homepage := safeGetString(m, "homepage", "home")

	descMap := parseLocalized(m["description"])
	if len(descMap) == 0 {
		descMap = parseLocalized(m["desc"])
	}
	descZh, descEn := pickLocalized(descMap, "", "")

	titleMap := parseLocalized(m["title"])
	if len(titleMap) == 0 {
		if fallbackTitle != nil && name == "" {
			titleMap = fallbackTitle
		}
	}
	titleZh, titleEn := pickLocalized(titleMap, name, name)

	meta, _ := m["metadata"].(map[string]any)
	category := safeGetString(m, "category")
	if category == "" && meta != nil {
		category = safeGetString(meta, "category")
	}
	if category == "" {
		if cats := toStringSlice(m["categories"]); len(cats) > 0 {
			category = cats[0]
		}
	}
	category = canonicalCategory(category)

	tags := toStringSlice(m["tags"])
	if meta != nil {
		if kw := toStringSlice(meta["keywords"]); len(kw) > 0 {
			tags = append(tags, kw...)
		}
	}

	// format-1 版本数组：取第一条（约定按 SemVer 降序），同时提取 npm / commit 与发布时间
	var repoRef, npmCandidate, dshRange string
	var releasedFromVersion *time.Time
	if vs, ok := m["versions"].([]any); ok {
		for _, raw := range vs {
			vm, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			v := safeGetString(vm, "version")
			if v == "" {
				continue
			}
			if version == "" {
				version = v
			}
			if releasedFromVersion == nil {
				if ts, ok := vm["publishTimestamp"].(float64); ok && ts > 0 {
					t := time.Unix(int64(ts), 0)
					releasedFromVersion = &t
				}
			}
			if em, ok := vm["engines"].(map[string]any); ok && dshRange == "" {
				if dr, ok := em["dsh"].(string); ok && strings.TrimSpace(dr) != "" {
					dshRange = strings.TrimSpace(dr)
				}
			}
			if sm, ok := vm["source"].(map[string]any); ok {
				switch strings.ToLower(safeGetString(sm, "type")) {
				case "npm":
					if npmCandidate == "" && npm == "" {
						npmCandidate = name
					}
				case "git":
					if repoRef == "" {
						repoRef = safeGetString(sm, "commit", "ref")
					}
					if repoURL == "" {
						repoURL = safeGetString(sm, "url")
					}
				}
			}
			break
		}
	}
	if npm == "" && npmCandidate != "" {
		npm = npmCandidate
	}

	stars := safeGetInt(m, "stars", "stargazers_count")
	downloads := int64(safeGetInt(m, "downloads"))
	if meta != nil {
		if sk, ok := meta["sortKeys"].(map[string]any); ok {
			if stars == 0 {
				stars = safeGetInt(sk, "stars", "github-stars")
			}
			if downloads == 0 {
				downloads = int64(safeGetInt(sk, "downloads", "downloads-week", "downloadsWeek", "weekly-downloads"))
			}
		}
	}

	var released *time.Time
	for _, k := range []string{"released", "updated", "added", "released_at", "published"} {
		if s := safeGetString(m, k); s != "" {
			if t, e := time.Parse(time.RFC3339, s); e == nil {
				released = &t
				break
			}
			if t, e := time.Parse("2006-01-02", s); e == nil {
				released = &t
				break
			}
		}
	}
	if released == nil && releasedFromVersion != nil {
		released = releasedFromVersion
	}
	return NormalizedPlugin{
		Key:  normalizeKey(repoURL, npm, name, owner),
		Name: name, Owner: owner,
		Title: titleZh, TitleEn: titleEn,
		Description: descZh, DescriptionEn: descEn,
		Category:   category,
		Categories: toStringSlice(m["categories"]),
		Tags:       tags,
		RepoURL:    repoURL, PageURL: pageURL, Homepage: homepage,
		NPM: npm, Version: version, RepoRef: repoRef,
		IconURL:      safeGetString(m, "icon", "icon_url", "logo"),
		Screenshots:  toStringSlice(m["screenshots"]),
		Capabilities: toStringSlice(m["capabilities"]),
		InstallHint:  safeGetString(m, "install", "install_hint"),
		Stars:        stars,
		Downloads:    downloads,
		ReleasedAt:   released,
		IsPre:        strings.Contains(strings.ToLower(version), "beta") || strings.Contains(strings.ToLower(version), "rc") || strings.Contains(strings.ToLower(version), "alpha"),
		DSHRange:     dshRange,
	}
}
