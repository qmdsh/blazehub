package store

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"strings"

	"blazehub/internal/model"
)

// ---------- DSH 绑定用户 / 会话令牌 / 收藏 ----------

func hashToken(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

// UpsertDSHUser 按 DeepSeek 平台用户 ID 创建或更新站内用户
func (s *Store) UpsertDSHUser(dshUserID, name, avatar, contact string) (*model.User, error) {
	now := nowStr()
	_, err := s.db.Exec(`INSERT INTO users(dsh_user_id,name,avatar,contact,created_at,updated_at,last_login_at)
		VALUES(?,?,?,?,?,?,?)
		ON DUPLICATE KEY UPDATE name=VALUES(name),avatar=VALUES(avatar),contact=VALUES(contact),
			updated_at=VALUES(updated_at),last_login_at=VALUES(last_login_at)`,
		dshUserID, name, avatar, contact, now, now, now)
	if err != nil {
		return nil, err
	}
	return s.dshUser(dshUserID)
}

func (s *Store) dshUser(dshUserID string) (*model.User, error) {
	u := &model.User{}
	err := s.db.QueryRow(`SELECT id,dsh_user_id,name,avatar,contact,created_at,last_login_at
		FROM users WHERE dsh_user_id=?`, dshUserID).
		Scan(&u.ID, &u.DSHUserID, &u.Name, &u.Avatar, &u.Contact, &u.CreatedAt, &u.LastLoginAt)
	if err != nil {
		return nil, err
	}
	u.FavoriteCount = s.FavoriteCount(u.ID)
	return u, nil
}

// CreateUserToken 签发长期插件会话令牌（仅存哈希）
func (s *Store) CreateUserToken(userID int64, label string) (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	plain := "bh_" + hex.EncodeToString(buf)
	now := nowStr()
	_, err := s.db.Exec(`INSERT INTO user_tokens(token_hash,user_id,label,created_at,last_used_at) VALUES(?,?,?,?,?)`,
		hashToken(plain), userID, label, now, now)
	if err != nil {
		return "", err
	}
	return plain, nil
}

// UserByToken 用会话令牌找到用户；未找到返回 sql.ErrNoRows
func (s *Store) UserByToken(token string) (*model.User, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return nil, sql.ErrNoRows
	}
	u := &model.User{}
	err := s.db.QueryRow(`SELECT u.id,u.dsh_user_id,u.name,u.avatar,u.contact,u.created_at,u.last_login_at
		FROM user_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=?`, hashToken(token)).
		Scan(&u.ID, &u.DSHUserID, &u.Name, &u.Avatar, &u.Contact, &u.CreatedAt, &u.LastLoginAt)
	if err != nil {
		return nil, err
	}
	_, _ = s.db.Exec(`UPDATE user_tokens SET last_used_at=? WHERE token_hash=?`, nowStr(), hashToken(token))
	u.FavoriteCount = s.FavoriteCount(u.ID)
	return u, nil
}

// RevokeUserToken 注销会话令牌
func (s *Store) RevokeUserToken(token string) error {
	_, err := s.db.Exec(`DELETE FROM user_tokens WHERE token_hash=?`, hashToken(strings.TrimSpace(token)))
	return err
}

// FavoriteCount 用户收藏数
func (s *Store) FavoriteCount(userID int64) int64 {
	var n int64
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM favorites f JOIN plugins p ON p.id=f.plugin_id
		WHERE f.user_id=? AND p.published=1 AND p.id IN (SELECT plugin_id FROM plugin_sources)`, userID).Scan(&n)
	return n
}

// IsFavorite 是否已收藏
func (s *Store) IsFavorite(userID, pluginID int64) (bool, error) {
	var n int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM favorites WHERE user_id=? AND plugin_id=?`, userID, pluginID).Scan(&n)
	return n > 0, err
}

// SetFavorite 添加/移除收藏，返回操作后的收藏状态
func (s *Store) SetFavorite(userID, pluginID int64, on bool) (bool, error) {
	var err error
	if on {
		_, err = s.db.Exec(`INSERT IGNORE INTO favorites(user_id,plugin_id,created_at) VALUES(?,?,?)`, userID, pluginID, nowStr())
	} else {
		_, err = s.db.Exec(`DELETE FROM favorites WHERE user_id=? AND plugin_id=?`, userID, pluginID)
	}
	if err != nil {
		return on, err
	}
	ok, err := s.IsFavorite(userID, pluginID)
	return ok, err
}

// FavoriteKeys 用户已收藏的插件 key 列表
func (s *Store) FavoriteKeys(userID int64) ([]string, error) {
	rows, err := s.db.Query(`SELECT p.plug_key FROM favorites f JOIN plugins p ON p.id=f.plugin_id WHERE f.user_id=?`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

// ListFavorites 用户收藏的插件列表（按收藏时间倒序，支持搜索/分页）
func (s *Store) ListFavorites(userID int64, q string, page, size int) ([]model.PluginListItem, int64, error) {
	where := []string{
		"f.user_id=?",
		"p.published=1",
		"p.id IN (SELECT plugin_id FROM plugin_sources)",
	}
	args := []any{userID}
	q = strings.TrimSpace(q)
	if q != "" {
		like := "%" + q + "%"
		where = append(where, `(p.name LIKE ? OR p.owner LIKE ? OR p.title LIKE ? OR p.title_en LIKE ? OR p.description LIKE ? OR p.description_en LIKE ? OR p.npm LIKE ?)`)
		for i := 0; i < 7; i++ {
			args = append(args, like)
		}
	}
	w := strings.Join(where, " AND ")
	var total int64
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM favorites f JOIN plugins p ON p.id=f.plugin_id WHERE `+w, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 100 {
		size = 24
	}
	args2 := append(append([]any{}, args...), size, (page-1)*size)
	const favCols = `p.id,p.plug_key,p.name,p.owner,p.title,p.title_en,p.description,p.description_en,p.category,p.categories,p.tags,
		p.repo_url,p.page_url,p.homepage,p.npm,p.icon_url,p.icon_local,p.screenshots,p.capabilities,p.install_hint,p.source_ids,
		p.stars,p.downloads,p.published,p.featured,p.local_edit,p.created_at,p.updated_at,p.synced_at,
		COALESCE(p.dsh_range,''),COALESCE(p.dsh_peer_ranges,''),p.compat_ver,p.compat_src,p.compat_at`
	rows, err := s.db.Query(`SELECT `+favCols+` FROM plugins p JOIN favorites f ON f.plugin_id=p.id
		WHERE `+w+` ORDER BY f.created_at DESC, p.id DESC LIMIT ? OFFSET ?`, args2...)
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
	for i := range out {
		var cnt int
		var ok int
		_ = s.db.QueryRow(`SELECT COUNT(*),COALESCE(SUM(artifact_ok),0) FROM versions WHERE plugin_id=?`, out[i].ID).Scan(&cnt, &ok)
		out[i].ArtifactCount = cnt
		out[i].HasArtifact = ok > 0
	}
	return out, total, nil
}
