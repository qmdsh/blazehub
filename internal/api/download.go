package api

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"blazehub/internal/model"
)

// artifactDownload 直接把本地制品吐给客户端（安装走本站）
func (a *API) artifactDownload(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/api/artifacts/")
	parts := strings.Split(rest, "/")
	if len(parts) < 2 || parts[1] != "download" {
		http.Error(w, "bad path", 400)
		return
	}
	id, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		http.Error(w, "bad id", 400)
		return
	}
	v, err := a.store.VersionByID(id)
	if err != nil || !v.ArtifactOK || v.LocalPath == "" {
		http.Error(w, "该版本尚未镜像到本地，请稍后重试", 404)
		return
	}
	full := filepath.Join(a.holder.Current().DataDir, filepath.FromSlash(v.LocalPath))
	// 防目录穿越
	absData, _ := filepath.Abs(a.holder.Current().DataDir)
	absFull, _ := filepath.Abs(full)
	if !strings.HasPrefix(absFull, absData) {
		http.Error(w, "forbidden", 403)
		return
	}
	f, err := os.Open(absFull)
	if err != nil {
		http.Error(w, "artifact missing", 404)
		return
	}
	defer f.Close()
	st, _ := f.Stat()
	filename := fmt.Sprintf("blazehub-%d-%s.tgz", v.PluginID, safeFile(v.Version))
	w.Header().Set("Content-Type", "application/gzip")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	w.Header().Set("Content-Length", strconv.FormatInt(st.Size(), 10))
	if v.SHA256 != "" {
		w.Header().Set("X-Checksum-Sha256", v.SHA256)
	}
	w.Header().Set("X-Install-Spec", v.InstallSpec)
	_, _ = io.Copy(w, f)
}

// installScript 生成一键安装脚本；脚本本身和制品都由本站提供
func (a *API) installScript(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimPrefix(r.URL.Path, "/api/install/")
	key = strings.TrimSuffix(key, "/")
	if key == "" {
		http.Error(w, "missing key", 400)
		return
	}
	var p *model.Plugin
	var err error
	if id, e := strconv.ParseInt(key, 10, 64); e == nil {
		p, err = a.store.GetPlugin(id)
	} else {
		p, err = a.store.GetPluginByKey(key)
	}
	if err != nil {
		http.Error(w, "plugin not found", 404)
		return
	}
	profile := r.URL.Query().Get("profile")
	if profile == "" {
		profile = "web"
	}
	v, err := a.store.BestArtifact(p.ID)
	if err != nil {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = fmt.Fprintf(w, "# 插件 %s 尚未完成本地镜像\n# 请先到管理后台触发制品同步，或使用源站命令：\n# %s\n", p.Name, p.InstallHint)
		return
	}
	base := strings.TrimRight(a.holder.Current().BaseURL, "/")
	artifactURL := fmt.Sprintf("%s/api/artifacts/%d/download", base, v.ID)
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	fmt.Fprintf(w, `#!/bin/sh
# BlazeHub 一键安装脚本 — 由 %s 提供
# 插件: %s  版本: %s  profile: %s
set -eu
PROFILE=%q
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
echo "[blazehub] 从本站下载制品..."
curl -fsSL %q -o "$TMP/plugin.tgz"
echo "[blazehub] 校验并写入 profile..."
if command -v dsh >/dev/null 2>&1; then
  dsh plugin --profile "$PROFILE" add "$TMP/plugin.tgz"
elif [ -x "$HOME/.dsh/profiles/node_modules/@deepseek-ai/dsh/bin/dsh.js" ]; then
  node "$HOME/.dsh/profiles/node_modules/@deepseek-ai/dsh/bin/dsh.js" plugin --profile "$PROFILE" add "$TMP/plugin.tgz"
else
  echo "[blazehub] 未找到 dsh CLI，请将插件目录写入 $HOME/.dsh/profiles/$PROFILE/node_modules/" >&2
  echo "[blazehub] 制品已下载到 $TMP/plugin.tgz（脚本退出后将被清理，请另存）" >&2
  exit 1
fi
echo "[blazehub] 完成，请重启 DSH。"`, base, p.Name, v.Version, profile, profile, artifactURL)
}

// media 图标/截图本地代理缓存（浏览器不直接接触源站）
func (a *API) media(w http.ResponseWriter, r *http.Request) {
	u := r.URL.Query().Get("u")
	if u == "" {
		http.Error(w, "missing u", 400)
		return
	}
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		http.Error(w, "bad url", 400)
		return
	}
	cacheDir := filepath.Join(a.holder.Current().DataDir, "media")
	_ = os.MkdirAll(cacheDir, 0o755)
	name := hashURL(u)
	cacheFile := filepath.Join(cacheDir, name)
	if st, err := os.Stat(cacheFile); err == nil && st.Size() > 0 {
		serveCached(w, cacheFile)
		return
	}
	client := &http.Client{}
	req, err := http.NewRequest(http.MethodGet, u, nil)
	if err != nil {
		http.Error(w, "bad request", 400)
		return
	}
	req.Header.Set("User-Agent", "BlazeHub-Media/1.0")
	resp, err := client.Do(req)
	if err != nil {
		http.Error(w, "fetch failed", 502)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		http.Error(w, "upstream status", 502)
		return
	}
	ct := resp.Header.Get("Content-Type")
	if !strings.HasPrefix(ct, "image/") {
		http.Error(w, "not image", 502)
		return
	}
	tmp := cacheFile + ".part"
	f, err := os.Create(tmp)
	if err != nil {
		http.Error(w, "cache error", 500)
		return
	}
	_, err = io.Copy(f, io.LimitReader(resp.Body, 8<<20))
	f.Close()
	if err != nil {
		os.Remove(tmp)
		http.Error(w, "cache write error", 500)
		return
	}
	_ = os.Rename(tmp, cacheFile)
	serveCached(w, cacheFile)
}

func serveCached(w http.ResponseWriter, path string) {
	f, err := os.Open(path)
	if err != nil {
		http.Error(w, "missing", 404)
		return
	}
	defer f.Close()
	b, _ := io.ReadAll(f)
	ct := http.DetectContentType(b)
	if strings.HasPrefix(ct, "text/") {
		ct = "image/png"
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.WriteHeader(200)
	_, _ = w.Write(b)
}

func hashURL(u string) string {
	h := sha256sum(u)
	ext := ".img"
	lower := strings.ToLower(u)
	switch {
	case strings.Contains(lower, ".png"):
		ext = ".png"
	case strings.Contains(lower, ".jpg"), strings.Contains(lower, ".jpeg"):
		ext = ".jpg"
	case strings.Contains(lower, ".svg"):
		ext = ".svg"
	case strings.Contains(lower, ".webp"):
		ext = ".webp"
	}
	return h + ext
}

func sha256sum(s string) string {
	h := sha256.New()
	_, _ = h.Write([]byte(s))
	return hex.EncodeToString(h.Sum(nil))
}

func safeFile(v string) string {
	reg := regexp.MustCompile(`[^a-zA-Z0-9._-]+`)
	s := reg.ReplaceAllString(v, "_")
	if s == "" {
		s = "v"
	}
	if len(s) > 60 {
		s = s[:60]
	}
	return s
}
