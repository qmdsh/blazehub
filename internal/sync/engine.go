package sync

import (
	"context"
	"fmt"
	"log"
	"sort"
	"sync"
	"time"

	"blazehub/internal/artifact"
	"blazehub/internal/config"
	"blazehub/internal/model"
	"blazehub/internal/source"
	"blazehub/internal/store"
)

type Engine struct {
	holder     *config.Holder
	store      *store.Store
	fetchers   *source.Registry
	mu         sync.Mutex
	syncMu     sync.Mutex      // 全局串行同步：按 priority 从低到高，高优先级源最后写入
	running    map[string]bool // 按数据源名称防重入
	lastMu     sync.Mutex
	lastSync   map[string]time.Time // 各源最近一次同步/调度时间，避免启动同步与调度器重复触发
	artMu      sync.Mutex
	artRunning bool
}

func New(holder *config.Holder, st *store.Store) *Engine {
	return &Engine{
		holder: holder, store: st, fetchers: source.NewRegistry(),
		running:  map[string]bool{},
		lastSync: map[string]time.Time{},
	}
}

func (e *Engine) markSync(name string) {
	e.lastMu.Lock()
	e.lastSync[name] = time.Now()
	e.lastMu.Unlock()
}

func (e *Engine) lastSyncAt(name string) (time.Time, bool) {
	e.lastMu.Lock()
	t, ok := e.lastSync[name]
	e.lastMu.Unlock()
	return t, ok
}

// SyncAll 按当前配置同步所有启用的数据源：priority 从低到高串行，高优先级源最后写入
func (e *Engine) SyncAll(ctx context.Context) error {
	srcs := append([]config.SourceConfig(nil), e.holder.Current().EnabledSources()...)
	sort.SliceStable(srcs, func(i, j int) bool { return srcs[i].Priority < srcs[j].Priority })
	// 先标记全部源，避免调度器在启动同步进行中又排一轮
	for _, s := range srcs {
		e.markSync(s.Name)
	}
	for _, s := range srcs {
		if err := e.SyncSourceByName(ctx, s.Name); err != nil {
			log.Printf("[sync] 数据源 %q 同步失败: %v", s.Name, err)
		}
	}
	return nil
}

