package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"blazehub/internal/model"

	_ "github.com/go-sql-driver/mysql"
)

type Store struct {
	db *sql.DB

	compatRevMu   sync.Mutex
	compatRev     int64
	compatBuildMu sync.Mutex
	compatMeta    map[string]int64
}

// Open 连接 MySQL 并执行迁移。dsn 由 config.DSN() 生成
func Open(dsn string) (*Store, error) {
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(20)
	db.SetMaxIdleConns(10)
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, fmt.Errorf("连接 MySQL 失败: %w", err)
	}
	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, err
	}
	s.loadCompatRev()
	return s, nil
}

func (s *Store) Close() error { return s.db.Close() }
func (s *Store) DB() *sql.DB  { return s.db }

func (s *Store) migrate() error {
	// MySQL: key/type/version/status/size 需转义；TEXT 列不能建普通索引，改用 VARCHAR
	stmts := []string{
		"CREATE TABLE IF NOT EXISTS sources (\n			id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,\n			name VARCHAR(160) NOT NULL,\n			src_type VARCHAR(32) NOT NULL,\n			url VARCHAR(1024) NOT NULL DEFAULT '',\n			enabled TINYINT(1) NOT NULL DEFAULT 1,\n			priority INT NOT NULL DEFAULT 0,\n			token VARCHAR(1024) NOT NULL DEFAULT '',\n			interval_s INT NOT NULL DEFAULT 0,\n			last_sync_at VARCHAR(32) DEFAULT NULL,\n			last_status VARCHAR(32) NOT NULL DEFAULT '',\n			last_error VARCHAR(1024) NOT NULL DEFAULT '',\n			created_at VARCHAR(32) NOT NULL\n		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
		"CREATE TABLE IF NOT EXISTS plugins (\n			id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,\n			plug_key VARCHAR(255) NOT NULL,\n			name VARCHAR(255) NOT NULL DEFAULT '',\n			owner VARCHAR(255) NOT NULL DEFAULT '',\n			title VARCHAR(512) NOT NULL DEFAULT '',\n			title_en VARCHAR(512) NOT NULL DEFAULT '',\n			description TEXT,\n			description_en TEXT,\n			category VARCHAR(64) NOT NULL DEFAULT '',\n			categories TEXT NOT NULL,\n			tags TEXT NOT NULL,\n			repo_url VARCHAR(1024) NOT NULL DEFAULT '',\n			page_url VARCHAR(1024) NOT NULL DEFAULT '',\n			homepage VARCHAR(1024) NOT NULL DEFAULT '',\n			npm VARCHAR(255) NOT NULL DEFAULT '',\n			icon_url VARCHAR(1024) NOT NULL DEFAULT '',\n			icon_local VARCHAR(512) NOT NULL DEFAULT '',\n			screenshots TEXT NOT NULL,\n			capabilities TEXT NOT NULL,\n			install_hint VARCHAR(1024) NOT NULL DEFAULT '',\n			source_ids TEXT NOT NULL,\n			stars INT NOT NULL DEFAULT 0,\n			downloads BIGINT NOT NULL DEFAULT 0,\n			published TINYINT(1) NOT NULL DEFAULT 1,\n			featured TINYINT(1) NOT NULL DEFAULT 0,\n			local_edit TINYINT(1) NOT NULL DEFAULT 0,\n			created_at VARCHAR(32) NOT NULL,\n			updated_at VARCHAR(32) NOT NULL,\n			synced_at VARCHAR(32) NOT NULL,\n			UNIQUE KEY uq_plugins_key (plug_key),\n			KEY idx_plugins_category (category),\n			KEY idx_plugins_stars (stars),\n			KEY idx_plugins_featured (featured),\n			KEY idx_plugins_published (published)\n		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
		"CREATE TABLE IF NOT EXISTS versions (\n			id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,\n			plugin_id BIGINT NOT NULL,\n			ver VARCHAR(128) NOT NULL,\n			repo_ref VARCHAR(256) NOT NULL DEFAULT '',\n			npm VARCHAR(255) NOT NULL DEFAULT '',\n			install_spec VARCHAR(1024) NOT NULL DEFAULT '',\n			source_url VARCHAR(1024) NOT NULL DEFAULT '',\n			local_path VARCHAR(512) NOT NULL DEFAULT '',\n			file_size BIGINT NOT NULL DEFAULT 0,\n			sha256 VARCHAR(64) NOT NULL DEFAULT '',\n			artifact_ok TINYINT(1) NOT NULL DEFAULT 0,\n			released_at VARCHAR(32) DEFAULT NULL,\n			is_pre TINYINT(1) NOT NULL DEFAULT 0,\n			created_at VARCHAR(32) NOT NULL,\n			UNIQUE KEY uq_versions_plugin_ver (plugin_id, ver),\n			KEY idx_versions_plugin (plugin_id)\n		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
		"CREATE TABLE IF NOT EXISTS sync_logs (\n			id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,\n			source_id BIGINT NOT NULL DEFAULT 0,\n			source_name VARCHAR(160) NOT NULL DEFAULT '',\n			started_at VARCHAR(32) NOT NULL,\n			ended_at VARCHAR(32) DEFAULT NULL,\n			sync_status VARCHAR(32) NOT NULL,\n			fetched INT NOT NULL DEFAULT 0,\n			added INT NOT NULL DEFAULT 0,\n			updated INT NOT NULL DEFAULT 0,\n			skipped INT NOT NULL DEFAULT 0,\n			message VARCHAR(1024) NOT NULL DEFAULT ''\n		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
		"CREATE TABLE IF NOT EXISTS settings (\n			plug_key VARCHAR(128) NOT NULL PRIMARY KEY,\n			value TEXT NOT NULL\n		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
		"CREATE TABLE IF NOT EXISTS plugin_sources (\n\t\t\tplugin_id BIGINT NOT NULL,\n\t\t\tsource_name VARCHAR(160) NOT NULL,\n\t\t\tPRIMARY KEY (plugin_id, source_name),\n\t\t\tKEY idx_ps_source (source_name)\n\t\t) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
		"CREATE TABLE IF NOT EXISTS install_events (\n			id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,\n			plugin_id BIGINT NOT NULL DEFAULT 0,\n			ver VARCHAR(128) NOT NULL DEFAULT '',\n			profile VARCHAR(64) NOT NULL DEFAULT '',\n			client_ip VARCHAR(64) NOT NULL DEFAULT '',\n			created_at VARCHAR(32) NOT NULL\n		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
		"CREATE TABLE IF NOT EXISTS submissions (\n\t\t\tid BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,\n\t\t\trepo_url VARCHAR(512) NOT NULL DEFAULT '',\n\t\t\tplugin_key VARCHAR(255) NOT NULL DEFAULT '',\n\t\t\towner VARCHAR(160) NOT NULL DEFAULT '',\n\t\t\trepo_name VARCHAR(160) NOT NULL DEFAULT '',\n\t\t\tstatus VARCHAR(32) NOT NULL DEFAULT '',\n\t\t\tmessage VARCHAR(1024) NOT NULL DEFAULT '',\n\t\t\tclient_ip VARCHAR(64) NOT NULL DEFAULT '',\n\t\t\tcreated_at VARCHAR(32) NOT NULL,\n\t\t\tKEY idx_submissions_plugin (plugin_key)\n\t\t) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
		"CREATE TABLE IF NOT EXISTS users (\n\t\t\tid BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,\n\t\t\tdsh_user_id VARCHAR(191) NOT NULL,\n\t\t\tname VARCHAR(255) NOT NULL DEFAULT '',\n\t\t\tavatar VARCHAR(1024) NOT NULL DEFAULT '',\n\t\t\tcontact VARCHAR(255) NOT NULL DEFAULT '',\n\t\t\tcreated_at VARCHAR(32) NOT NULL,\n\t\t\tupdated_at VARCHAR(32) NOT NULL,\n\t\t\tlast_login_at VARCHAR(32) NOT NULL,\n\t\t\tUNIQUE KEY uq_users_dsh (dsh_user_id)\n\t\t) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
		"CREATE TABLE IF NOT EXISTS user_tokens (\n\t\t\ttoken_hash CHAR(64) NOT NULL PRIMARY KEY,\n\t\t\tuser_id BIGINT NOT NULL,\n\t\t\tlabel VARCHAR(255) NOT NULL DEFAULT '',\n\t\t\tcreated_at VARCHAR(32) NOT NULL,\n\t\t\tlast_used_at VARCHAR(32) NOT NULL,\n\t\t\tKEY idx_ut_user (user_id)\n\t\t) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
		"CREATE TABLE IF NOT EXISTS favorites (\n\t\t\tuser_id BIGINT NOT NULL,\n\t\t\tplugin_id BIGINT NOT NULL,\n\t\t\tcreated_at VARCHAR(32) NOT NULL,\n\t\t\tPRIMARY KEY (user_id, plugin_id),\n\t\t\tKEY idx_fav_plugin (plugin_id)\n\t\t) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
	}
	for _, stmt := range stmts {
		if _, err := s.db.Exec(stmt); err != nil {
			return fmt.Errorf("migrate: %w | %s", err, stmt)
		}
	}
	return s.migrateCompat()
}

