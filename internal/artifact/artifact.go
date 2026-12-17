package artifact

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"blazehub/internal/model"
)

// Mirrored 镜像结果
type Mirrored struct {
	LocalPath string
	Size      int64
	SHA256    string
	Version   string
	RepoRef   string
}

// Mirror 把制品下载到本地 data/artifacts/<key>/<version>.tgz
// 优先 npm registry tarball；否则 GitHub codeload 源码归档
func Mirror(ctx context.Context, client *http.Client, dataDir, key string, v *model.Version, baseURL string) (*Mirrored, error) {
	dir := filepath.Join(dataDir, "artifacts", safeKey(key))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}

	npmName := strings.TrimSpace(v.NPM)
	var (
		body        io.ReadCloser
		filename    string
		resolvedVer = v.Version
		repoRef     = v.RepoRef
		err         error
	)

	if npmName != "" {
		body, filename, resolvedVer, err = fetchNPMPackage(ctx, client, npmName, v.Version)
		if err != nil {
			// npm 失败则回退 GitHub；恢复原版本号，避免错误返回值覆盖成空串
			body = nil
			filename = ""
			resolvedVer = v.Version
		}
	}
	if body == nil {
		repo := extractRepo(v.SourceURL)
		if repo == "" {
			return nil, fmt.Errorf("无可用制品来源：npm=%q source=%q", npmName, v.SourceURL)
		}
		ref := v.RepoRef
		if ref == "" || ref == "HEAD" {
			ref = "HEAD"
		}
		body, filename, err = fetchGitHubArchive(ctx, client, repo, ref)
		if err != nil {
			return nil, err
		}
		resolvedVer = v.Version
		repoRef = ref
	}
	defer body.Close()

	// 写入临时文件并校验
	tmp, err := os.CreateTemp(dir, "dl-*.tgz.part")
	if err != nil {
		return nil, err
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)

	h := sha256.New()
	limited := io.LimitReader(body, 256<<20) // 256MB 上限
	written, err := io.Copy(io.MultiWriter(tmp, h), limited)
	if err != nil {
		tmp.Close()
		return nil, err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return nil, err
	}
	tmp.Close()
	if written == 0 {
		return nil, fmt.Errorf("下载内容为空")
	}
	if written >= 256<<20 {
		return nil, fmt.Errorf("制品超过 256MB 限制")
	}

	// 校验是 gzip/tar 归档
	if err := verifyArchive(tmpPath); err != nil {
		return nil, fmt.Errorf("制品不是有效归档: %w", err)
	}

	finalName := safeFile(resolvedVer) + ".tgz"
	finalPath := filepath.Join(dir, finalName)
	if err := os.Rename(tmpPath, finalPath); err != nil {
		return nil, err
	}

	sum := hex.EncodeToString(h.Sum(nil))
	rel := filepath.ToSlash(filepath.Join("artifacts", safeKey(key), finalName))
	_ = filename
	return &Mirrored{LocalPath: rel, Size: written, SHA256: sum, Version: resolvedVer, RepoRef: repoRef}, nil
}

