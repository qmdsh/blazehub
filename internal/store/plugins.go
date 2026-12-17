package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"blazehub/internal/compat"
	"blazehub/internal/config"
	"blazehub/internal/model"
)

const pluginCols = `id,plug_key,name,owner,title,title_en,description,description_en,category,categories,tags,
	repo_url,page_url,homepage,npm,icon_url,icon_local,screenshots,capabilities,install_hint,source_ids,
	stars,downloads,published,featured,local_edit,created_at,updated_at,synced_at,
	COALESCE(dsh_range,''),COALESCE(dsh_peer_ranges,''),compat_ver,compat_src,compat_at`

func scanPlugin(row interface{ Scan(...any) error }) (*model.Plugin, error) {
	var p model.Plugin
	var published, featured, localEdit int
	var created, updated, synced string
	err := row.Scan(
		&p.ID, &p.Key, &p.Name, &p.Owner, &p.Title, &p.TitleEn, &p.Description, &p.DescriptionEn,
		&p.Category, &p.Categories, &p.Tags, &p.RepoURL, &p.PageURL, &p.Homepage, &p.NPM,
		&p.IconURL, &p.IconLocal, &p.Screenshots, &p.Capabilities, &p.InstallHint, &p.SourceIDs,
		&p.Stars, &p.Downloads, &published, &featured, &localEdit, &created, &updated, &synced,
		&p.DSHRange, &p.DSHPeerRanges, &p.CompatVer, &p.CompatSrc, &p.CompatAt,
	)
	if err != nil {
		return nil, err
	}
	p.Published = published == 1
	p.Featured = featured == 1
	p.LocalEdit = localEdit == 1
	if t, e := time.Parse(time.RFC3339, created); e == nil {
		p.CreatedAt = t
	}
	if t, e := time.Parse(time.RFC3339, updated); e == nil {
		p.UpdatedAt = t
	}
	if t, e := time.Parse(time.RFC3339, synced); e == nil {
		p.SyncedAt = t
	}
	return &p, nil
}

// GetByKey 按去重键查找
func (s *Store) GetPluginByKey(key string) (*model.Plugin, error) {
	return scanPlugin(s.db.QueryRow(`SELECT `+pluginCols+` FROM plugins WHERE plug_key=?`, key))
}

func (s *Store) GetPlugin(id int64) (*model.Plugin, error) {
	return scanPlugin(s.db.QueryRow(`SELECT `+pluginCols+` FROM plugins WHERE id=?`, id))
}

