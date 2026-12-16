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
	repoURL := safeGetString(m, "url", "repo", "repository", "repo_url")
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
		titleMap = fallbackTitle
	}
	titleZh, titleEn := pickLocalized(titleMap, name, name)

	category := safeGetString(m, "category")
	if category == "" {
		if cats := toStringSlice(m["categories"]); len(cats) > 0 {
			category = cats[0]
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

	return NormalizedPlugin{
		Key:  normalizeKey(repoURL, npm, name, owner),
		Name: name, Owner: owner,
		Title: titleZh, TitleEn: titleEn,
		Description: descZh, DescriptionEn: descEn,
		Category:   category,
		Categories: toStringSlice(m["categories"]),
		Tags:       toStringSlice(m["tags"]),
		RepoURL:    repoURL, PageURL: pageURL, Homepage: homepage,
		NPM: npm, Version: version, RepoRef: "",
		IconURL:      safeGetString(m, "icon", "icon_url", "logo"),
		Screenshots:  toStringSlice(m["screenshots"]),
		Capabilities: toStringSlice(m["capabilities"]),
		InstallHint:  safeGetString(m, "install", "install_hint"),
		Stars:        safeGetInt(m, "stars", "stargazers_count"),
		Downloads:    int64(safeGetInt(m, "downloads")),
		ReleasedAt:   released,
		IsPre:        strings.Contains(strings.ToLower(version), "beta") || strings.Contains(strings.ToLower(version), "rc") || strings.Contains(strings.ToLower(version), "alpha"),
	}
}
