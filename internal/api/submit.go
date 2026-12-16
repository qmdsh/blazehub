package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"blazehub/internal/artifact"
	"blazehub/internal/model"
	"blazehub/internal/source"
	"blazehub/internal/store"
)

type submitRequest struct {
	URL string `json:"url"`
}

type submitResult struct {
	Key      string `json:"key"`
	Title    string `json:"title"`
	Version  string `json:"version"`
	Existing bool   `json:"existing"`
	Message  string `json:"message"`
}

type submitError struct {
	code int
	msg  string
}

func (e *submitError) Error() string { return e.msg }

// POST /api/submit  { "url": "https://github.com/owner/repo" }
// 填写 GitHub 地址即可收录：读取仓库信息 + package.json，写入本站库并后台镜像制品。
func (a *API) submit(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	var req submitRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		jsonErr(w, 400, "请求格式错误")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 35*time.Second)
	defer cancel()

	res, err := a.submitPlugin(ctx, req.URL, clientIP(r))
	if err != nil {
		code := 400
		var se *submitError
		if errors.As(err, &se) {
			code = se.code
		}
		jsonErr(w, code, err.Error())
		return
	}
	status := http.StatusCreated
	if res.Existing {
		status = http.StatusOK
	}
	jsonOut(w, status, res)
}

func (a *API) submitPlugin(ctx context.Context, rawURL, ip string) (*submitResult, error) {
	owner, repo, err := parseGitHubRepo(rawURL)
	if err != nil {
		return nil, &submitError{http.StatusBadRequest, err.Error()}
	}

	client := artifact.HTTPClient()
	token := a.githubToken()
	info, err := fetchRepoInfo(ctx, client, token, owner, repo)
	if err != nil {
		return nil, err
	}
	key := strings.ToLower(owner + "/" + info.Name)

	// 已存在：只补充手动数据源标签并提示
	if existing, e := a.store.GetPluginByKey(key); e == nil {
		_ = a.store.AddSourceLink(existing.ID, a.holder.Current().ManualSourceName())
		a.recordSubmission(info.HTMLURL, key, owner, repo, "existing", "插件已存在，补充来源标签", ip)
		return &submitResult{Key: key, Title: existing.Title, Existing: true, Message: "该插件已收录，已为你打开详情页"}, nil
	}

	// 读取 package.json（best-effort）
	pkg := fetchPackageJSON(ctx, client, token, owner, info.Name, info.DefaultBranch)

	npmName := strings.TrimSpace(strField(pkg, "name"))
	if !validNPMName(npmName) {
		npmName = ""
	}
	desc := strings.TrimSpace(info.Description)
	if desc == "" {
		desc = strings.TrimSpace(strField(pkg, "description"))
	}
	tags := append([]string{}, info.Topics...)
	for _, k := range strSlice(pkg["keywords"]) {
		tags = appendUniqueFold(tags, k)
	}
	category := source.CategoryFromTopics(tags)

	// 版本：package.json 的 version 优先；没有则锁定最新 commit（短 sha 当版本号）
	version := strings.TrimSpace(strField(pkg, "version"))
	ref := strings.TrimSpace(info.DefaultBranch)
	if ref == "" {
		ref = "HEAD"
	}
	released := parseRFC3339(info.PushedAt)
	if version == "" {
		if sha, ct := fetchLatestCommit(ctx, client, token, owner, info.Name, info.DefaultBranch); sha != "" {
			version = sha[:7]
			ref = sha
			if !ct.IsZero() {
				released = &ct
			}
		} else {
			version = "0.0.0"
		}
	}

	// 图标：package.json 的 icon 字段，否则探测常见路径
	iconURL := ""
	if ic := strings.TrimSpace(strField(pkg, "icon")); ic != "" {
		if strings.HasPrefix(ic, "http://") || strings.HasPrefix(ic, "https://") {
			iconURL = ic
		} else {
			iconURL = rawGHURL(owner, info.Name, info.DefaultBranch, strings.TrimPrefix(ic, "./"))
		}
	}
	if iconURL == "" {
		for _, cand := range []string{"assets/icon.png", "icon.png", "logo.png"} {
			u := rawGHURL(owner, info.Name, info.DefaultBranch, cand)
			if probeImage(ctx, client, u) {
				iconURL = u
				break
			}
		}
	}

	cfg := a.holder.Current()
	p := &model.Plugin{
		Key: key, Name: info.Name, Owner: owner,
		Title: info.Name, TitleEn: info.Name,
		Description: desc, DescriptionEn: desc,
		Category: category, Categories: "[]",
		Tags:    store.JSONArray(tags),
		RepoURL: info.HTMLURL, Homepage: info.Homepage,
		NPM: npmName, IconURL: iconURL,
		Screenshots: "[]", Capabilities: "[]",
		InstallHint: "dsh plugin --profile web add github:" + owner + "/" + info.Name,
		SourceIDs:   "[]",
		Stars:       info.StargazersCount,
		Published:   !cfg.IsHidden(key),
		Featured:    cfg.IsFeatured(key),
		SyncedAt:    time.Now(),
	}
	if ov, ok := cfg.OverrideFor(key); ok {
		if ov.Title != "" {
			p.Title = ov.Title
		}
		if ov.TitleEn != "" {
			p.TitleEn = ov.TitleEn
		}
		if ov.Description != "" {
			p.Description = ov.Description
		}
		if ov.DescriptionEn != "" {
			p.DescriptionEn = ov.DescriptionEn
		}
		if ov.Category != "" {
			p.Category = ov.Category
		}
	}

	id, _, err := a.store.UpsertPlugin(p, 0)
	if err != nil {
		return nil, &submitError{http.StatusInternalServerError, "写入插件失败: " + err.Error()}
	}
	v := &model.Version{
		PluginID: id, Version: version, RepoRef: ref, NPM: npmName,
		SourceURL: info.HTMLURL, ReleasedAt: released,
	}
	vid, err := a.store.UpsertVersion(v)
	if err != nil {
		return nil, &submitError{http.StatusInternalServerError, "写入版本失败: " + err.Error()}
	}
	_ = a.store.SetVersionInstallSpec(vid, artifact.InstallSpec(cfg.BaseURL, id, vid, version))
	_ = a.store.AddSourceLink(id, cfg.ManualSourceName())
	a.recordSubmission(info.HTMLURL, key, owner, info.Name, "created", "已收录，版本 "+version, ip)

	// 后台镜像制品（下载 npm tarball / GitHub 归档到本地），完成后详情页即可一键安装
	go func(pid, vid int64) {
		ctx2, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		if err := a.eng.MirrorVersion(ctx2, pid, vid); err != nil {
			log.Printf("[submit] 制品镜像失败 %s: %v", key, err)
		}
	}(id, vid)

	return &submitResult{Key: key, Title: p.Title, Version: version, Message: "已收录，正在后台镜像制品"}, nil
}

