package source

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"blazehub/internal/model"
)

// GitHubFetcher 通过 GitHub Search API 抓取 topic:dsh-plugin 仓库
type GitHubFetcher struct{}

type ghRepo struct {
	Name            string   `json:"name"`
	FullName        string   `json:"full_name"`
	HTMLURL         string   `json:"html_url"`
	Homepage        string   `json:"homepage"`
	Description     string   `json:"description"`
	StargazersCount int      `json:"stargazers_count"`
	PushedAt        string   `json:"pushed_at"`
	CreatedAt       string   `json:"created_at"`
	Topics          []string `json:"topics"`
	DefaultBranch   string   `json:"default_branch"`
	Owner           struct {
		Login string `json:"login"`
	} `json:"owner"`
}

func (f *GitHubFetcher) Fetch(ctx context.Context, src *model.Source, client *http.Client) (*FetchResult, error) {
	token := strings.TrimSpace(src.Token)
	if token == "" {
		token = strings.TrimSpace(getEnvToken())
	}
	if token == "" {
		return nil, fmt.Errorf("GitHub 源需要 Token（数据源.token 或 GITHUB_TOKEN 环境变量）")
	}

	res := &FetchResult{Items: []NormalizedPlugin{}}
	perPage := 100
	// GitHub Search 上限 1000 条；按 pushed 排序取最新，配合主题足够
	for page := 1; page <= 10; page++ {
		q := url.QueryEscape("topic:dsh-plugin")
		u := fmt.Sprintf("https://api.github.com/search/repositories?q=%s&sort=updated&order=desc&per_page=%d&page=%d", q, perPage, page)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Accept", "application/vnd.github+json")
		req.Header.Set("User-Agent", "BlazeHub-Sync/1.0")
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		if resp.StatusCode == 403 || resp.StatusCode == 429 {
			resp.Body.Close()
			res.ErrMsg = "GitHub API 限流，已保留已抓取部分"
			break
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
			resp.Body.Close()
			return nil, fmt.Errorf("GitHub HTTP %d: %s", resp.StatusCode, string(b))
		}
		var payload struct {
			TotalCount int      `json:"total_count"`
			Items      []ghRepo `json:"items"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
			resp.Body.Close()
			return nil, err
		}
		resp.Body.Close()

		for _, r := range payload.Items {
			owner := r.Owner.Login
			if owner == "" && strings.Contains(r.FullName, "/") {
				parts := strings.SplitN(r.FullName, "/", 2)
				owner = parts[0]
			}
			key := normalizeKey(r.HTMLURL, "", r.Name, owner)
			if key == "" {
				res.Skipped++
				continue
			}
			var released *time.Time
			if t, e := time.Parse(time.RFC3339, r.PushedAt); e == nil {
				released = &t
			}
			cat := CategoryFromTopics(r.Topics)
			res.Items = append(res.Items, NormalizedPlugin{
				Key: key, Name: r.Name, Owner: owner,
				Title: r.Name, TitleEn: r.Name,
				Description: r.Description, DescriptionEn: r.Description,
				Category: cat, Tags: r.Topics,
				RepoURL: r.HTMLURL, Homepage: r.Homepage,
				RepoRef:     r.DefaultBranch,
				Stars:       r.StargazersCount,
				ReleasedAt:  released,
				IconURL:     fmt.Sprintf("https://raw.githubusercontent.com/%s/%s/%s/assets/icon.png", owner, r.Name, r.DefaultBranch),
				InstallHint: "dsh plugin --profile web add github:" + r.FullName,
			})
		}
		if len(payload.Items) < perPage || page*perPage >= payload.TotalCount {
			break
		}
		select {
		case <-ctx.Done():
			return res, ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
	}
	res.Fetched = len(res.Items)
	return res, nil
}

func CategoryFromTopics(topics []string) string {
	for _, t := range topics {
		switch strings.ToLower(t) {
		case "theme", "dsh-category-theme":
			return "theme"
		case "memory", "dsh-category-memory":
			return "memory"
		case "security", "dsh-category-security":
			return "security"
		case "voice", "audio", "dsh-category-voice":
			return "voice"
		case "browser", "web", "dsh-category-browser":
			return "browser"
		case "tool", "tools", "dsh-category-tool":
			return "tools"
		}
	}
	return ""
}

func getEnvToken() string {
	// 延迟读取，避免包级初始化过早
	return envLookup("GITHUB_TOKEN")
}

var _ = strconv.Itoa
