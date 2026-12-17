package store

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"blazehub/internal/compat"
)

// CompatCandidate 等待补全兼容元数据的插件
type CompatCandidate struct {
	ID          int64
	NPM         string
	PlugKey     string
	RepoURL     string
	InstallHint string
}

// NPMCompatCandidates 取待检查 npm 最新清单的插件（按 stars 降序，优先热门；7 天后重查）
func (s *Store) NPMCompatCandidates(limit int) ([]CompatCandidate, error) {
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	cutoff := time.Now().Add(-7 * 24 * time.Hour).UTC().Format(time.RFC3339)
	rows, err := s.db.Query(`SELECT id,npm FROM plugins
		WHERE npm<>'' AND published=1 AND id IN (SELECT plugin_id FROM plugin_sources)
		AND (compat_at='' OR compat_at<?)
		ORDER BY stars DESC, id DESC LIMIT ?`, cutoff, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CompatCandidate{}
	for rows.Next() {
		var c CompatCandidate
		if err := rows.Scan(&c.ID, &c.NPM); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// GitHubCompatCandidates 取没有 npm 包、也没有 catalog 版本要求的 GitHub 插件，读取仓库 package.json 补全
func (s *Store) GitHubCompatCandidates(limit int) ([]CompatCandidate, error) {
	if limit <= 0 || limit > 1000 {
		limit = 200
	}
	cutoff := time.Now().Add(-14 * 24 * time.Hour).UTC().Format(time.RFC3339)
	rows, err := s.db.Query(`SELECT id,plug_key,repo_url,install_hint FROM plugins
		WHERE (npm IS NULL OR npm='') AND published=1 AND id IN (SELECT plugin_id FROM plugin_sources)
		AND (dsh_range IS NULL OR dsh_range='') AND (dsh_peer_ranges IS NULL OR dsh_peer_ranges='' OR dsh_peer_ranges='[]')
		AND (compat_at='' OR compat_at<?)
		AND (repo_url LIKE '%github.com%' OR plug_key LIKE '%/%')
		ORDER BY stars DESC, id DESC LIMIT ?`, cutoff, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CompatCandidate{}
	for rows.Next() {
		var c CompatCandidate
		if err := rows.Scan(&c.ID, &c.PlugKey, &c.RepoURL, &c.InstallHint); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// UpdatePluginCompat 写入补全后的兼容元数据（同时设置 compat_at，避免失败项反复重试），
// 并同步刷新已缓存的各 DSH 版本兼容结果，无需整表重建。
// 若新抓取的清单元数据里没有任何版本要求（dshRange 与 peerRanges 均为空），保留已有要求信息，
// 避免某个源缺字段导致原有限制被清空。
func (s *Store) UpdatePluginCompat(id int64, dshRange string, peerRanges []string, compatVer, src string) error {
	s.compatBuildMu.Lock()
	defer s.compatBuildMu.Unlock()

	dshRange = strings.TrimSpace(dshRange)
	peerJSON := "[]"
	if len(peerRanges) > 0 {
		b, err := json.Marshal(peerRanges)
		if err == nil {
			peerJSON = string(b)
		}
	}
	if dshRange == "" && !peerNonEmpty(peerJSON) {
		// 清单元数据无要求：仅记录检查时间与版本信息，保留已有要求
		_, err := s.db.Exec(`UPDATE plugins SET compat_ver=IF(?<>'',?,compat_ver),compat_at=?,compat_src=IF(compat_src='' AND ?<>'',?,compat_src) WHERE id=?`,
			strings.TrimSpace(compatVer), strings.TrimSpace(compatVer), nowStr(), src, src, id)
		if err != nil {
			return err
		}
		return nil
	}
	var oldRange, oldPeers string
	_ = s.db.QueryRow(`SELECT COALESCE(dsh_range,''),COALESCE(dsh_peer_ranges,'') FROM plugins WHERE id=?`, id).Scan(&oldRange, &oldPeers)
	if oldRange == dshRange && oldPeers == peerJSON {
		// 要求未变化，只更新时间与来源，无需刷新兼容缓存
		_, err := s.db.Exec(`UPDATE plugins SET compat_ver=?,compat_src=?,compat_at=? WHERE id=?`,
			strings.TrimSpace(compatVer), src, nowStr(), id)
		return err
	}
	if _, err := s.db.Exec(`UPDATE plugins SET dsh_range=?,dsh_peer_ranges=?,compat_ver=?,compat_src=?,compat_at=? WHERE id=?`,
		dshRange, peerJSON, strings.TrimSpace(compatVer), src, nowStr(), id); err != nil {
		return err
	}
	s.refreshCompatCacheForPlugin(id, dshRange, peerRanges)
	return nil
}

// refreshCompatCacheForPlugin 仅重算单个插件在已缓存 DSH 版本下的兼容结果（调用方需持有 compatBuildMu）
func (s *Store) refreshCompatCacheForPlugin(id int64, dshRange string, peerRanges []string) {
	rows, err := s.db.Query(`SELECT dsh_version FROM plugin_compat_meta`)
	if err != nil {
		return
	}
	var versions []string
	for rows.Next() {
		var v string
		if err := rows.Scan(&v); err == nil && v != "" {
			versions = append(versions, v)
		}
	}
	rows.Close()
	if len(versions) == 0 {
		return
	}
	for _, dv := range versions {
		okc, _, _ := compat.Evaluate(dv, dshRange, peerRanges)
		ok := 0
		if okc {
			ok = 1
		}
		_, _ = s.db.Exec(`INSERT INTO plugin_compat_cache(dsh_version,plugin_id,ok) VALUES(?,?,?)
			ON DUPLICATE KEY UPDATE ok=VALUES(ok)`, dv, id, ok)
	}
}

// CompatSQL 返回按当前 DSH 版本筛选兼容插件的 SQL 条件。
// 未启用过滤或版本为空时返回空条件；prefix 用于联表查询时的列前缀（如 "p."）。
func (s *Store) CompatSQL(prefix, dshVersion string, enabled bool) (string, []any, error) {
	dv := strings.TrimSpace(dshVersion)
	if !enabled || dv == "" || !compat.ValidVersion(dv) {
		return "", nil, nil
	}
	if err := s.EnsureCompatCache(dv); err != nil {
		return "", nil, err
	}
	return fmt.Sprintf("%sid IN (SELECT plugin_id FROM plugin_compat_cache WHERE dsh_version=? AND ok=1)", prefix), []any{dv}, nil
}

// EnsureCompatCache 确保指定 DSH 版本的兼容结果缓存已按最新元数据生成
func (s *Store) EnsureCompatCache(dshVersion string) error {
	curRev := s.CompatRev()
	s.compatBuildMu.Lock()
	defer s.compatBuildMu.Unlock()
	s.compatRevMu.Lock()
	meta, ok := s.compatMeta[dshVersion]
	s.compatRevMu.Unlock()
	if ok && meta == curRev {
		return nil
	}
	// 先查持久化的 meta，避免重启后重复构建
	var dbRev int64
	metaExists := false
	if err := s.db.QueryRow(`SELECT rev FROM plugin_compat_meta WHERE dsh_version=?`, dshVersion).Scan(&dbRev); err == nil {
		metaExists = true
		if dbRev == curRev {
			s.compatRevMu.Lock()
			if s.compatMeta == nil {
				s.compatMeta = map[string]int64{}
			}
			s.compatMeta[dshVersion] = dbRev
			s.compatRevMu.Unlock()
			return nil
		}
	}
	if !metaExists {
		// 限制缓存的 DSH 版本数量，避免客户端传入任意版本号导致表无限膨胀与频繁整表重建
		s.pruneCompatVersions(dshVersion)
	}
	if err := s.rebuildCompatCache(dshVersion, curRev); err != nil {
		return err
	}
	s.compatRevMu.Lock()
	if s.compatMeta == nil {
		s.compatMeta = map[string]int64{}
	}
	s.compatMeta[dshVersion] = curRev
	s.compatRevMu.Unlock()
	return nil
}

// maxCompatVersions 最多同时缓存多少个 DSH 版本的兼容结果
const maxCompatVersions = 16

// pruneCompatVersions 为即将新建的版本腾出位置：超过上限时淘汰最久未构建的版本缓存
func (s *Store) pruneCompatVersions(keep string) {
	rows, err := s.db.Query(`SELECT dsh_version FROM plugin_compat_meta ORDER BY built_at ASC`)
	if err != nil {
		return
	}
	var all []string
	for rows.Next() {
		var v string
		if rows.Scan(&v) == nil && v != "" {
			all = append(all, v)
		}
	}
	rows.Close()
	if len(all) < maxCompatVersions {
		return
	}
	excess := len(all) - maxCompatVersions + 1
	for _, v := range all {
		if excess <= 0 {
			break
		}
		if v == keep {
			continue
		}
		excess--
		_, _ = s.db.Exec(`DELETE FROM plugin_compat_cache WHERE dsh_version=?`, v)
		_, _ = s.db.Exec(`DELETE FROM plugin_compat_meta WHERE dsh_version=?`, v)
		s.compatRevMu.Lock()
		delete(s.compatMeta, v)
		s.compatRevMu.Unlock()
	}
}

func (s *Store) rebuildCompatCache(dshVersion string, rev int64) error {
	rows, err := s.db.Query(`SELECT id,COALESCE(dsh_range,''),COALESCE(dsh_peer_ranges,'') FROM plugins`)
	if err != nil {
		return err
	}
	type entry struct {
		id int64
		ok int
	}
	entries := make([]entry, 0, 28158)
	for rows.Next() {
		var id int64
		var dshRange, peersJSON string
		if err := rows.Scan(&id, &dshRange, &peersJSON); err != nil {
			rows.Close()
			return err
		}
		var peers []string
		if peersJSON != "" && peersJSON != "[]" {
			_ = json.Unmarshal([]byte(peersJSON), &peers)
		}
		okc, _, _ := compat.Evaluate(dshVersion, dshRange, peers)
		v := 0
		if okc {
			v = 1
		}
		entries = append(entries, entry{id: id, ok: v})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM plugin_compat_cache WHERE dsh_version=?`, dshVersion); err != nil {
		return err
	}
	const chunk = 500
	for i := 0; i < len(entries); i += chunk {
		end := i + chunk
		if end > len(entries) {
			end = len(entries)
		}
		var sb strings.Builder
		sb.WriteString(`INSERT INTO plugin_compat_cache(dsh_version,plugin_id,ok) VALUES`)
		args := make([]any, 0, (end-i)*3)
		for j, e := range entries[i:end] {
			if j > 0 {
				sb.WriteByte(',')
			}
			sb.WriteString(`(?,?,?)`)
			args = append(args, dshVersion, e.id, e.ok)
		}
		if _, err := tx.Exec(sb.String(), args...); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`INSERT INTO plugin_compat_meta(dsh_version,rev,built_at) VALUES(?,?,?)
		ON DUPLICATE KEY UPDATE rev=VALUES(rev),built_at=VALUES(built_at)`, dshVersion, rev, nowStr()); err != nil {
		return err
	}
	return tx.Commit()
}