func (a *API) recordSubmission(repoURL, key, owner, repo, status, msg, ip string) {
	_ = a.store.InsertSubmission(&model.Submission{
		RepoURL: repoURL, PluginKey: key, Owner: owner, RepoName: repo,
		Status: status, Message: msg, ClientIP: ip,
	})
}

// ---------- 参数解析 ----------

var (
	ghNameRe  = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)
	npmNameRe = regexp.MustCompile(`^(@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*$`)
)

// parseGitHubRepo 接受多种写法：完整 URL / github.com/owner/repo / owner/repo / git@github.com:owner/repo.git
func parseGitHubRepo(raw string) (string, string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", "", errors.New("请输入 GitHub 仓库地址")
	}
	if strings.HasPrefix(s, "git@github.com:") {
		s = "https://github.com/" + strings.TrimPrefix(s, "git@github.com:")
	}
	if !strings.Contains(s, "://") {
		trimmed := strings.Trim(s, "/")
		if strings.Count(trimmed, "/") == 1 && !strings.Contains(strings.ToLower(trimmed), "github.com") {
			// 支持 owner/repo 简写
			s = "https://github.com/" + trimmed
		} else {
			s = "https://" + s
		}
	}
	u, err := url.Parse(s)
	if err != nil {
		return "", "", errors.New("仓库地址格式不正确")
	}
	host := strings.ToLower(u.Hostname())
	if host != "github.com" && host != "www.github.com" {
		return "", "", errors.New("只支持 GitHub 仓库地址，例如 https://github.com/owner/repo")
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) < 2 || parts[0] == "" || parts[1] == "" {
		return "", "", errors.New("地址缺少仓库名，应类似 https://github.com/owner/repo")
	}
	owner := parts[0]
	repo := strings.TrimSuffix(parts[1], ".git")
	if !ghNameRe.MatchString(owner) || !ghNameRe.MatchString(repo) || repo == "." || repo == ".." {
		return "", "", errors.New("仓库 owner 或名称不合法")
	}
	return owner, repo, nil
}

func validNPMName(s string) bool {
	if s == "" || len(s) > 214 || !npmNameRe.MatchString(strings.ToLower(s)) {
		return false
	}
	return true
}

func (a *API) githubToken() string {
	for _, s := range a.holder.Current().Sources {
		if strings.EqualFold(s.Type, "github") && strings.TrimSpace(s.Token) != "" {
			return strings.TrimSpace(s.Token)
		}
	}
	return strings.TrimSpace(os.Getenv("GITHUB_TOKEN"))
}

func clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		if i := strings.IndexByte(xff, ','); i > 0 {
			return strings.TrimSpace(xff[:i])
		}
		return strings.TrimSpace(xff)
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// ---------- GitHub 抓取 ----------

type ghRepoInfo struct {
	Name            string   `json:"name"`
	FullName        string   `json:"full_name"`
	HTMLURL         string   `json:"html_url"`
	Description     string   `json:"description"`
	Homepage        string   `json:"homepage"`
	DefaultBranch   string   `json:"default_branch"`
	PushedAt        string   `json:"pushed_at"`
	Topics          []string `json:"topics"`
	StargazersCount int      `json:"stargazers_count"`
	Owner           struct {
		Login string `json:"login"`
	} `json:"owner"`
}