// migrateCompat 兼容性元数据字段与兼容缓存表（老库升级时补列）
func (s *Store) migrateCompat() error {
	cols := []struct{ name, ddl string }{
		// dsh_range 用 TEXT：部分插件把历史版本逐个写进 engines.dsh，范围字符串可超过 1KB
		{"dsh_range", "ALTER TABLE plugins ADD COLUMN dsh_range TEXT NULL"},
		{"dsh_peer_ranges", "ALTER TABLE plugins ADD COLUMN dsh_peer_ranges TEXT NULL"},
		{"compat_ver", "ALTER TABLE plugins ADD COLUMN compat_ver VARCHAR(128) NOT NULL DEFAULT ''"},
		{"compat_src", "ALTER TABLE plugins ADD COLUMN compat_src VARCHAR(24) NOT NULL DEFAULT ''"},
		{"compat_at", "ALTER TABLE plugins ADD COLUMN compat_at VARCHAR(32) NOT NULL DEFAULT ''"},
	}
	for _, c := range cols {
		var cnt int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='plugins' AND column_name=?`, c.name).Scan(&cnt); err != nil {
			return err
		}
		if cnt == 0 {
			if _, err := s.db.Exec(c.ddl); err != nil {
				return fmt.Errorf("migrate plugins.%s: %w", c.name, err)
			}
		}
	}
	// 早期版本把 dsh_range 建成了 VARCHAR(512)，升级为 TEXT 避免超长范围写入失败
	var dtype string
	if err := s.db.QueryRow(`SELECT data_type FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='plugins' AND column_name='dsh_range'`).Scan(&dtype); err == nil {
		switch strings.ToLower(dtype) {
		case "text", "mediumtext", "longtext":
		default:
			if _, err := s.db.Exec(`ALTER TABLE plugins MODIFY COLUMN dsh_range TEXT NULL`); err != nil {
				return fmt.Errorf("migrate plugins.dsh_range to TEXT: %w", err)
			}
		}
	}
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS plugin_compat_cache (
			dsh_version VARCHAR(64) NOT NULL,
			plugin_id BIGINT NOT NULL,
			ok TINYINT(1) NOT NULL DEFAULT 1,
			PRIMARY KEY (dsh_version, plugin_id),
			KEY idx_pcc_ok (dsh_version, ok)
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
		`CREATE TABLE IF NOT EXISTS plugin_compat_meta (
			dsh_version VARCHAR(64) NOT NULL PRIMARY KEY,
			rev BIGINT NOT NULL DEFAULT 0,
			built_at VARCHAR(32) NOT NULL DEFAULT ''
		) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
	}
	for _, stmt := range stmts {
		if _, err := s.db.Exec(stmt); err != nil {
			return fmt.Errorf("migrate compat: %w", err)
		}
	}
	return nil
}