// fetchNPMPackage 从 npm registry 获取指定版本 tarball
func fetchNPMPackage(ctx context.Context, client *http.Client, pkg, version string) (io.ReadCloser, string, string, error) {
	enc := url.PathEscape(pkg)
	if strings.HasPrefix(pkg, "@") {
		parts := strings.SplitN(strings.TrimPrefix(pkg, "@"), "/", 2)
		if len(parts) == 2 {
			enc = "@" + parts[0] + "%2f" + parts[1]
		}
	}
	metaURL := "https://registry.npmjs.org/" + enc
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, metaURL, nil)
	req.Header.Set("User-Agent", "BlazeHub-Mirror/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", "", err
	}
	if resp.StatusCode != 200 {
		resp.Body.Close()
		return nil, "", "", fmt.Errorf("npm meta HTTP %d", resp.StatusCode)
	}
	var meta struct {
		DistTags map[string]string `json:"dist-tags"`
		Versions map[string]struct {
			Dist struct {
				Tarball string `json:"tarball"`
				Shasum  string `json:"shasum"`
			} `json:"dist"`
		} `json:"versions"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&meta); err != nil {
		resp.Body.Close()
		return nil, "", "", err
	}
	resp.Body.Close()

	ver := version
	if ver == "" || strings.EqualFold(ver, "latest") {
		ver = meta.DistTags["latest"]
	}
	entry, ok := meta.Versions[ver]
	if !ok || entry.Dist.Tarball == "" {
		// 回退 latest
		ver = meta.DistTags["latest"]
		entry, ok = meta.Versions[ver]
		if !ok || entry.Dist.Tarball == "" {
			return nil, "", "", fmt.Errorf("npm 包 %s 无版本 %s", pkg, version)
		}
	}
	tarballURL := entry.Dist.Tarball
	if i := strings.Index(tarballURL, "://registry.npmjs.org/"); i >= 0 {
		tarballURL = "https://registry.npmmirror.com/" + tarballURL[i+len("://registry.npmjs.org/"):]
	}
	req2, _ := http.NewRequestWithContext(ctx, http.MethodGet, tarballURL, nil)
	req2.Header.Set("User-Agent", "BlazeHub-Mirror/1.0")
	resp2, err := client.Do(req2)
	if err != nil {
		return nil, "", "", err
	}
	if resp2.StatusCode != 200 {
		resp2.Body.Close()
		return nil, "", "", fmt.Errorf("npm tarball HTTP %d", resp2.StatusCode)
	}
	name := pkg + "-" + ver + ".tgz"
	return resp2.Body, name, ver, nil
}

// fetchGitHubArchive 下载 GitHub 源码归档（含 commit/tag 锁定）
func fetchGitHubArchive(ctx context.Context, client *http.Client, repo, ref string) (io.ReadCloser, string, error) {
	if ref == "" {
		ref = "HEAD"
	}
	u := fmt.Sprintf("https://codeload.github.com/%s/tar.gz/%s", repo, url.PathEscape(ref))
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	req.Header.Set("User-Agent", "BlazeHub-Mirror/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	// 国内网络失败时尝试 ghproxy
	if resp.StatusCode != 200 {
		resp.Body.Close()
		proxy := fmt.Sprintf("https://ghfast.top/%s", u)
		req2, _ := http.NewRequestWithContext(ctx, http.MethodGet, proxy, nil)
		resp2, err2 := client.Do(req2)
		if err2 != nil {
			return nil, "", err2
		}
		if resp2.StatusCode != 200 {
			resp2.Body.Close()
			return nil, "", fmt.Errorf("GitHub archive HTTP %d", resp2.StatusCode)
		}
		return resp2.Body, repo + "-" + ref + ".tar.gz", nil
	}
	return resp.Body, repo + "-" + ref + ".tar.gz", nil
}

func verifyArchive(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	n := 0
	for {
		_, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		n++
		if n > 20000 {
			break
		}
	}
	if n == 0 {
		return fmt.Errorf("归档内无文件")
	}
	return nil
}

func extractRepo(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	re := regexp.MustCompile(`github\.com[/:]([^/]+)/([^/\?#\.]+)`)
	if m := re.FindStringSubmatch(s); len(m) >= 3 {
		return m[1] + "/" + m[2]
	}
	return ""
}

func safeKey(k string) string {
	reg := regexp.MustCompile(`[^a-zA-Z0-9._-]+`)
	s := reg.ReplaceAllString(k, "_")
	if s == "" {
		s = "unknown"
	}
	if len(s) > 120 {
		s = s[:120]
	}
	return s
}

func safeFile(v string) string {
	reg := regexp.MustCompile(`[^a-zA-Z0-9._-]+`)
	s := reg.ReplaceAllString(v, "_")
	if s == "" {
		s = "v"
	}
	if len(s) > 80 {
		s = s[:80]
	}
	return s
}

// InstallSpec 生成本站安装 spec（指向本站制品 API，安装完全走本站）
func InstallSpec(baseURL string, pluginID int64, versionID int64, version string) string {
	return fmt.Sprintf("%s/api/artifacts/%d/download?profile=web", strings.TrimRight(baseURL, "/"), versionID)
}

// HTTPClient 带超时的客户端
func HTTPClient() *http.Client {
	return &http.Client{Timeout: 90 * time.Second}
}