func setGHHeaders(req *http.Request, token string) {
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "BlazeHub-Submit/1.0")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
}

func fetchRepoInfo(ctx context.Context, client *http.Client, token, owner, repo string) (*ghRepoInfo, error) {
	u := fmt.Sprintf("https://api.github.com/repos/%s/%s", url.PathEscape(owner), url.PathEscape(repo))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, &submitError{http.StatusBadRequest, "仓库地址不合法"}
	}
	setGHHeaders(req, token)
	resp, err := client.Do(req)
	if err != nil {
		return nil, &submitError{http.StatusBadGateway, "无法连接 GitHub，请稍后重试"}
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusNotFound:
		return nil, &submitError{http.StatusNotFound, "GitHub 仓库不存在（或为私有仓库）"}
	case resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests:
		return nil, &submitError{http.StatusTooManyRequests, "GitHub API 请求过于频繁，请稍后再试"}
	case resp.StatusCode < 200 || resp.StatusCode >= 300:
		return nil, &submitError{http.StatusBadGateway, fmt.Sprintf("GitHub 返回 HTTP %d", resp.StatusCode)}
	}
	var info ghRepoInfo
	if err := json.NewDecoder(io.LimitReader(resp.Body, 512<<10)).Decode(&info); err != nil {
		return nil, &submitError{http.StatusBadGateway, "解析 GitHub 响应失败"}
	}
	if info.Owner.Login == "" {
		info.Owner.Login = owner
	}
	if info.Name == "" {
		info.Name = repo
	}
	if info.HTMLURL == "" {
		info.HTMLURL = "https://github.com/" + owner + "/" + repo
	}
	if info.DefaultBranch == "" {
		info.DefaultBranch = "main"
	}
	return &info, nil
}

func fetchPackageJSON(ctx context.Context, client *http.Client, token, owner, repo, branch string) map[string]any {
	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(cctx, http.MethodGet, rawGHURL(owner, repo, branch, "package.json"), nil)
	if err != nil {
		return nil
	}
	req.Header.Set("User-Agent", "BlazeHub-Submit/1.0")
	if token != "" {
		// raw.githubusercontent 对公开仓库无需 token，这里不加 Authorization 避免 404
		_ = token
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	var m map[string]any
	if err := json.NewDecoder(io.LimitReader(resp.Body, 512<<10)).Decode(&m); err != nil {
		return nil
	}
	return m
}

func fetchLatestCommit(ctx context.Context, client *http.Client, token, owner, repo, branch string) (string, time.Time) {
	if branch == "" {
		branch = "main"
	}
	u := fmt.Sprintf("https://api.github.com/repos/%s/%s/commits/%s", url.PathEscape(owner), url.PathEscape(repo), url.PathEscape(branch))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return "", time.Time{}
	}
	setGHHeaders(req, token)
	resp, err := client.Do(req)
	if err != nil {
		return "", time.Time{}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", time.Time{}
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
		return "", time.Time{}
	}
	t, _ := time.Parse(time.RFC3339, out.Commit.Committer.Date)
	if len(out.SHA) >= 7 {
		return out.SHA, t
	}
	return "", time.Time{}
}

func probeImage(parent context.Context, client *http.Client, u string) bool {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, u, nil)
	if err != nil {
		return false
	}
	req.Header.Set("User-Agent", "BlazeHub-Submit/1.0")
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

func rawGHURL(owner, repo, branch, file string) string {
	if branch == "" {
		branch = "main"
	}
	return fmt.Sprintf("https://raw.githubusercontent.com/%s/%s/%s/%s",
		url.PathEscape(owner), url.PathEscape(repo), escapeBranch(branch), strings.TrimPrefix(file, "/"))
}

// escapeBranch 保留分支名里的 /（feature/x 这类分支 raw 地址按路径解析）
func escapeBranch(b string) string {
	parts := strings.Split(b, "/")
	for i := range parts {
		parts[i] = url.PathEscape(parts[i])
	}
	return strings.Join(parts, "/")
}

// ---------- 小工具 ----------

func strField(m map[string]any, k string) string {
	if m == nil {
		return ""
	}
	if s, ok := m[k].(string); ok {
		return s
	}
	return ""
}

func strSlice(v any) []string {
	switch x := v.(type) {
	case []any:
		out := make([]string, 0, len(x))
		for _, it := range x {
			if s, ok := it.(string); ok && strings.TrimSpace(s) != "" {
				out = append(out, strings.TrimSpace(s))
			}
		}
		return out
	case string:
		if strings.TrimSpace(x) != "" {
			return []string{strings.TrimSpace(x)}
		}
	}
	return nil
}

func appendUniqueFold(list []string, v string) []string {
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

func parseRFC3339(s string) *time.Time {
	if s == "" {
		return nil
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return nil
	}
	return &t
}