func (s *Store) loadCompatRev() {
	s.compatMeta = map[string]int64{}
	var v string
	if err := s.db.QueryRow(`SELECT value FROM settings WHERE plug_key='compat_rev'`).Scan(&v); err == nil {
		if n, e := strconv.ParseInt(v, 10, 64); e == nil {
			s.compatRev = n
		}
	}
}

// CompatRev 当前兼容元数据版本号（元数据变更后递增，用于失效兼容缓存）
func (s *Store) CompatRev() int64 {
	s.compatRevMu.Lock()
	defer s.compatRevMu.Unlock()
	return s.compatRev
}

// BumpCompatRev 元数据更新后递增版本号并持久化
func (s *Store) BumpCompatRev() error {
	s.compatRevMu.Lock()
	s.compatRev++
	rev := s.compatRev
	s.compatRevMu.Unlock()
	_, err := s.db.Exec(`INSERT INTO settings(plug_key,value) VALUES('compat_rev',?) ON DUPLICATE KEY UPDATE value=VALUES(value)`, strconv.FormatInt(rev, 10))
	return err
}

// ---------- 时间辅助 ----------
func nowStr() string { return time.Now().UTC().Format(time.RFC3339) }
func parseTime(v sql.NullString) *time.Time {
	if !v.Valid || v.String == "" {
		return nil
	}
	t, err := time.Parse(time.RFC3339, v.String)
	if err != nil {
		return nil
	}
	return &t
}

