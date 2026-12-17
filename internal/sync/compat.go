package sync

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"blazehub/internal/artifact"
	"blazehub/internal/compat"
	"blazehub/internal/store"
)

// 后台补全插件兼容元数据（engines.dsh / peerDependencies 中的 DSH 版本要求）：
//   - 有 npm 包名：读取 npm registry 的 latest 清单（最接近实际安装的版本）
//   - 只有 GitHub 仓库：读取仓库 HEAD 的 package.json
//
// 结果写回 plugins 表并增量刷新兼容缓存，无需整表重建。

type pkgManifest struct {
	Version          string         `json:"version"`
	Engines          map[string]any `json:"engines"`
	PeerDependencies map[string]any `json:"peerDependencies"`
}

type compatJob struct {
	cand store.CompatCandidate
	url  string
}

func compatNPMBase() string {
	base := strings.TrimSpace(os.Getenv("BLAZEHUB_NPM_REGISTRY"))
	if base == "" {
		base = "https://registry.npmjs.org"
	}
	return strings.TrimRight(base, "/")
}

// npmLatestURL 拼接 npm 包 latest 清单地址（scoped 包的 / 需转义为 %2f）
func npmLatestURL(pkg string) string {
	pkg = strings.TrimSpace(pkg)
	pkg = strings.ReplaceAll(pkg, "/", "%2f")
	return compatNPMBase() + "/" + pkg + "/latest"
}

// githubRepoFrom 从 repo_url 或 key（owner/repo）解析 GitHub 仓库
func githubRepoFrom(repoURL, key string) (owner, repo string) {
	tryParse := func(raw string) (string, string) {
		raw = strings.TrimSpace(raw)
		if idx := strings.Index(raw, "github.com/"); idx >= 0 {
			raw = raw[idx+len("github.com/"):]
		} else if idx := strings.Index(raw, "github.com:"); idx >= 0 {
			raw = raw[idx+len("github.com:"):]
		} else {
			return "", ""
		}
		if i := strings.IndexAny(raw, "?#"); i >= 0 {
			raw = raw[:i]
		}
		raw = strings.TrimSuffix(raw, ".git")
		raw = strings.Trim(raw, "/")
		parts := strings.Split(raw, "/")
		if len(parts) < 2 || parts[0] == "" || parts[1] == "" {
			return "", ""
		}
		return parts[0], parts[1]
	}
	if o, r := tryParse(repoURL); o != "" {
		return o, r
	}
	k := strings.TrimSpace(key)
	if strings.Count(k, "/") == 1 && !strings.HasPrefix(k, "local:") {
		return tryParse("github.com/" + k)
	}
	return "", ""
}

func fetchManifest(ctx context.Context, client *http.Client, rawURL string) (compat.Requirement, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return compat.Requirement{}, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "blazehub-compat/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return compat.Requirement{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return compat.Requirement{}, fmt.Errorf("http status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return compat.Requirement{}, err
	}
	var m pkgManifest
	if err := json.Unmarshal(body, &m); err != nil {
		return compat.Requirement{}, err
	}
	return compat.RequirementFromManifest(m.Engines, m.PeerDependencies, m.Version), nil
}

// enrichItems 并发抓取清单并写回兼容元数据，返回成功写入的条数
func (e *Engine) enrichItems(ctx context.Context, client *http.Client, src string, items []compatJob) int {
	if len(items) == 0 {
		return 0
	}
	const workers = 12
	sem := make(chan struct{}, workers)
	var wg sync.WaitGroup
	var mu sync.Mutex
	done := 0
	for _, it := range items {
		it := it
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			cctx, cancel := context.WithTimeout(ctx, 6*time.Second)
			defer cancel()
			req, err := fetchManifest(cctx, client, it.url)
			if err != nil {
				// 失败也记录 compat_at，避免同一插件被反复重试；保留已有要求不变
				_ = e.store.UpdatePluginCompat(it.cand.ID, "", nil, "", src)
				return
			}
			if err := e.store.UpdatePluginCompat(it.cand.ID, req.DSHRange, req.PeerRanges, req.Version, src); err != nil {
				log.Printf("[compat] 写入兼容元数据失败 id=%d: %v", it.cand.ID, err)
				return
			}
			mu.Lock()
			done++
			mu.Unlock()
		}()
	}
	wg.Wait()
	return done
}

// EnrichCompatOnce 执行一轮兼容元数据补全：npm latest 清单 + GitHub package.json
func (e *Engine) EnrichCompatOnce(ctx context.Context, npmLimit, ghLimit int) (npmDone, ghDone int, err error) {
	client := artifact.HTTPClient()

	if npmLimit > 0 {
		cands, qerr := e.store.NPMCompatCandidates(npmLimit)
		if qerr != nil {
			err = qerr
		} else {
			seen := map[string]bool{}
			jobs := make([]compatJob, 0, len(cands))
			for _, c := range cands {
				u := npmLatestURL(c.NPM)
				if seen[u] {
					continue
				}
				seen[u] = true
				jobs = append(jobs, compatJob{cand: c, url: u})
			}
			npmDone = e.enrichItems(ctx, client, "npm", jobs)
		}
	}
	if ghLimit > 0 {
		cands, qerr := e.store.GitHubCompatCandidates(ghLimit)
		if qerr != nil {
			if err == nil {
				err = qerr
			}
		} else {
			seen := map[string]bool{}
			jobs := make([]compatJob, 0, len(cands))
			for _, c := range cands {
				owner, repo := githubRepoFrom(c.RepoURL, c.PlugKey)
				if owner == "" {
					// 无法解析仓库地址也写 compat_at，避免反复成为候选
					_ = e.store.UpdatePluginCompat(c.ID, "", nil, "", "github")
					continue
				}
				u := "https://raw.githubusercontent.com/" + owner + "/" + repo + "/HEAD/package.json"
				if seen[u] {
					continue
				}
				seen[u] = true
				jobs = append(jobs, compatJob{cand: c, url: u})
			}
			ghDone = e.enrichItems(ctx, client, "github", jobs)
		}
	}
	return npmDone, ghDone, err
}

// StartCompatEnricher 后台周期补全兼容元数据
func (e *Engine) StartCompatEnricher(ctx context.Context) {
	if strings.TrimSpace(os.Getenv("BLAZEHUB_COMPAT_ENRICH")) == "0" {
		return
	}
	go func() {
		// 启动后稍等，避开启动时全量同步的数据库写入高峰
		select {
		case <-ctx.Done():
			return
		case <-time.After(20 * time.Second):
		}
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				npm, gh, err := e.EnrichCompatOnce(context.Background(), 150, 150)
				if err != nil {
					log.Printf("[compat] 兼容元数据补全查询失败: %v", err)
				}
				if npm > 0 || gh > 0 {
					log.Printf("[compat] 本轮补全：npm %d 个，github %d 个", npm, gh)
				}
			}
		}
	}()
}
