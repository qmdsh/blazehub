package source

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"blazehub/internal/compat"
	"blazehub/internal/model"
)

// GitHubOrgFetcher 同步 GitHub 组织（或用户）自研的 DSH 插件：
// 列出组织公开仓库 → 读取各仓库 HEAD 的 package.json → 只收录声明了 DSH 插件的仓库
// （package.json 含 dsh 字段、dsh 相关 peerDependencies，或 topics / keywords 含 dsh-plugin）；
// 非插件仓库（例如市场站点仓库本身）自动跳过。GitHub Token 可选，配置了会提高 API 配额。
type GitHubOrgFetcher struct{}

var (
	ghOwnerRe   = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$`)
	ghNpmNameRe = regexp.MustCompile(`^(@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*$`)
)

// ParseGitHubOwner 从数据源 url 解析 GitHub 组织/用户名：
// 支持 https://github.com/qmdsh、github.com/qmdsh、qmdsh（忽略末尾 / 与后续路径/参数）。
func ParseGitHubOwner(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", fmt.Errorf("GitHub 组织源缺少 url，应类似 https://github.com/qmdsh")
	}
	if strings.Contains(s, "://") {
		u, err := url.Parse(s)
		if err != nil {
			return "", fmt.Errorf("GitHub 组织地址不正确，应类似 https://github.com/qmdsh")
		}
		host := strings.ToLower(u.Hostname())
		if host != "github.com" && host != "www.github.com" {
			return "", fmt.Errorf("只支持 GitHub 组织地址，应类似 https://github.com/qmdsh")
		}
		s = strings.Trim(u.Path, "/")
	} else {
		s = strings.TrimPrefix(s, "github.com/")
		s = strings.TrimPrefix(s, "www.github.com/")
		s = strings.Trim(s, "/")
	}
	if i := strings.IndexByte(s, '/'); i >= 0 {
		s = s[:i]
	}
	if i := strings.IndexAny(s, "?#"); i >= 0 {
		s = s[:i]
	}
	if !ghOwnerRe.MatchString(s) {
		return "", fmt.Errorf("GitHub 组织地址不正确，应类似 https://github.com/qmdsh")
	}
	return s, nil
}

type ghOrgRepo struct {
	Name            string   `json:"name"`
	FullName        string   `json:"full_name"`
	HTMLURL         string   `json:"html_url"`
	Description     string   `json:"description"`
	Homepage        string   `json:"homepage"`
	StargazersCount int      `json:"stargazers_count"`
	Topics          []string `json:"topics"`
	DefaultBranch   string   `json:"default_branch"`
	PushedAt        string   `json:"pushed_at"`
	Fork            bool     `json:"fork"`
	Archived        bool     `json:"archived"`
	Disabled        bool     `json:"disabled"`
	Private         bool     `json:"private"`
	Owner           struct {
		Login string `json:"login"`
	} `json:"owner"`
}

func (f *GitHubOrgFetcher) Fetch(ctx context.Context, src *model.Source, client *http.Client) (*FetchResult, error) {
	org, err := ParseGitHubOwner(src.URL)
	if err != nil {
		return nil, err
	}
	token := strings.TrimSpace(src.Token)
	if token == "" {
		token = strings.TrimSpace(getEnvToken())
	}

	res := &FetchResult{Items: []NormalizedPlugin{}}
	repos, notice, err := listOrgRepos(ctx, client, token, org)
	if err != nil {
		return nil, err
	}
	res.ErrMsg = notice

	candidates := make([]ghOrgRepo, 0, len(repos))
	for _, r := range repos {
		if r.Fork || r.Disabled || r.Private || strings.TrimSpace(r.Name) == "" {
			res.Skipped++
			continue
		}
		candidates = append(candidates, r)
	}

	// 并发读取各仓库 package.json，结果按仓库顺序回填
	type repoOutcome struct {
		item *NormalizedPlugin
		err  error
	}
	outcomes := make([]repoOutcome, len(candidates))
	const workers = 6
	sem := make(chan struct{}, workers)
	var wg sync.WaitGroup
	for i := range candidates {
		i := i
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			item, err := buildOrgPlugin(ctx, client, token, org, candidates[i])
			outcomes[i] = repoOutcome{item: item, err: err}
		}()
	}
	wg.Wait()

	for _, o := range outcomes {
		if o.err != nil {
			// 网络类失败让整轮同步失败，保留已有插件与来源关联，避免误删
			return nil, o.err
		}
		if o.item == nil {
			res.Skipped++
			continue
		}
		res.Items = append(res.Items, *o.item)
	}
	res.Fetched = len(res.Items)
	return res, nil
}

// listOrgRepos 列出组织/用户的公开仓库（按最近推送排序，最多 10 页 1000 个）
func listOrgRepos(ctx context.Context, client *http.Client, token, owner string) ([]ghOrgRepo, string, error) {
	kind := "orgs"
	out := []ghOrgRepo{}
	for page := 1; page <= 10; {
		u := fmt.Sprintf("https://api.github.com/%s/%s/repos?per_page=100&page=%d&sort=pushed", kind, url.PathEscape(owner), page)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			return nil, "", err
		}
		req.Header.Set("Accept", "application/vnd.github+json")
		req.Header.Set("User-Agent", "BlazeHub-Sync/1.0")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		resp, err := client.Do(req)
		if err != nil {
			return nil, "", err
		}
		if resp.StatusCode == http.StatusNotFound && kind == "orgs" {
			// 不是组织则按普通用户重试
			resp.Body.Close()
			kind = "users"
			continue
		}
		if resp.StatusCode == http.StatusUnauthorized {
			b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
			resp.Body.Close()
			return nil, "", fmt.Errorf("GitHub Token 无效（HTTP 401）: %s", strings.TrimSpace(string(b)))
		}
		if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
			resp.Body.Close()
			return out, "GitHub API 限流，已保留已抓取部分", nil
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
			resp.Body.Close()
			return nil, "", fmt.Errorf("GitHub HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(b)))
		}
		var list []ghOrgRepo
		if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&list); err != nil {
			resp.Body.Close()
			return nil, "", err
		}
		resp.Body.Close()
		out = append(out, list...)
		page++
		if len(list) < 100 {
			break
		}
	}
	return out, "", nil
}

// buildOrgPlugin 读取单个仓库的 package.json，判定是否为 DSH 插件并组装统一条目
func buildOrgPlugin(ctx context.Context, client *http.Client, token, org string, r ghOrgRepo) (*NormalizedPlugin, error) {
	owner := strings.TrimSpace(r.Owner.Login)
	if owner == "" {
		owner = org
	}
	pkg, ok, err := fetchOrgPackageJSON(ctx, client, owner, r.Name)
	if err != nil {
		return nil, fmt.Errorf("读取 %s/%s package.json 失败: %w", owner, r.Name, err)
	}
	if !ok {
		return nil, nil // 无 package.json，不是可安装的插件包
	}
	topics := append([]string{}, r.Topics...)
	if !isDSHPluginManifest(pkg, topics) {
		return nil, nil
	}

	version := strings.TrimSpace(safeGetString(pkg, "version"))
	repoRef := strings.TrimSpace(r.DefaultBranch)
	if repoRef == "" {
		repoRef = "main"
	}
	var released *time.Time
	if t, e := time.Parse(time.RFC3339, r.PushedAt); e == nil {
		released = &t
	}
	if version == "" {
		// 没有版本号时锁定最新 commit，短 sha 作为版本号
		if sha, ct, e := fetchOrgLatestCommit(ctx, client, token, owner, r.Name, repoRef); e == nil && len(sha) >= 7 {
			version = sha[:7]
			repoRef = sha
			if !ct.IsZero() {
				released = &ct
			}
		} else {
			version = "0.0.0"
		}
	}

	desc := strings.TrimSpace(r.Description)
	if desc == "" {
		desc = strings.TrimSpace(safeGetString(pkg, "description"))
	}
	tags := append([]string{}, topics...)
	for _, k := range toStringSlice(pkg["keywords"]) {
		tags = appendUniqueFoldSlice(tags, k)
	}
	category := CategoryFromTopics(tags)

	npmName := strings.TrimSpace(safeGetString(pkg, "name"))
	if npmName != "" && (len(npmName) > 214 || !ghNpmNameRe.MatchString(strings.ToLower(npmName))) {
		npmName = ""
	}

	repoURL := strings.TrimSpace(r.HTMLURL)
	if repoURL == "" {
		repoURL = "https://github.com/" + owner + "/" + r.Name
	}
	key := normalizeKey(repoURL, "", r.Name, owner)

	iconURL := resolveOrgIcon(ctx, client, owner, r.Name, pkg)

	engines, _ := pkg["engines"].(map[string]any)
	peers, _ := pkg["peerDependencies"].(map[string]any)
	req := compat.RequirementFromManifest(engines, peers, version)
	if req.Version == "" {
		req.Version = version
	}

	hintName := strings.TrimSpace(r.FullName)
	if hintName == "" {
		hintName = owner + "/" + r.Name
	}
	title := strings.TrimSpace(safeGetString(pkg, "displayName"))
	if title == "" {
		title = r.Name
	}

	return &NormalizedPlugin{
		Key:           key,
		Name:          r.Name,
		Owner:         owner,
		Title:         title,
		TitleEn:       r.Name,
		Description:   desc,
		DescriptionEn: desc,
		Category:      category,
		Tags:          tags,
		RepoURL:       repoURL,
		Homepage:      strings.TrimSpace(r.Homepage),
		NPM:           npmName,
		Version:       version,
		RepoRef:       repoRef,
		IconURL:       iconURL,
		InstallHint:   "dsh plugin --profile web add github:" + hintName,
		Stars:         r.StargazersCount,
		ReleasedAt:    released,
		IsPre:         strings.Contains(strings.ToLower(version), "beta") || strings.Contains(strings.ToLower(version), "rc") || strings.Contains(strings.ToLower(version), "alpha"),
		DSHRange:      req.DSHRange,
		DSHPeerRanges: req.PeerRanges,
		CompatVer:     req.Version,
		CompatSrc:     "github",
	}, nil
}

// isDSHPluginManifest 判断仓库是否为 DSH 插件：package.json 含 dsh 字段、dsh 相关 peerDependencies，
// 或 topics / keywords 含 dsh-plugin。
func isDSHPluginManifest(pkg map[string]any, topics []string) bool {
	if pkg == nil {
		return false
	}
	if _, ok := pkg["dsh"]; ok {
		return true
	}
	for _, t := range topics {
		if strings.EqualFold(strings.TrimSpace(t), "dsh-plugin") {
			return true
		}
	}
	for _, k := range toStringSlice(pkg["keywords"]) {
		if strings.EqualFold(strings.TrimSpace(k), "dsh-plugin") {
			return true
		}
	}
	if peers, ok := pkg["peerDependencies"].(map[string]any); ok {
		for name := range peers {
			if name == "@deepseek-ai/dsh" || strings.HasPrefix(name, "@deepseek-ai/dsh-") {
				return true
			}
		}
	}
	return false
}

func orgRawURL(owner, repo, file string) string {
	return fmt.Sprintf("https://raw.githubusercontent.com/%s/%s/HEAD/%s",
		url.PathEscape(owner), url.PathEscape(repo), strings.TrimPrefix(file, "/"))
}

// fetchOrgPackageJSON 读取仓库 HEAD 的 package.json；404 表示仓库没有 package.json（返回 ok=false），
// 网络或 5xx 错误返回 err 让整轮同步失败重试。
func fetchOrgPackageJSON(ctx context.Context, client *http.Client, owner, repo string) (map[string]any, bool, error) {
	cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(cctx, http.MethodGet, orgRawURL(owner, repo, "package.json"), nil)
	if err != nil {
		return nil, false, err
	}
	req.Header.Set("User-Agent", "BlazeHub-Sync/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return nil, false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, false, nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, false, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var m map[string]any
	if err := json.NewDecoder(io.LimitReader(resp.Body, 512<<10)).Decode(&m); err != nil {
		return nil, false, nil // 非法 JSON 视为不是插件包
	}
	return m, true, nil
}

func fetchOrgLatestCommit(ctx context.Context, client *http.Client, token, owner, repo, branch string) (string, time.Time, error) {
	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	u := fmt.Sprintf("https://api.github.com/repos/%s/%s/commits/%s",
		url.PathEscape(owner), url.PathEscape(repo), url.PathEscape(branch))
	req, err := http.NewRequestWithContext(cctx, http.MethodGet, u, nil)
	if err != nil {
		return "", time.Time{}, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "BlazeHub-Sync/1.0")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", time.Time{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", time.Time{}, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var out struct {
		SHA    string `json:"sha"`
		Commit struct {
			Committer struct {
				Date string `json:"date"`
			} `json:"committer"`
		} `json:"commit"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 128<<10)).Decode(&out); err != nil {
		return "", time.Time{}, err
	}
	t, _ := time.Parse(time.RFC3339, out.Commit.Committer.Date)
	return out.SHA, t, nil
}