// ---------- Sources ----------
func (s *Store) ListSources() ([]model.Source, error) {
	rows, err := s.db.Query(`SELECT id,name,src_type,url,enabled,priority,token,interval_s,last_sync_at,last_status,last_error,created_at FROM sources ORDER BY priority DESC,id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Source{}
	for rows.Next() {
		var x model.Source
		var enabled int
		var last, created sql.NullString
		if err := rows.Scan(&x.ID, &x.Name, &x.Type, &x.URL, &enabled, &x.Priority, &x.Token, &x.IntervalS, &last, &x.LastStatus, &x.LastError, &created); err != nil {
			return nil, err
		}
		x.Enabled = enabled == 1
		x.LastSyncAt = parseTime(last)
		if t, e := time.Parse(time.RFC3339, created.String); e == nil {
			x.CreatedAt = t
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

func (s *Store) GetSource(id int64) (*model.Source, error) {
	var x model.Source
	var enabled int
	var last, created sql.NullString
	err := s.db.QueryRow(`SELECT id,name,src_type,url,enabled,priority,token,interval_s,last_sync_at,last_status,last_error,created_at FROM sources WHERE id=?`, id).
		Scan(&x.ID, &x.Name, &x.Type, &x.URL, &enabled, &x.Priority, &x.Token, &x.IntervalS, &last, &x.LastStatus, &x.LastError, &created)
	if err != nil {
		return nil, err
	}
	x.Enabled = enabled == 1
	x.LastSyncAt = parseTime(last)
	if t, e := time.Parse(time.RFC3339, created.String); e == nil {
		x.CreatedAt = t
	}
	return &x, nil
}

func (s *Store) SaveSource(x *model.Source) error {
	enabled := 0
	if x.Enabled {
		enabled = 1
	}
	if x.ID == 0 {
		res, err := s.db.Exec(`INSERT INTO sources(name,src_type,url,enabled,priority,token,interval_s,created_at) VALUES(?,?,?,?,?,?,?,?)`,
			x.Name, x.Type, x.URL, enabled, x.Priority, x.Token, x.IntervalS, nowStr())
		if err != nil {
			return err
		}
		x.ID, _ = res.LastInsertId()
		return nil
	}
	_, err := s.db.Exec(`UPDATE sources SET name=?,src_type=?,url=?,enabled=?,priority=?,token=?,interval_s=? WHERE id=?`,
		x.Name, x.Type, x.URL, enabled, x.Priority, x.Token, x.IntervalS, x.ID)
	return err
}

func (s *Store) DeleteSource(id int64) error {
	_, err := s.db.Exec(`DELETE FROM sources WHERE id=?`, id)
	return err
}

func (s *Store) UpdateSourceSyncState(id int64, status, errMsg string) error {
	t := nowStr()
	_, err := s.db.Exec(`UPDATE sources SET last_sync_at=?,last_status=?,last_error=? WHERE id=?`, t, status, errMsg, id)
	return err
}

// ---------- Sync logs ----------
func (s *Store) StartSyncLog(sourceID int64, name string) (int64, error) {
	res, err := s.db.Exec(`INSERT INTO sync_logs(source_id,source_name,started_at,sync_status) VALUES(?,?,?,'running')`, sourceID, name, nowStr())
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *Store) FinishSyncLog(id int64, status string, fetched, added, updated, skipped int, msg string) error {
	_, err := s.db.Exec(`UPDATE sync_logs SET ended_at=?,sync_status=?,fetched=?,added=?,updated=?,skipped=?,message=? WHERE id=?`,
		nowStr(), status, fetched, added, updated, skipped, msg, id)
	return err
}

func (s *Store) ListSyncLogs(limit int) ([]model.SyncLog, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.db.Query(`SELECT id,source_id,source_name,started_at,ended_at,sync_status,fetched,added,updated,skipped,message FROM sync_logs ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.SyncLog{}
	for rows.Next() {
		var x model.SyncLog
		var started, ended sql.NullString
		if err := rows.Scan(&x.ID, &x.SourceID, &x.SourceName, &started, &ended, &x.Status, &x.Fetched, &x.Added, &x.Updated, &x.Skipped, &x.Message); err != nil {
			return nil, err
		}
		if t, e := time.Parse(time.RFC3339, started.String); e == nil {
			x.StartedAt = t
		}
		x.EndedAt = parseTime(ended)
		out = append(out, x)
	}
	return out, rows.Err()
}

// ---------- Settings ----------
func (s *Store) GetSetting(key string) string {
	var v string
	if err := s.db.QueryRow(`SELECT value FROM settings WHERE plug_key=?`, key).Scan(&v); err != nil {
		return ""
	}
	return v
}

func (s *Store) SetSetting(key, value string) error {
	_, err := s.db.Exec(`INSERT INTO settings(plug_key,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value)`, key, value)
	return err
}

func (s *Store) AllSettings() (map[string]string, error) {
	rows, err := s.db.Query(`SELECT plug_key,value FROM settings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		out[k] = v
	}
	return out, rows.Err()
}

// ---------- Install events ----------
func (s *Store) RecordInstall(pluginID int64, version, profile, ip string) error {
	_, err := s.db.Exec(`INSERT INTO install_events(plugin_id,ver,profile,client_ip,created_at) VALUES(?,?,?,?,?)`, pluginID, version, profile, ip, nowStr())
	return err
}

func (s *Store) CountInstalls() (int64, error) {
	var n int64
	err := s.db.QueryRow(`SELECT COUNT(*) FROM install_events`).Scan(&n)
	return n, err
}

// ---------- 通用：把 []string 转 JSON 字符串 ----------
func JSONArray(items []string) string {
	if items == nil {
		items = []string{}
	}
	b, _ := json.Marshal(items)
	return string(b)
}

func StringArray(s string) []string {
	var out []string
	if s == "" {
		return []string{}
	}
	_ = json.Unmarshal([]byte(s), &out)
	if out == nil {
		return []string{}
	}
	return out
}