// SyncSourceByName 从配置按名称找到源并同步（源定义不再存数据库）
func (e *Engine) SyncSourceByName(ctx context.Context, name string) error {
	var sc *config.SourceConfig
	for i := range e.holder.Current().Sources {
		if e.holder.Current().Sources[i].Name == name {
			sc = &e.holder.Current().Sources[i]
			break
		}
	}
	if sc == nil || !sc.Enabled {
		return fmt.Errorf("数据源 %q 不存在或未启用", name)
	}

	e.mu.Lock()
	if e.running[name] {
		e.mu.Unlock()
		return fmt.Errorf("数据源 %q 正在同步中", name)
	}
	e.running[name] = true
	e.mu.Unlock()
	defer func() { e.mu.Lock(); delete(e.running, name); e.mu.Unlock() }()
	// 所有数据源串行写入，避免并发同步互相覆盖字段
	e.syncMu.Lock()
	defer e.syncMu.Unlock()

	ftype := model.SourceType(sc.Type)
	f, err := e.fetchers.Get(ftype)
	if err != nil {
		return err
	}

	src := &model.Source{
		Name: sc.Name, Type: ftype, URL: sc.URL, Enabled: sc.Enabled,
		Priority: sc.Priority, Token: sc.Token, IntervalS: sc.IntervalS,
	}
	logID, err := e.store.StartSyncLog(0, sc.Name)
	if err != nil {
		return err
	}

	client := artifact.HTTPClient()
	result, err := f.Fetch(ctx, src, client)
	if err != nil {
		msg := err.Error()
		_ = e.store.FinishSyncLog(logID, "failed", 0, 0, 0, 0, msg)
		return err
	}

	cfg := e.holder.Current()
	skipped := result.Skipped
	syncedAt := time.Now()
	// 同批次按 key 去重，后写覆盖（高优先级源排在配置前面，这里取最后出现者）
	plugins := make([]*model.Plugin, 0, len(result.Items))
	versionsByKey := map[string]source.NormalizedPlugin{}
	order := []string{}
	seen := map[string]int{}
	for _, item := range result.Items {
		if item.Key == "" {
			skipped++
			continue
		}
		p := &model.Plugin{
			Key: item.Key, Name: item.Name, Owner: item.Owner,
			Title: item.Title, TitleEn: item.TitleEn,
			Description: item.Description, DescriptionEn: item.DescriptionEn,
			Category:   item.Category,
			Categories: store.JSONArray(item.Categories),
			Tags:       store.JSONArray(item.Tags),
			RepoURL:    item.RepoURL, PageURL: item.PageURL, Homepage: item.Homepage,
			NPM: item.NPM, IconURL: item.IconURL,
			Screenshots:  store.JSONArray(item.Screenshots),
			Capabilities: store.JSONArray(item.Capabilities),
			InstallHint:  item.InstallHint,
			Stars:        item.Stars, Downloads: item.Downloads,
			DSHRange:      item.DSHRange,
			DSHPeerRanges: store.JSONArray(item.DSHPeerRanges),
			CompatVer:     item.CompatVer,
			CompatSrc:     item.CompatSrc,
			Published:     !cfg.IsHidden(item.Key),
			Featured:      cfg.IsFeatured(item.Key),
			SyncedAt:      syncedAt,
		}
		if p.CompatSrc != "" {
			p.CompatAt = syncedAt.UTC().Format(time.RFC3339)
		}
		// 配置文件中的人工覆盖（最高优先级）
		if ov, ok := cfg.OverrideFor(item.Key); ok {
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
		if idx, ok := seen[item.Key]; ok {
			plugins[idx] = p
		} else {
			seen[item.Key] = len(plugins)
			plugins = append(plugins, p)
			order = append(order, item.Key)
		}
		versionsByKey[item.Key] = item
	}

	index, err := e.store.LoadPluginIndex()
	if err != nil {
		return err
	}
	added, updated, err := e.store.BatchUpsertPlugins(plugins, 0, index)
	if err != nil {
		msg := err.Error()
		_ = e.store.FinishSyncLog(logID, "failed", result.Fetched, added, updated, 0, msg)
		return err
	}

	// 批量写版本
	idMap, err := e.store.PluginIDMap()
	if err == nil {
		vers := make([]*model.Version, 0)
		for _, key := range order {
			item := versionsByKey[key]
			if item.Version == "" {
				continue
			}
			pid, ok := idMap[key]
			if !ok {
				continue
			}
			vers = append(vers, &model.Version{
				PluginID: pid, Version: item.Version, RepoRef: item.RepoRef,
				NPM: item.NPM, SourceURL: item.RepoURL,
				InstallSpec: artifact.InstallSpec(cfg.BaseURL, pid, 0, item.Version),
				ReleasedAt:  item.ReleasedAt, IsPre: item.IsPre,
			})
		}
		_ = e.store.BatchUpsertVersions(vers)
	}

	// 写入来源标签关联：该源本批所有 key（先删旧关联再写，保证准确）
	if n, err := e.store.ReplaceSourceLinks(sc.Name, order); err != nil {
		log.Printf("[sync] 写入来源标签失败 %s: %v", sc.Name, err)
	} else {
		log.Printf("[sync] 数据源 %q 关联 %d 个插件", sc.Name, n)
	}
	if pruned, err := e.store.PruneOrphanLocalPlugins(); err != nil {
		log.Printf("[sync] 清理孤儿插件失败: %v", err)
	} else if pruned > 0 {
		log.Printf("[sync] 已清理无来源的旧 local 插件 %d 个", pruned)
	}

	status := "ok"
	msg := result.ErrMsg
	if msg != "" {
		status = "partial"
	}
	msg = fmt.Sprintf("抓取 %d 条，新增 %d，更新 %d，跳过 %d%s", result.Fetched, added, updated, skipped, suffix(msg))
	_ = e.store.FinishSyncLog(logID, status, result.Fetched, added, updated, skipped, msg)
	return nil
}

// ApplyConfigFlags 把配置里的 featured/hidden/overrides 应用到现有数据（改配置后无需重新全量同步）
func (e *Engine) ApplyConfigFlags() error {
	cfg := e.holder.Current()
	return e.store.ApplyConfigFlags(cfg.Featured, cfg.Hidden, cfg.Overrides)
}

func suffix(s string) string {
	if s == "" {
		return ""
	}
	return "；" + s
}

// MirrorArtifacts 后台镜像制品
func (e *Engine) MirrorArtifacts(ctx context.Context, batch int) (int, error) {
	e.artMu.Lock()
	if e.artRunning {
		e.artMu.Unlock()
		return 0, fmt.Errorf("制品镜像正在进行中")
	}
	e.artRunning = true
	e.artMu.Unlock()
	defer func() { e.artMu.Lock(); e.artRunning = false; e.artMu.Unlock() }()

	if batch <= 0 {
		batch = e.holder.Current().Sync.MirrorBatch
	}
	versions, err := e.store.ArtifactsPending(batch)
	if err != nil {
		return 0, err
	}
	client := artifact.HTTPClient()
	baseURL := e.holder.Current().BaseURL
	done := 0
	for _, v := range versions {
		select {
		case <-ctx.Done():
			return done, ctx.Err()
		default:
		}
		p, err := e.store.GetPlugin(v.PluginID)
		if err != nil {
			continue
		}
		m, err := artifact.Mirror(ctx, client, e.holder.Current().DataDir, p.Key, &v, baseURL)
		if err != nil {
			log.Printf("[artifact] 镜像失败 %s v%s: %v", p.Key, v.Version, err)
			continue
		}
		spec := artifact.InstallSpec(baseURL, v.PluginID, v.ID, m.Version)
		_, _ = e.store.UpsertVersion(&model.Version{
			ID: v.ID, PluginID: v.PluginID, Version: m.Version,
			RepoRef: m.RepoRef, NPM: v.NPM, InstallSpec: spec,
			SourceURL: v.SourceURL, LocalPath: m.LocalPath,
			Size: m.Size, SHA256: m.SHA256, ArtifactOK: true,
		})
		done++
	}
	return done, nil
}

// MirrorVersion 立即镜像某个插件的指定版本（提交插件后触发）
func (e *Engine) MirrorVersion(ctx context.Context, pluginID, versionID int64) error {
	v, err := e.store.VersionByID(versionID)
	if err != nil {
		return err
	}
	p, err := e.store.GetPlugin(pluginID)
	if err != nil {
		return err
	}
	cfg := e.holder.Current()
	m, err := artifact.Mirror(ctx, artifact.HTTPClient(), cfg.DataDir, p.Key, v, cfg.BaseURL)
	if err != nil {
		return err
	}
	spec := artifact.InstallSpec(cfg.BaseURL, v.PluginID, v.ID, m.Version)
	_, err = e.store.UpsertVersion(&model.Version{
		ID: v.ID, PluginID: v.PluginID, Version: m.Version,
		RepoRef: m.RepoRef, NPM: v.NPM, InstallSpec: spec,
		SourceURL: v.SourceURL, LocalPath: m.LocalPath,
		Size: m.Size, SHA256: m.SHA256, ArtifactOK: true,
	})
	return err
}

// StartScheduler 定时同步 + 制品镜像（均读当前配置，配置改动自动生效）
func (e *Engine) StartScheduler(ctx context.Context) {
	e.StartCompatEnricher(ctx)
	lastMirror := time.Now()

	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				cfg := e.holder.Current()
				// 配置变更时应用精选/隐藏/覆盖
				_ = e.ApplyConfigFlags()
				now := time.Now()
				var due []config.SourceConfig
				for _, s := range cfg.EnabledSources() {
					interval := time.Duration(cfg.IntervalFor(s)) * time.Second
					if t, ok := e.lastSyncAt(s.Name); ok && now.Sub(t) < interval {
						continue
					}
					e.markSync(s.Name)
					due = append(due, s)
				}
				if len(due) > 0 {
					sort.SliceStable(due, func(i, j int) bool { return due[i].Priority < due[j].Priority })
					go func(list []config.SourceConfig) {
						for _, s := range list {
							_ = e.SyncSourceByName(context.Background(), s.Name)
						}
					}(due)
				}
				mirrorInterval := time.Duration(cfg.Sync.MirrorIntervalS) * time.Second
				if now.Sub(lastMirror) >= mirrorInterval {
					lastMirror = now
					go func() { _, _ = e.MirrorArtifacts(context.Background(), 0) }()
				}
			}
		}
	}()
}
