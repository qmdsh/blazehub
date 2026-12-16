package store

import (
	"time"

	"blazehub/internal/model"
)

func parseStr(s string) time.Time {
	t, _ := time.Parse(time.RFC3339, s)
	return t
}

// AddSourceLink 给插件追加一个来源标签（幂等）
func (s *Store) AddSourceLink(pluginID int64, sourceName string) error {
	_, err := s.db.Exec(`INSERT IGNORE INTO plugin_sources(plugin_id,source_name) VALUES(?,?)`, pluginID, sourceName)
	return err
}

// SetVersionInstallSpec 设置版本的安装 spec（拿到自增 version id 后回填）
func (s *Store) SetVersionInstallSpec(id int64, spec string) error {
	_, err := s.db.Exec(`UPDATE versions SET install_spec=? WHERE id=?`, spec, id)
	return err
}

// InsertSubmission 记录一次用户提交
func (s *Store) InsertSubmission(sub *model.Submission) error {
	res, err := s.db.Exec(`INSERT INTO submissions(repo_url,plugin_key,owner,repo_name,status,message,client_ip,created_at) VALUES(?,?,?,?,?,?,?,?)`,
		sub.RepoURL, sub.PluginKey, sub.Owner, sub.RepoName, sub.Status, sub.Message, sub.ClientIP, nowStr())
	if err != nil {
		return err
	}
	sub.ID, _ = res.LastInsertId()
	return nil
}

// ListSubmissions 最近提交记录
func (s *Store) ListSubmissions(limit int) ([]model.Submission, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.db.Query(`SELECT id,repo_url,plugin_key,owner,repo_name,status,message,client_ip,created_at FROM submissions ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.Submission{}
	for rows.Next() {
		var x model.Submission
		var created string
		if err := rows.Scan(&x.ID, &x.RepoURL, &x.PluginKey, &x.Owner, &x.RepoName, &x.Status, &x.Message, &x.ClientIP, &created); err != nil {
			return nil, err
		}
		x.CreatedAt = parseStr(created)
		out = append(out, x)
	}
	return out, rows.Err()
}
