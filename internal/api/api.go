package api

import (
	"compress/gzip"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"

	"blazehub/internal/compat"
	"blazehub/internal/config"
	"blazehub/internal/model"
	"blazehub/internal/store"
	"blazehub/internal/sync"
)

type API struct {
	holder *config.Holder
	store  *store.Store
	eng    *sync.Engine
}

func New(holder *config.Holder, st *store.Store, eng *sync.Engine) *API {
	return &API{holder: holder, store: st, eng: eng}
}

func (a *API) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", a.health)
	mux.HandleFunc("GET /api/meta", a.meta)
	mux.HandleFunc("GET /api/plugins", a.listPlugins)
	mux.HandleFunc("GET /api/plugins/export", a.exportPlugins)
	mux.HandleFunc("GET /api/plugins/", a.pluginDetail)
	mux.HandleFunc("GET /api/categories", a.categories)
	mux.HandleFunc("GET /api/sources", a.sources)
	mux.HandleFunc("GET /api/facets", a.facets)
	mux.HandleFunc("GET /api/stats", a.stats)
	mux.HandleFunc("POST /api/submit", a.submit)
	mux.HandleFunc("POST /api/auth/dsh", a.authDsh)
	mux.HandleFunc("GET /api/auth/me", a.authMe)
	mux.HandleFunc("POST /api/auth/logout", a.authLogout)
	mux.HandleFunc("GET /api/favorites", a.listFavorites)
	mux.HandleFunc("POST /api/favorites", a.toggleFavorite)
	mux.HandleFunc("GET /api/artifacts/", a.artifactDownload)
	mux.HandleFunc("GET /api/install/", a.installScript)
	mux.HandleFunc("GET /api/media", a.media)
	webFS := http.FileServer(http.Dir("web"))
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// 静态资源与 HTML 一律要求回源校验，避免样式/脚本更新后浏览器继续使用启发式缓存里的旧版本
		w.Header().Set("Cache-Control", "no-cache")
		webFS.ServeHTTP(w, r)
	}))
	return withCORS(logging(mux))
}

func logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r)
		if strings.HasPrefix(r.URL.Path, "/api/") {
			log.Printf("%s %s", r.Method, r.URL.String())
		}
	})
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type,Authorization")
		w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func jsonOut(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
func jsonErr(w http.ResponseWriter, code int, msg string) {
	jsonOut(w, code, map[string]string{"error": msg})
}

func (a *API) health(w http.ResponseWriter, r *http.Request) {
	a.holder.ReloadIfChanged()
	cfg := a.holder.Current()
	jsonOut(w, 200, map[string]any{"ok": true, "site": cfg.Site.Name, "version": "2.0.0"})
}

func (a *API) meta(w http.ResponseWriter, r *http.Request) {
	a.holder.ReloadIfChanged()
	cfg := a.holder.Current()
	jsonOut(w, 200, map[string]any{
		"site_name":    cfg.Site.Name,
		"base_url":     cfg.BaseURL,
		"description":  cfg.Site.Description,
		"announcement": cfg.Site.Announcement,
	})
}

func (a *API) categories(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	dsh, compatOn := compatParams(r)
	m, err := a.store.CategoriesBySource(strings.TrimSpace(q.Get("source")), dsh, compatOn)
	if err != nil {
		jsonErr(w, 500, err.Error())
		return
	}
	jsonOut(w, 200, m)
}

// compatParams 解析兼容过滤参数：compat=1（或 true/on/yes）表示只返回兼容当前 DSH 版本的插件，dsh 为本机 DSH 版本
func compatParams(r *http.Request) (dsh string, enabled bool) {
	q := r.URL.Query()
	dsh = strings.TrimSpace(q.Get("dsh"))
	if dsh == "" {
		dsh = strings.TrimSpace(q.Get("dsh_version"))
	}
	switch strings.ToLower(strings.TrimSpace(q.Get("compat"))) {
	case "1", "true", "on", "yes":
		enabled = true
	}
	return dsh, enabled
}

// sources 数据源标签（带插件数），供前端菜单切换
func (a *API) sources(w http.ResponseWriter, r *http.Request) {
	dsh, compatOn := compatParams(r)
	tags, err := a.store.SourceTags(dsh, compatOn)
	if err != nil {
		jsonErr(w, 500, err.Error())
		return
	}
	// 手动新增数据源始终展示（即使当前为 0），方便在切换菜单里找到
	manual := a.holder.Current().ManualSourceName()
	found := false
	for _, t := range tags {
		if t.Name == manual {
			found = true
			break
		}
	}
	if !found {
		tags = append(tags, store.SourceTag{Name: manual, Count: 0})
	}
	jsonOut(w, 200, tags)
}

// facets 筛选标签动态聚合：分类与数据源的数量随搜索词 / 当前筛选联动
func (a *API) facets(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	dsh, compatOn := compatParams(r)
	f, err := a.store.Facets(
		strings.TrimSpace(q.Get("q")),
		strings.TrimSpace(q.Get("source")),
		strings.TrimSpace(q.Get("category")),
		dsh, compatOn,
	)
	if err != nil {
		jsonErr(w, 500, err.Error())
		return
	}
	manual := a.holder.Current().ManualSourceName()
	found := false
	for _, t := range f.Sources {
		if t.Name == manual {
			found = true
			break
		}
	}
	if !found {
		f.Sources = append(f.Sources, store.SourceTag{Name: manual, Count: 0})
	}
	jsonOut(w, 200, f)
}

func (a *API) stats(w http.ResponseWriter, r *http.Request) {
	m, err := a.store.Stats()
	if err != nil {
		jsonErr(w, 500, err.Error())
		return
	}
	m["sources"] = len(a.holder.Current().EnabledSources())
	jsonOut(w, 200, m)
}

func (a *API) listPlugins(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	size, _ := strconv.Atoi(q.Get("size"))
	dsh, compatOn := compatParams(r)
	opts := store.ListOpts{
		Query:    strings.TrimSpace(q.Get("q")),
		Category: q.Get("category"),
		Tag:      q.Get("tag"),
		Source:   q.Get("source"),
		Sort:     q.Get("sort"),
		Featured: q.Get("featured") == "1",
		OnlyPub:  true,
		Page:     page, Size: size,
		Compat:     compatOn,
		DSHVersion: dsh,
	}
	items, total, err := a.store.ListPlugins(opts)
	if err != nil {
		jsonErr(w, 500, err.Error())
		return
	}
	resp := map[string]any{"items": items, "total": total, "page": opts.Page, "size": opts.Size}
	if compat.ValidVersion(dsh) {
		cinfo := map[string]any{"dsh": dsh, "enabled": compatOn}
		if compatOn {
			// 同时返回不过滤时的总数，方便客户端展示「已过滤 N 个不兼容插件」
			opts2 := opts
			opts2.Compat = false
			opts2.Page = 1
			opts2.Size = 1
			if _, allTotal, e2 := a.store.ListPlugins(opts2); e2 == nil {
				filtered := allTotal - total
				if filtered < 0 {
					filtered = 0
				}
				cinfo["unfiltered_total"] = allTotal
				cinfo["filtered"] = filtered
			}
		}
		resp["compat"] = cinfo
	}
	jsonOut(w, 200, resp)
}

func (a *API) pluginDetail(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimPrefix(r.URL.Path, "/api/plugins/")
	key = strings.TrimSuffix(key, "/")
	if key == "" {
		jsonErr(w, 400, "缺少插件 key")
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
		jsonErr(w, 404, "插件不存在")
		return
	}
	versions, _ := a.store.Versions(p.ID)
	sourceTags, _ := a.store.PluginSources(p.ID)
	resp := map[string]any{"plugin": p, "versions": versions, "source_tags": sourceTags}
	if dsh, _ := compatParams(r); compat.ValidVersion(dsh) {
		var peers []string
		if t := strings.TrimSpace(p.DSHPeerRanges); t != "" && t != "[]" && t != "null" {
			_ = json.Unmarshal([]byte(t), &peers)
		}
		ok, known, req := compat.Evaluate(dsh, p.DSHRange, peers)
		resp["compat"] = map[string]any{
			"dsh": dsh, "compatible": ok, "known": known, "requirement": req,
			"source": p.CompatSrc, "version": p.CompatVer,
		}
	}
	jsonOut(w, 200, resp)
}

// exportPlugins 流式导出全量插件摘要（NDJSON，支持 gzip），供客户端插件拉取并构建本地 Wiki 知识库
func (a *API) exportPlugins(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	var out io.Writer = w
	var gz *gzip.Writer
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		w.Header().Set("Content-Encoding", "gzip")
		gz = gzip.NewWriter(w)
		out = gz
		defer gz.Close()
	}
	flusher, _ := w.(http.Flusher)
	enc := json.NewEncoder(out)
	n := 0
	err := a.store.StreamExportPlugins(r.Context(), func(e model.ExportPlugin) error {
		if err := enc.Encode(e); err != nil {
			return err
		}
		n++
		if n%500 == 0 {
			if gz != nil {
				_ = gz.Flush()
			}
			if flusher != nil {
				flusher.Flush()
			}
		}
		return nil
	})
	if err != nil && r.Context().Err() == nil {
		log.Printf("export plugins: %v", err)
	}
}