// resolveOrgIcon 读取 package.json 的 icon 字段，否则探测常见图标路径（不阻塞同步，最坏回退为空）
func resolveOrgIcon(ctx context.Context, client *http.Client, owner, repo string, pkg map[string]any) string {
	icon := strings.TrimSpace(safeGetString(pkg, "icon"))
	if icon != "" {
		if strings.HasPrefix(icon, "http://") || strings.HasPrefix(icon, "https://") {
			return icon
		}
		return orgRawURL(owner, repo, strings.TrimPrefix(icon, "./"))
	}
	for _, cand := range []string{"assets/icon.png", "icon.png", "assets/logo.png", "logo.png"} {
		u := orgRawURL(owner, repo, cand)
		if probeOrgImage(ctx, client, u) {
			return u
		}
	}
	return ""
}

func probeOrgImage(ctx context.Context, client *http.Client, u string) bool {
	cctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(cctx, http.MethodHead, u, nil)
	if err != nil {
		return false
	}
	req.Header.Set("User-Agent", "BlazeHub-Sync/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return false
	}
	ct := strings.ToLower(resp.Header.Get("Content-Type"))
	return ct == "" || strings.HasPrefix(ct, "image/")
}

func appendUniqueFoldSlice(list []string, v string) []string {
	v = strings.TrimSpace(v)
	if v == "" {
		return list
	}
	for _, x := range list {
		if strings.EqualFold(x, v) {
			return list
		}
	}
	return append(list, v)
}