// UpsertPlugin 同步写入：只覆盖同步字段，本地人工编辑字段(local_edit)受保护
// 返回 id, 是否新增
func (s *Store) UpsertPlugin(p *model.Plugin, sourceID int64) (int64, bool, error) {
	existing, err := s.GetPluginByKey(p.Key)
	if err != nil && err != sql.ErrNoRows {
		return 0, false, err
	}
	isNew := existing == nil
	now := nowStr()

	if isNew {
		localEdit := 0
		published := 1
		featured := 0
		res, err := s.db.Exec(`INSERT INTO plugins
			(plug_key,name,owner,title,title_en,description,description_en,category,categories,tags,
			 repo_url,page_url,homepage,npm,icon_url,icon_local,screenshots,capabilities,install_hint,source_ids,
			 stars,downloads,published,featured,local_edit,created_at,updated_at,synced_at)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			p.Key, p.Name, p.Owner, p.Title, p.TitleEn, p.Description, p.DescriptionEn, p.Category,
			p.Categories, p.Tags, p.RepoURL, p.PageURL, p.Homepage, p.NPM, p.IconURL, p.IconLocal,
			p.Screenshots, p.Capabilities, p.InstallHint, p.SourceIDs, p.Stars, p.Downloads,
			published, featured, localEdit, now, now, now)
		if err != nil {
			return 0, false, err
		}
		id, _ := res.LastInsertId()
		return id, true, nil
	}

	// 合并 source_ids
	merged := mergeIDs(existing.SourceIDs, sourceID)
	// 本地编辑保护：若被人工编辑，展示类字段不覆盖
	if existing.LocalEdit {
		p.Title = existing.Title
		p.TitleEn = existing.TitleEn
		p.Description = existing.Description
		p.DescriptionEn = existing.DescriptionEn
		p.Category = existing.Category
		p.Featured = existing.Featured
		p.Published = existing.Published
	}
	pub := 0
	if p.Published {
		pub = 1
	}
	feat := 0
	if p.Featured {
		feat = 1
	}
	le := 0
	if existing.LocalEdit {
		le = 1
	}
	_, err = s.db.Exec(`UPDATE plugins SET
		name=?,owner=?,title=?,title_en=?,description=?,description_en=?,category=?,categories=?,tags=?,
		repo_url=?,page_url=?,homepage=?,npm=?,icon_url=?,screenshots=?,capabilities=?,install_hint=?,source_ids=?,
		stars=?,downloads=?,published=?,featured=?,local_edit=?,updated_at=?,synced_at=? WHERE id=?`,
		p.Name, p.Owner, p.Title, p.TitleEn, p.Description, p.DescriptionEn, p.Category, p.Categories, p.Tags,
		p.RepoURL, p.PageURL, p.Homepage, p.NPM, p.IconURL, p.Screenshots, p.Capabilities, p.InstallHint, merged,
		p.Stars, p.Downloads, pub, feat, le, now, now, existing.ID)
	if err != nil {
		return 0, false, err
	}
	return existing.ID, false, nil
}

// PluginIndex 现有插件的关键字段索引，用于批量同步避免逐条查询
type PluginIndexEntry struct {
	ID            int64
	SourceIDs     string
	LocalEdit     bool
	Title         string
	TitleEn       string
	Desc          string
	DescEn        string
	Category      string
	Featured      bool
	Published     bool
	Name          string
	Owner         string
	NPM           string
	RepoURL       string
	PageURL       string
	Homepage      string
	IconURL       string
	InstallHint   string
	Categories    string
	Tags          string
	Screenshots   string
	Capabilities  string
	Stars         int
	Downloads     int64
	DSHRange      string
	DSHPeerRanges string
	CompatVer     string
	CompatSrc     string
	CompatAt      string
}

func (s *Store) LoadPluginIndex() (map[string]PluginIndexEntry, error) {
	rows, err := s.db.Query(`SELECT plug_key,id,source_ids,local_edit,title,title_en,description,description_en,category,featured,published,name,owner,npm,repo_url,page_url,homepage,icon_url,install_hint,categories,tags,screenshots,capabilities,stars,downloads,COALESCE(dsh_range,''),COALESCE(dsh_peer_ranges,''),compat_ver,compat_src,compat_at FROM plugins`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]PluginIndexEntry{}
	for rows.Next() {
		var k string
		var e PluginIndexEntry
		var le, feat, pub int
		if err := rows.Scan(&k, &e.ID, &e.SourceIDs, &le, &e.Title, &e.TitleEn, &e.Desc, &e.DescEn, &e.Category, &feat, &pub,
			&e.Name, &e.Owner, &e.NPM, &e.RepoURL, &e.PageURL, &e.Homepage, &e.IconURL, &e.InstallHint,
			&e.Categories, &e.Tags, &e.Screenshots, &e.Capabilities, &e.Stars, &e.Downloads,
			&e.DSHRange, &e.DSHPeerRanges, &e.CompatVer, &e.CompatSrc, &e.CompatAt); err != nil {
			return nil, err
		}
		e.LocalEdit = le == 1
		e.Featured = feat == 1
		e.Published = pub == 1
		out[k] = e
	}
	return out, rows.Err()
}

func keepIfEmpty(cur *string, old string) {
	if strings.TrimSpace(*cur) == "" {
		*cur = old
	}
}

func peerNonEmpty(s string) bool {
	t := strings.TrimSpace(s)
	return t != "" && t != "[]" && t != "null"
}

func keepJSONIfEmpty(cur *string, old string) {
	v := strings.TrimSpace(*cur)
	if v == "" || v == "[]" || v == "null" {
		*cur = old
	}
}

// BatchUpsertPlugins 在单个事务内批量写入，大幅减少 MySQL 往返
func (s *Store) BatchUpsertPlugins(items []*model.Plugin, sourceID int64, index map[string]PluginIndexEntry) (added, updated int, err error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback()
	now := nowStr()

	ins, err := tx.Prepare(`INSERT INTO plugins
		(plug_key,name,owner,title,title_en,description,description_en,category,categories,tags,
		 repo_url,page_url,homepage,npm,icon_url,icon_local,screenshots,capabilities,install_hint,source_ids,
		 stars,downloads,published,featured,local_edit,created_at,updated_at,synced_at,
		 dsh_range,dsh_peer_ranges,compat_ver,compat_src,compat_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return 0, 0, err
	}
	defer ins.Close()

	upd, err := tx.Prepare(`UPDATE plugins SET
		name=?,owner=?,title=?,title_en=?,description=?,description_en=?,category=?,categories=?,tags=?,
		repo_url=?,page_url=?,homepage=?,npm=?,icon_url=?,screenshots=?,capabilities=?,install_hint=?,source_ids=?,
		stars=?,downloads=?,published=?,featured=?,
		dsh_range=?,dsh_peer_ranges=?,compat_ver=?,compat_src=?,compat_at=?,synced_at=? WHERE id=?`)
	if err != nil {
		return 0, 0, err
	}
	defer upd.Close()

	compatChanged := false
	for _, p := range items {
		e, exists := index[p.Key]
		if !exists {
			peerJSON := p.DSHPeerRanges
			if strings.TrimSpace(peerJSON) == "" {
				peerJSON = "[]"
			}
			catalogSrc := p.CompatSrc
			if catalogSrc == "" && (strings.TrimSpace(p.DSHRange) != "" || peerNonEmpty(peerJSON)) {
				catalogSrc = "catalog"
				compatChanged = true
			}
			_, err = ins.Exec(p.Key, p.Name, p.Owner, p.Title, p.TitleEn, p.Description, p.DescriptionEn, p.Category,
				p.Categories, p.Tags, p.RepoURL, p.PageURL, p.Homepage, p.NPM, p.IconURL, p.IconLocal,
				p.Screenshots, p.Capabilities, p.InstallHint, p.SourceIDs, p.Stars, p.Downloads,
				1, 0, 0, now, now, now,
				p.DSHRange, peerJSON, p.CompatVer, catalogSrc, p.CompatAt)
			if err != nil {
				return added, updated, err
			}
			added++
			// 加入索引，避免同批次重复键再次 INSERT
			index[p.Key] = PluginIndexEntry{ID: 0, SourceIDs: p.SourceIDs, LocalEdit: false}
			continue
		}
		// 本地编辑字段保护
		if e.LocalEdit {
			p.Title, p.TitleEn = e.Title, e.TitleEn
			p.Description, p.DescriptionEn = e.Desc, e.DescEn
			p.Category = e.Category
		}
		// 多源合并：新源缺字段时保留已有值，避免低优先级源/空字段覆盖已有信息
		keepIfEmpty(&p.Name, e.Name)
		keepIfEmpty(&p.Owner, e.Owner)
		keepIfEmpty(&p.Title, e.Title)
		keepIfEmpty(&p.TitleEn, e.TitleEn)
		keepIfEmpty(&p.Description, e.Desc)
		keepIfEmpty(&p.DescriptionEn, e.DescEn)
		keepIfEmpty(&p.Category, e.Category)
		keepJSONIfEmpty(&p.Categories, e.Categories)
		keepJSONIfEmpty(&p.Tags, e.Tags)
		keepIfEmpty(&p.RepoURL, e.RepoURL)
		keepIfEmpty(&p.PageURL, e.PageURL)
		keepIfEmpty(&p.Homepage, e.Homepage)
		keepIfEmpty(&p.NPM, e.NPM)
		keepIfEmpty(&p.IconURL, e.IconURL)
		keepJSONIfEmpty(&p.Screenshots, e.Screenshots)
		keepJSONIfEmpty(&p.Capabilities, e.Capabilities)
		keepIfEmpty(&p.InstallHint, e.InstallHint)
		if p.Stars < e.Stars {
			p.Stars = e.Stars
		}
		if p.Downloads < e.Downloads {
			p.Downloads = e.Downloads
		}
		merged := mergeIDs(e.SourceIDs, sourceID)
		feat := boolInt(p.Featured || e.Featured)
		pub := boolInt(p.Published || e.Published)
		// 兼容元数据合并：npm/github 抓取到的权威结果不被 catalog 同步覆盖；
		// catalog 只补空，且不覆盖已有的 npm/github 结果
		peerJSON := p.DSHPeerRanges
		if strings.TrimSpace(peerJSON) == "" {
			peerJSON = "[]"
		}
		if e.CompatSrc == "npm" || e.CompatSrc == "github" {
			if p.CompatSrc != e.CompatSrc {
				// 其他源的同步结果不覆盖已抓取的权威兼容信息
				p.DSHRange, p.DSHPeerRanges = e.DSHRange, e.DSHPeerRanges
				p.CompatVer, p.CompatSrc, p.CompatAt = e.CompatVer, e.CompatSrc, e.CompatAt
				peerJSON = e.DSHPeerRanges
			}
			// 同一权威来源（如 GitHub 组织源每次同步直接读最新 package.json）允许用本次结果更新
		} else if p.CompatSrc == "npm" || p.CompatSrc == "github" {
			// 本批来自权威清单源（npm / github），以本次结果为准，不被其他源旧值覆盖
		} else {
			keepIfEmpty(&p.DSHRange, e.DSHRange)
			if !peerNonEmpty(peerJSON) {
				peerJSON = e.DSHPeerRanges
			}
			if peerJSON == "" {
				peerJSON = "[]"
			}
			p.CompatVer, p.CompatAt = e.CompatVer, e.CompatAt
			if strings.TrimSpace(p.DSHRange) != "" || peerNonEmpty(peerJSON) {
				p.CompatSrc = "catalog"
			} else {
				p.CompatSrc = e.CompatSrc
			}
		}
		_, err = upd.Exec(p.Name, p.Owner, p.Title, p.TitleEn, p.Description, p.DescriptionEn, p.Category,
			p.Categories, p.Tags, p.RepoURL, p.PageURL, p.Homepage, p.NPM, p.IconURL, p.Screenshots,
			p.Capabilities, p.InstallHint, merged, p.Stars, p.Downloads, pub, feat,
			p.DSHRange, peerJSON, p.CompatVer, p.CompatSrc, p.CompatAt, now, e.ID)
		if err != nil {
			return added, updated, err
		}
		if e.DSHRange != p.DSHRange || e.DSHPeerRanges != peerJSON || e.CompatSrc != p.CompatSrc {
			compatChanged = true
		}
		updated++
	}
	if err := tx.Commit(); err != nil {
		return added, updated, err
	}
	if compatChanged {
		// 兼容元数据有变化，递增版本号使兼容缓存失效（下次查询时重建）
		if err := s.BumpCompatRev(); err != nil {
			return added, updated, err
		}
	}
	return added, updated, nil
}

// ApplyConfigFlags 按配置应用精选/隐藏/人工覆盖（无需全量同步即可生效）
func (s *Store) ApplyConfigFlags(featured, hidden []string, overrides map[string]config.PluginOverride) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := nowStr()

	// 先全部复位（仅配置中声明的才生效）
	if _, err = tx.Exec(`UPDATE plugins SET featured=0, published=1 WHERE featured<>0 OR published<>1`); err != nil {
		return err
	}
	for _, key := range featured {
		if _, err = tx.Exec(`UPDATE plugins SET featured=1 WHERE plug_key=?`, key); err != nil {
			return err
		}
	}
	for _, key := range hidden {
		if _, err = tx.Exec(`UPDATE plugins SET published=0 WHERE plug_key=?`, key); err != nil {
			return err
		}
	}
	for key, ov := range overrides {
		sets := []string{}
		args := []any{}
		if ov.Title != "" {
			sets = append(sets, "title=?")
			args = append(args, ov.Title)
		}
		if ov.TitleEn != "" {
			sets = append(sets, "title_en=?")
			args = append(args, ov.TitleEn)
		}
		if ov.Description != "" {
			sets = append(sets, "description=?")
			args = append(args, ov.Description)
		}
		if ov.DescriptionEn != "" {
			sets = append(sets, "description_en=?")
			args = append(args, ov.DescriptionEn)
		}
		if ov.Category != "" {
			sets = append(sets, "category=?")
			args = append(args, ov.Category)
		}
		if len(sets) == 0 {
			continue
		}
		sets = append(sets, "local_edit=1", "updated_at=?")
		args = append(args, now, key)
		_, err = tx.Exec(`UPDATE plugins SET `+strings.Join(sets, ",")+` WHERE plug_key=?`, args...)
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

// PluginIDMap 返回 key -> id 映射
func (s *Store) PluginIDMap() (map[string]int64, error) {
	rows, err := s.db.Query(`SELECT plug_key,id FROM plugins`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var k string
		var id int64
		if err := rows.Scan(&k, &id); err != nil {
			return nil, err
		}
		out[k] = id
	}
	return out, rows.Err()
}

// BatchUpsertVersions 单事务批量写版本
func (s *Store) BatchUpsertVersions(vers []*model.Version) error {
	if len(vers) == 0 {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	stmt, err := tx.Prepare(`INSERT INTO versions
		(plugin_id,ver,repo_ref,npm,install_spec,source_url,local_path,file_size,sha256,artifact_ok,released_at,is_pre,created_at)
		VALUES(?,?,?,?,?,?,'',0,'',0,?,?,?)
		ON DUPLICATE KEY UPDATE repo_ref=VALUES(repo_ref),install_spec=VALUES(install_spec),source_url=VALUES(source_url)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	now := nowStr()
	for _, v := range vers {
		_, err = stmt.Exec(v.PluginID, v.Version, v.RepoRef, v.NPM, v.InstallSpec, v.SourceURL, nullTime(v.ReleasedAt), boolInt(v.IsPre), now)
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

func mergeIDs(jsonIDs string, id int64) string {
	ids := StringArray(jsonIDs)
	seen := map[string]bool{}
	out := []string{}
	for _, x := range ids {
		if !seen[x] {
			seen[x] = true
			out = append(out, x)
		}
	}
	key := fmt.Sprint(id)
	if !seen[key] {
		out = append(out, key)
	}
	return JSONArray(out)
}

// UpdateLocalFields 管理端人工编辑
func (s *Store) UpdatePluginLocalFields(id int64, patch map[string]any) error {
	if len(patch) == 0 {
		return nil
	}
	allowed := map[string]bool{
		"title": true, "title_en": true, "description": true, "description_en": true, "category": true,
		"featured": true, "published": true, "tags": true,
	}
	sets := []string{}
	args := []any{}
	for k, v := range patch {
		if !allowed[k] {
			continue
		}
		if k == "featured" || k == "published" {
			b := 0
			if vv, ok := v.(bool); ok && vv {
				b = 1
			}
			if vv, ok := v.(float64); ok && vv != 0 {
				b = 1
			}
			sets = append(sets, k+"=?")
			args = append(args, b)
		} else {
			sets = append(sets, k+"=?")
			args = append(args, v)
		}
	}
	if len(sets) == 0 {
		return nil
	}
	sets = append(sets, "local_edit=1", "updated_at=?")
	args = append(args, nowStr(), id)
	_, err := s.db.Exec(`UPDATE plugins SET `+strings.Join(sets, ",")+` WHERE id=?`, args...)
	return err
}

// ListPlugins 列表查询
type ListOpts struct {
	Query    string
	Category string
	Tag      string
	Source   string // 按数据源名筛选（经 plugin_sources 关联）
	Sort     string // stars/updated/name/new
	Featured bool
	OnlyPub  bool
	Page     int
	Size     int
	// Compat 为 true 且 DSHVersion 合法时，只返回兼容该 DSH 版本的插件
	Compat     bool
	DSHVersion string
}

func (s *Store) ListPlugins(o ListOpts) ([]model.PluginListItem, int64, error) {
	// 只展示仍归属于至少一个数据源（含手动新增）的插件；上游已下架、不再有任何来源关联的陈旧条目不计入
	where := []string{"1=1", "id IN (SELECT plugin_id FROM plugin_sources)"}
	args := []any{}
	if o.OnlyPub {
		where = append(where, "published=1")
	}
	if o.Featured {
		where = append(where, "featured=1")
	}
	if o.Category != "" {
		where = append(where, "category=?")
		args = append(args, o.Category)
	}
	if o.Query != "" {
		sc, sargs := searchClause(o.Query, "")
		where = append(where, sc)
		args = append(args, sargs...)
	}
	if o.Tag != "" {
		where = append(where, "tags LIKE ?")
		args = append(args, "%"+o.Tag+"%")
	}
	if o.Source != "" {
		where = append(where, `id IN (SELECT plugin_id FROM plugin_sources WHERE source_name=?)`)
		args = append(args, o.Source)
	}
	if cs, ca, err := s.CompatSQL("", o.DSHVersion, o.Compat); err != nil {
		return nil, 0, err
	} else if cs != "" {
		where = append(where, cs)
		args = append(args, ca...)
	}
	w := strings.Join(where, " AND ")

	var total int64
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM plugins WHERE `+w, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	order := "stars DESC, id DESC"
	switch o.Sort {
	case "updated":
		order = "synced_at DESC, id DESC"
	case "name":
		order = "title ASC, id ASC"
	case "new":
		order = "created_at DESC, id DESC"
	}
	if o.Page < 1 {
		o.Page = 1
	}
	if o.Size < 1 || o.Size > 100 {
		o.Size = 24
	}
	args2 := append(append([]any{}, args...), o.Size, (o.Page-1)*o.Size)
	rows, err := s.db.Query(`SELECT `+pluginCols+` FROM plugins WHERE `+w+` ORDER BY `+order+` LIMIT ? OFFSET ?`, args2...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []model.PluginListItem{}
	for rows.Next() {
		p, err := scanPlugin(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, model.PluginListItem{Plugin: *p})
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	// 补充制品状态与当前 DSH 版本下的兼容性
	dshVer := strings.TrimSpace(o.DSHVersion)
	checkCompat := dshVer != "" && compat.ValidVersion(dshVer)
	for i := range out {
		var cnt int
		var ok int
		_ = s.db.QueryRow(`SELECT COUNT(*),COALESCE(SUM(artifact_ok),0) FROM versions WHERE plugin_id=?`, out[i].ID).Scan(&cnt, &ok)
		out[i].ArtifactCount = cnt
		out[i].HasArtifact = ok > 0
		if checkCompat {
			okc, _, req := compat.Evaluate(dshVer, out[i].DSHRange, parsePeerRanges(out[i].DSHPeerRanges))
			v := okc
			out[i].CompatOK = &v
			out[i].CompatReq = req
		}
	}
	return out, total, nil
}

// parsePeerRanges 解析 dsh_peer_ranges JSON 数组
func parsePeerRanges(s string) []string {
	t := strings.TrimSpace(s)
	if t == "" || t == "[]" || t == "null" {
		return nil
	}
	var arr []string
	if err := json.Unmarshal([]byte(t), &arr); err != nil {
		return nil
	}
	return arr
}

// Categories 分类聚合（全部来源）
func (s *Store) Categories() (map[string]int64, error) {
	return s.CategoriesBySource("", "", false)
}

// searchClause 关键词搜索条件（与列表查询共用口径）；prefix 用于联表查询时的表别名，如 "p."，单表传 ""
func searchClause(query, prefix string) (string, []any) {
	if query == "" {
		return "", nil
	}
	like := "%" + query + "%"
	cols := []string{"name", "owner", "title", "title_en", "description", "description_en", "npm"}
	parts := make([]string, 0, len(cols))
	args := make([]any, 0, len(cols))
	for _, c := range cols {
		parts = append(parts, prefix+c+" LIKE ?")
		args = append(args, like)
	}
	return "(" + strings.Join(parts, " OR ") + ")", args
}

// Facets 筛选标签的动态聚合结果：
//   - Categories 受关键词 + 数据源约束，不应用当前分类（否则只剩选中的那一个）
//   - Sources 受关键词 + 分类约束，不应用当前数据源（否则只剩选中的那一个）
//   - CategoryAll / SourceAll 分别对应「全部」标签下的命中数量
type Facets struct {
	Categories  map[string]int64 `json:"categories"`
	CategoryAll int64            `json:"category_all"`
	Sources     []SourceTag      `json:"sources"`
	SourceAll   int64            `json:"source_all"`
}

// Facets 动态聚合分类与数据源标签数量，随搜索词、来源、分类实时变化；
// dshVersion 合法且 compat 为 true 时只统计兼容该 DSH 版本的插件
func (s *Store) Facets(query, source, category, dshVersion string, compatFilter bool) (*Facets, error) {
	const base = `published=1 AND id IN (SELECT plugin_id FROM plugin_sources)`
	f := &Facets{Categories: map[string]int64{}, Sources: []SourceTag{}}
	cs, cargs, err := s.CompatSQL("", dshVersion, compatFilter)
	if err != nil {
		return nil, err
	}
	csP, cargsP, err := s.CompatSQL("p.", dshVersion, compatFilter)
	if err != nil {
		return nil, err
	}

	// 1) 分类分布：关键词 + 数据源；空分类也要计入 category_all（「全部」标签）
	{
		where := []string{base}
		args := []any{}
		if cs != "" {
			where = append(where, cs)
			args = append(args, cargs...)
		}
		if source != "" {
			where = append(where, `id IN (SELECT plugin_id FROM plugin_sources WHERE source_name=?)`)
			args = append(args, source)
		}
		if sc, sa := searchClause(query, ""); sc != "" {
			where = append(where, sc)
			args = append(args, sa...)
		}
		rows, err := s.db.Query(`SELECT category,COUNT(*) FROM plugins WHERE `+strings.Join(where, " AND ")+` GROUP BY category`, args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var k string
			var n int64
			if err := rows.Scan(&k, &n); err != nil {
				return nil, err
			}
			f.CategoryAll += n
			if k != "" {
				f.Categories[k] = n
			}
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}

	// 2) 数据源分布：关键词 + 分类
	{
		where := []string{"p.published=1"}
		args := []any{}
		if csP != "" {
			where = append(where, csP)
			args = append(args, cargsP...)
		}
		if category != "" {
			where = append(where, "p.category=?")
			args = append(args, category)
		}
		if sc, sa := searchClause(query, "p."); sc != "" {
			where = append(where, sc)
			args = append(args, sa...)
		}
		rows, err := s.db.Query(`SELECT ps.source_name,COUNT(DISTINCT p.id) FROM plugin_sources ps
			JOIN plugins p ON p.id=ps.plugin_id WHERE `+strings.Join(where, " AND ")+`
			GROUP BY ps.source_name ORDER BY COUNT(DISTINCT p.id) DESC`, args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var t SourceTag
			if err := rows.Scan(&t.Name, &t.Count); err != nil {
				return nil, err
			}
			f.Sources = append(f.Sources, t)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}

	// 3) 跨来源去重后的全部命中（含未分类）
	{
		where := []string{base}
		args := []any{}
		if cs != "" {
			where = append(where, cs)
			args = append(args, cargs...)
		}
		if category != "" {
			where = append(where, "category=?")
			args = append(args, category)
		}
		if sc, sa := searchClause(query, ""); sc != "" {
			where = append(where, sc)
			args = append(args, sa...)
		}
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM plugins WHERE `+strings.Join(where, " AND "), args...).Scan(&f.SourceAll); err != nil {
			return nil, err
		}
	}
	return f, nil
}

// CategoriesBySource 分类聚合；source 非空时只统计该数据源下的插件
// 与列表口径保持一致：仅统计有来源关联的插件，避免「全部」比各数据源之和高出陈旧条目
func (s *Store) CategoriesBySource(source, dshVersion string, compatFilter bool) (map[string]int64, error) {
	cs, cargs, err := s.CompatSQL("", dshVersion, compatFilter)
	if err != nil {
		return nil, err
	}
	q := `SELECT category,COUNT(*) FROM plugins WHERE published=1 AND category<>''
		AND id IN (SELECT plugin_id FROM plugin_sources`
	args := []any{}
	if source != "" {
		q += ` WHERE source_name=?`
		args = append(args, source)
	}
	q += `)`
	if cs != "" {
		q += ` AND ` + cs
		args = append(args, cargs...)
	}
	q += ` GROUP BY category ORDER BY COUNT(*) DESC`
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var k string
		var n int64
		if err := rows.Scan(&k, &n); err != nil {
			return nil, err
		}
		out[k] = n
	}
	return out, rows.Err()
}

func (s *Store) Stats() (map[string]any, error) {
	out := map[string]any{}
	var plugins, versions, artifacts, sources int64
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM plugins WHERE published=1 AND id IN (SELECT plugin_id FROM plugin_sources)`).Scan(&plugins)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM versions`).Scan(&versions)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM versions WHERE artifact_ok=1`).Scan(&artifacts)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM sources WHERE enabled=1`).Scan(&sources)
	installs, _ := s.CountInstalls()
	out["plugins"] = plugins
	out["versions"] = versions
	out["artifacts"] = artifacts
	out["sources"] = sources
	out["installs"] = installs
	return out, nil
}

// ---------- Versions ----------
func (s *Store) UpsertVersion(v *model.Version) (int64, error) {
	err := s.db.QueryRow(`SELECT id FROM versions WHERE plugin_id=? AND ver=?`, v.PluginID, v.Version).Scan(&v.ID)
	if err == nil {
		if v.LocalPath != "" || v.ArtifactOK {
			_, err = s.db.Exec(`UPDATE versions SET repo_ref=?,install_spec=?,source_url=?,local_path=?,file_size=?,sha256=?,artifact_ok=? WHERE id=?`,
				v.RepoRef, v.InstallSpec, v.SourceURL, v.LocalPath, v.Size, v.SHA256, boolInt(v.ArtifactOK), v.ID)
		}
		return v.ID, err
	}
	if err != sql.ErrNoRows {
		return 0, err
	}
	res, err := s.db.Exec(`INSERT INTO versions
		(plugin_id,ver,repo_ref,npm,install_spec,source_url,local_path,file_size,sha256,artifact_ok,released_at,is_pre,created_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		v.PluginID, v.Version, v.RepoRef, v.NPM, v.InstallSpec, v.SourceURL, v.LocalPath, v.Size, v.SHA256,
		boolInt(v.ArtifactOK), nullTime(v.ReleasedAt), boolInt(v.IsPre), nowStr())
	if err != nil {
		return 0, err
	}
	v.ID, _ = res.LastInsertId()
	return v.ID, nil
}

func (s *Store) Versions(pluginID int64) ([]model.Version, error) {
	rows, err := s.db.Query(`SELECT id,plugin_id,ver,repo_ref,npm,install_spec,source_url,local_path,file_size,sha256,artifact_ok,released_at,is_pre,created_at FROM versions WHERE plugin_id=? ORDER BY id DESC`, pluginID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Version{}
	for rows.Next() {
		var v model.Version
		var ok, pre int
		var rel sql.NullString
		var created string
		if err := rows.Scan(&v.ID, &v.PluginID, &v.Version, &v.RepoRef, &v.NPM, &v.InstallSpec, &v.SourceURL, &v.LocalPath, &v.Size, &v.SHA256, &ok, &rel, &pre, &created); err != nil {
			return nil, err
		}
		v.ArtifactOK = ok == 1
		v.IsPre = pre == 1
		v.ReleasedAt = parseTime(rel)
		if t, e := time.Parse(time.RFC3339, created); e == nil {
			v.CreatedAt = t
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// GetArtifactByPlugin 返回可下载的最佳版本
func (s *Store) BestArtifact(pluginID int64) (*model.Version, error) {
	var v model.Version
	var ok, pre int
	var rel sql.NullString
	var created string
	err := s.db.QueryRow(`SELECT id,plugin_id,ver,repo_ref,npm,install_spec,source_url,local_path,file_size,sha256,artifact_ok,released_at,is_pre,created_at FROM versions WHERE plugin_id=? AND artifact_ok=1 ORDER BY is_pre ASC,id DESC LIMIT 1`, pluginID).
		Scan(&v.ID, &v.PluginID, &v.Version, &v.RepoRef, &v.NPM, &v.InstallSpec, &v.SourceURL, &v.LocalPath, &v.Size, &v.SHA256, &ok, &rel, &pre, &created)
	if err != nil {
		return nil, err
	}
	v.ArtifactOK = ok == 1
	v.IsPre = pre == 1
	v.ReleasedAt = parseTime(rel)
	return &v, nil
}

func (s *Store) VersionByID(id int64) (*model.Version, error) {
	var v model.Version
	var ok, pre int
	var rel sql.NullString
	var created string
	err := s.db.QueryRow(`SELECT id,plugin_id,ver,repo_ref,npm,install_spec,source_url,local_path,file_size,sha256,artifact_ok,released_at,is_pre,created_at FROM versions WHERE id=?`, id).
		Scan(&v.ID, &v.PluginID, &v.Version, &v.RepoRef, &v.NPM, &v.InstallSpec, &v.SourceURL, &v.LocalPath, &v.Size, &v.SHA256, &ok, &rel, &pre, &created)
	if err != nil {
		return nil, err
	}
	v.ArtifactOK = ok == 1
	v.IsPre = pre == 1
	v.ReleasedAt = parseTime(rel)
	if t, e := time.Parse(time.RFC3339, created); e == nil {
		v.CreatedAt = t
	}
	return &v, nil
}

// ArtifactsPending 返回尚需镜像制品的版本
func (s *Store) ArtifactsPending(limit int) ([]model.Version, error) {
	rows, err := s.db.Query(`SELECT v.id,v.plugin_id,v.ver,v.repo_ref,v.npm,v.install_spec,v.source_url,p.repo_url,p.npm
		FROM versions v JOIN plugins p ON p.id=v.plugin_id WHERE v.artifact_ok=0 AND (v.npm<>'' OR p.repo_url<>'') ORDER BY v.id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Version{}
	for rows.Next() {
		var v model.Version
		var repoFromP, npmFromP string
		if err := rows.Scan(&v.ID, &v.PluginID, &v.Version, &v.RepoRef, &v.NPM, &v.InstallSpec, &v.SourceURL, &repoFromP, &npmFromP); err != nil {
			return nil, err
		}
		if v.NPM == "" {
			v.NPM = npmFromP
		}
		if v.SourceURL == "" {
			v.SourceURL = repoFromP
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Store) MarkArtifact(id int64, localPath string, size int64, sha256 string) error {
	_, err := s.db.Exec(`UPDATE versions SET local_path=?,file_size=?,sha256=?,artifact_ok=1 WHERE id=?`, localPath, size, sha256, id)
	return err
}

func (s *Store) ClearArtifacts(pluginID int64) error {
	_, err := s.db.Exec(`DELETE FROM versions WHERE plugin_id=?`, pluginID)
	return err
}

// ---------- 数据源标签（plugin_sources） ----------

// ReplaceSourceLinks 用本批 plugin key 覆盖某个源的关联：先删该源旧关联，再按 key 写入
// 返回写入条数
func (s *Store) ReplaceSourceLinks(sourceName string, keys []string) (int, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`DELETE FROM plugin_sources WHERE source_name=?`, sourceName); err != nil {
		return 0, err
	}
	stmt, err := tx.Prepare(`INSERT IGNORE INTO plugin_sources(plugin_id,source_name) SELECT id,? FROM plugins WHERE plug_key=?`)
	if err != nil {
		return 0, err
	}
	defer stmt.Close()
	n := 0
	for _, k := range keys {
		if k == "" {
			continue
		}
		if _, err = stmt.Exec(sourceName, k); err != nil {
			return n, err
		}
		n++
	}
	return n, tx.Commit()
}

// SourceTags 返回所有数据源标签及插件数（已上架口径）
type SourceTag struct {
	Name  string `json:"name"`
	Count int64  `json:"count"`
}

func (s *Store) SourceTags(dshVersion string, compatFilter bool) ([]SourceTag, error) {
	cs, cargs, err := s.CompatSQL("p.", dshVersion, compatFilter)
	if err != nil {
		return nil, err
	}
	q := `SELECT ps.source_name,COUNT(*) FROM plugin_sources ps
		JOIN plugins p ON p.id=ps.plugin_id WHERE p.published=1`
	args := []any{}
	if cs != "" {
		q += ` AND ` + cs
		args = append(args, cargs...)
	}
	q += ` GROUP BY ps.source_name ORDER BY COUNT(*) DESC`
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SourceTag{}
	for rows.Next() {
		var t SourceTag
		if err := rows.Scan(&t.Name, &t.Count); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// PruneOrphanLocalPlugins 清理旧版 format-1 解析产生的 local:<hash> 孤儿插件（已无任何来源关联）
func (s *Store) PruneOrphanLocalPlugins() (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	orphan := `SELECT p.id FROM plugins p LEFT JOIN plugin_sources ps ON ps.plugin_id = p.id WHERE ps.plugin_id IS NULL AND p.plug_key LIKE 'local:%'`
	if _, err := tx.Exec("DELETE FROM versions WHERE plugin_id IN (" + orphan + ")"); err != nil {
		return 0, err
	}
	if _, err := tx.Exec("DELETE FROM favorites WHERE plugin_id IN (" + orphan + ")"); err != nil {
		return 0, err
	}
	res, err := tx.Exec("DELETE p FROM plugins p LEFT JOIN plugin_sources ps ON ps.plugin_id = p.id WHERE ps.plugin_id IS NULL AND p.plug_key LIKE 'local:%'")
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return n, nil
}

// PluginSources 返回某插件所属的数据源标签
func (s *Store) PluginSources(pluginID int64) ([]string, error) {
	rows, err := s.db.Query(`SELECT source_name FROM plugin_sources WHERE plugin_id=? ORDER BY source_name`, pluginID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var x string
		if err := rows.Scan(&x); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}
func nullTime(t *time.Time) any {
	if t == nil {
		return nil
	}
	return t.UTC().Format(time.RFC3339)
}

// StreamExportPlugins 流式导出所有上架且有来源关联的插件摘要（用于客户端构建本地 Wiki 知识库）
func (s *Store) StreamExportPlugins(ctx context.Context, fn func(model.ExportPlugin) error) error {
	rows, err := s.db.QueryContext(ctx, `SELECT p.plug_key,p.name,p.title,p.title_en,p.owner,p.category,p.categories,p.tags,
		p.description,p.description_en,p.capabilities,p.npm,p.repo_url,p.install_hint,
		p.stars,p.downloads,p.featured,
		EXISTS(SELECT 1 FROM versions v WHERE v.plugin_id=p.id AND v.artifact_ok=1),
		COALESCE((SELECT v.ver FROM versions v WHERE v.plugin_id=p.id ORDER BY v.is_pre ASC, v.id DESC LIMIT 1), ''),
		p.synced_at,
		COALESCE(p.dsh_range,''),COALESCE(p.dsh_peer_ranges,'')
		FROM plugins p
		WHERE p.published=1 AND p.id IN (SELECT plugin_id FROM plugin_sources)
		ORDER BY p.id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	truncDesc := func(s string, max int) string {
		s = strings.TrimSpace(strings.ReplaceAll(s, "\r", " "))
		if utf8.RuneCountInString(s) <= max {
			return s
		}
		r := []rune(s)
		return string(r[:max])
	}
	for rows.Next() {
		var e model.ExportPlugin
		var featured, hasArt int
		var desc, descEn, synced string
		if err := rows.Scan(&e.Key, &e.Name, &e.Title, &e.TitleEn, &e.Owner, &e.Category, &e.Categories, &e.Tags,
			&desc, &descEn, &e.Capabilities, &e.NPM, &e.RepoURL, &e.InstallHint,
			&e.Stars, &e.Downloads, &featured, &hasArt, &e.LatestVersion, &synced,
			&e.DSHRange, &e.DSHPeerRanges); err != nil {
			return err
		}
		e.Description = truncDesc(desc, 600)
		e.DescriptionEn = truncDesc(descEn, 400)
		e.Featured = featured == 1
		e.HasArtifact = hasArt == 1
		switch strings.TrimSpace(e.DSHPeerRanges) {
		case "", "[]", "null":
			e.DSHPeerRanges = ""
		}
		if t, err := time.Parse(time.RFC3339, synced); err == nil {
			e.UpdatedAt = t.UTC().Format("2006-01-02")
		}
		if err := fn(e); err != nil {
			return err
		}
	}
	return rows.Err()
}
