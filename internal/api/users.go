package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"blazehub/internal/config"
	"blazehub/internal/model"
)

// ---------- DSH 登录用户绑定 / 收藏 ----------

type dshClientMeta struct {
	Version         string `json:"version"`
	Platform        string `json:"platform"`
	Locale          string `json:"locale"`
	TimezoneOffsetS *int   `json:"timezone_offset_s"`
}

type dshProfile struct {
	ID      string
	Name    string
	Avatar  string
	Contact string
}

var (
	errDSHTokenInvalid = errors.New("dsh token invalid")
	errPlatform        = errors.New("platform verify failed")
)

// 平台 WAF 会拦截非浏览器 UA 的请求，交互式终端用浏览器 UA 更稳定（仅用于读取用户本人资料）。
const platformUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

// platformAccountGet 带 DSH 账号头访问平台账号接口，返回 HTTP 状态码与响应体。
func platformAccountGet(cfg *config.Config, path, token string, client dshClientMeta) (int, []byte, error) {
	ac := cfg.DSHAuth
	origin, err := normalizePlatformOrigin(ac.PlatformOrigin, ac.AllowLoopbackHTTP)
	if err != nil {
		return 0, nil, fmt.Errorf("%w: %v", errPlatform, err)
	}
	version := strings.TrimSpace(client.Version)
	if version == "" {
		version = ac.ClientVersion
	}
	if version == "" {
		version = "0.3.0-rc.2"
	}
	platform := "web"
	switch strings.TrimSpace(client.Platform) {
	case "desktop-mac", "darwin":
		platform = "desktop-mac"
	case "desktop-win", "win32":
		platform = "desktop-win"
	case "desktop-linux", "linux":
		platform = "desktop-linux"
	}
	locale := "en_US"
	if strings.HasPrefix(strings.ToLower(client.Locale), "zh") {
		locale = "zh_CN"
	}
	tz := 28800
	if client.TimezoneOffsetS != nil {
		tz = *client.TimezoneOffsetS
	}
	req, err := http.NewRequest(http.MethodGet, origin+path, nil)
	if err != nil {
		return 0, nil, fmt.Errorf("%w: %v", errPlatform, err)
	}
	req.Header.Set("x-dsh-auth-token", token)
	req.Header.Set("x-client-platform", platform)
	req.Header.Set("x-client-version", version)
	req.Header.Set("x-client-locale", locale)
	req.Header.Set("x-client-timezone-offset", strconv.Itoa(tz))
	req.Header.Set("x-client-bundle-id", "")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", platformUserAgent)

	hc := &http.Client{Timeout: time.Duration(ac.HTTPTimeoutS) * time.Second}
	resp, err := hc.Do(req)
	if err != nil {
		return 0, nil, fmt.Errorf("%w: %v", errPlatform, err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 256<<10))
	return resp.StatusCode, body, nil
}

// verifyDSHToken 用 DSH 本地保存的账号 token 调 DeepSeek 平台「当前用户」接口校验身份并读取资料。
// 与 @deepseek-ai/dsh-deepseek-account 的 getProfile 请求保持一致（x-dsh-auth-token + 客户端身份头）。
func verifyDSHToken(cfg *config.Config, token string, client dshClientMeta) (*dshProfile, error) {
	status, body, err := platformAccountGet(cfg, "/auth-api/v0/users/current", token, client)
	if err != nil {
		return nil, err
	}
	if status == http.StatusUnauthorized {
		return nil, errDSHTokenInvalid
	}
	if status != http.StatusOK {
		return nil, fmt.Errorf("%w: HTTP %d", errPlatform, status)
	}

	// 顶层 code 40003 表示授权失效
	var top struct {
		Code int             `json:"code"`
		Msg  string          `json:"msg"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(body, &top); err != nil {
		return nil, fmt.Errorf("%w: invalid json", errPlatform)
	}
	if top.Code == 40003 {
		return nil, errDSHTokenInvalid
	}
	if top.Code != 0 {
		return nil, fmt.Errorf("%w: code %d", errPlatform, top.Code)
	}
	var env struct {
		BizCode int             `json:"biz_code"`
		BizData json.RawMessage `json:"biz_data"`
	}
	if err := json.Unmarshal(top.Data, &env); err != nil {
		return nil, fmt.Errorf("%w: invalid envelope", errPlatform)
	}
	if env.BizCode != 0 {
		return nil, fmt.Errorf("%w: biz_code %d", errPlatform, env.BizCode)
	}
	var user struct {
		ID       string `json:"id"`
		Email    string `json:"email"`
		Mobile   string `json:"mobile"`
		MobileNo string `json:"mobile_number"`
		Profile  *struct {
			Name    string `json:"name"`
			Picture string `json:"picture"`
		} `json:"id_profile"`
	}
	if err := json.Unmarshal(env.BizData, &user); err != nil || strings.TrimSpace(user.ID) == "" {
		return nil, fmt.Errorf("%w: missing user id", errPlatform)
	}
	p := &dshProfile{ID: strings.TrimSpace(user.ID)}
	if user.Profile != nil {
		p.Name = strings.TrimSpace(user.Profile.Name)
		p.Avatar = strings.TrimSpace(user.Profile.Picture)
	}
	switch {
	case strings.TrimSpace(user.Mobile) != "":
		p.Contact = strings.TrimSpace(user.Mobile)
	case strings.TrimSpace(user.MobileNo) != "":
		p.Contact = strings.TrimSpace(user.MobileNo)
	default:
		p.Contact = strings.TrimSpace(user.Email)
	}
	return p, nil
}

// validateDSHTokenViaSummary 通过平台「余额」接口验证 token 是否有效。
// 该接口不会被 WAF 拦截，但不返回用户资料；用于服务端无法直连资料接口时辅助确认令牌真实有效。
func validateDSHTokenViaSummary(cfg *config.Config, token string, client dshClientMeta) error {
	status, body, err := platformAccountGet(cfg, "/api/v0/users/get_user_summary", token, client)
	if err != nil {
		return err
	}
	if status == http.StatusUnauthorized {
		return errDSHTokenInvalid
	}
	if status != http.StatusOK {
		return fmt.Errorf("%w: HTTP %d", errPlatform, status)
	}
	var top struct {
		Code int             `json:"code"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(body, &top); err != nil {
		return fmt.Errorf("%w: invalid json", errPlatform)
	}
	if top.Code == 40003 || top.Code == 40002 {
		return errDSHTokenInvalid
	}
	if top.Code != 0 {
		return fmt.Errorf("%w: code %d", errPlatform, top.Code)
	}
	var env struct {
		BizCode int `json:"biz_code"`
	}
	if err := json.Unmarshal(top.Data, &env); err != nil {
		return fmt.Errorf("%w: invalid envelope", errPlatform)
	}
	if env.BizCode != 0 {
		return fmt.Errorf("%w: biz_code %d", errPlatform, env.BizCode)
	}
	return nil
}

func trimLimit(s string, max int) string {
	s = strings.TrimSpace(s)
	if len(s) > max {
		s = s[:max]
	}
	return s
}

func normalizePlatformOrigin(raw string, allowLoopback bool) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return "", errors.New("invalid platform origin")
	}
	if u.User != nil || u.Path != "" && u.Path != "/" || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("platform origin must be a bare origin")
	}
	loopback := u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"
	if u.Scheme == "https" || (allowLoopback && loopback && u.Scheme == "http") {
		return u.Scheme + "://" + u.Host, nil
	}
	return "", errors.New("platform origin must be HTTPS (or explicitly allowed loopback HTTP)")
}

func bearerToken(r *http.Request) string {
	h := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(h) > 7 && strings.EqualFold(h[:7], "bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

func (a *API) currentUser(r *http.Request) (*model.User, bool) {
	tok := bearerToken(r)
	if tok == "" {
		return nil, false
	}
	u, err := a.store.UserByToken(tok)
	if err != nil {
		return nil, false
	}
	return u, true
}

// POST /api/auth/dsh  { dsh_token, client:{version,platform,locale,timezone_offset_s}, device, client_profile? }
// 用 DSH 登录态换取本站会话令牌；同一 DSH 账号在任何机器上都映射到同一用户与同一份收藏。
// 当云服务器出口被平台 WAF 拦截时，插件可在用户本机读取资料并随 client_profile 传入；
// 服务端仍会用余额接口验证 token 确实有效后再采用该资料。
func (a *API) authDsh(w http.ResponseWriter, r *http.Request) {
	a.holder.ReloadIfChanged()
	cfg := a.holder.Current()
	var req struct {
		DshToken      string        `json:"dsh_token"`
		Client        dshClientMeta `json:"client"`
		Device        string        `json:"device"`
		ClientProfile *struct {
			ID      string `json:"id"`
			Name    string `json:"name"`
			Avatar  string `json:"avatar"`
			Contact string `json:"contact"`
		} `json:"client_profile"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&req); err != nil {
		jsonErr(w, 400, "请求格式错误")
		return
	}
	token := strings.TrimSpace(req.DshToken)
	if token == "" {
		jsonErr(w, 400, "缺少 dsh_token")
		return
	}
	// 开发 Mock 令牌或明显非 token 文本直接拒绝，避免无意义的平台调用
	if strings.HasPrefix(token, "dsh_mock_") || strings.ContainsAny(token, " \t\r\n") {
		jsonOut(w, 401, map[string]any{"error": "dsh_token_invalid", "message": "DSH 登录凭据无效，请在 DSH 中重新登录"})
		return
	}
	prof, err := verifyDSHToken(cfg, token, req.Client)
	if err != nil {
		if errors.Is(err, errDSHTokenInvalid) {
			jsonOut(w, 401, map[string]any{"error": "dsh_token_invalid", "message": "DSH 登录已失效，请在 DSH 中重新登录 DeepSeek 账号"})
			return
		}
		// 降级：插件本机校验结果 + 服务端余额接口确认 token 有效
		hasLocal := req.ClientProfile != nil && strings.TrimSpace(req.ClientProfile.ID) != ""
		if !hasLocal {
			jsonOut(w, 502, map[string]any{"error": "platform_verify_failed", "message": "校验 DSH 登录失败：" + err.Error()})
			return
		}
		if verr := validateDSHTokenViaSummary(cfg, token, req.Client); verr != nil {
			if errors.Is(verr, errDSHTokenInvalid) {
				jsonOut(w, 401, map[string]any{"error": "dsh_token_invalid", "message": "DSH 登录已失效，请在 DSH 中重新登录 DeepSeek 账号"})
				return
			}
			jsonOut(w, 502, map[string]any{"error": "platform_verify_failed", "message": "校验 DSH 登录失败：" + verr.Error()})
			return
		}
		prof = &dshProfile{
			ID:      trimLimit(req.ClientProfile.ID, 191),
			Name:    trimLimit(req.ClientProfile.Name, 255),
			Avatar:  trimLimit(req.ClientProfile.Avatar, 1024),
			Contact: trimLimit(req.ClientProfile.Contact, 255),
		}
	}
	u, err := a.store.UpsertDSHUser(prof.ID, prof.Name, prof.Avatar, prof.Contact)
	if err != nil {
		jsonErr(w, 500, "保存用户失败: "+err.Error())
		return
	}
	label := strings.TrimSpace(req.Device)
	if len(label) > 200 {
		label = label[:200]
	}
	sess, err := a.store.CreateUserToken(u.ID, label)
	if err != nil {
		jsonErr(w, 500, "签发会话失败: "+err.Error())
		return
	}
	jsonOut(w, 200, map[string]any{
		"token":           sess,
		"user":            u,
		"favorites_count": u.FavoriteCount,
	})
}

// GET /api/auth/me
func (a *API) authMe(w http.ResponseWriter, r *http.Request) {
	u, ok := a.currentUser(r)
	if !ok {
		jsonOut(w, 401, map[string]any{"error": "unauthorized", "message": "未绑定或会话已失效"})
		return
	}
	jsonOut(w, 200, map[string]any{"user": u, "favorites_count": u.FavoriteCount})
}

// POST /api/auth/logout
func (a *API) authLogout(w http.ResponseWriter, r *http.Request) {
	if tok := bearerToken(r); tok != "" {
		_ = a.store.RevokeUserToken(tok)
	}
	jsonOut(w, 200, map[string]any{"ok": true})
}

// GET /api/favorites?q=&page=&size=
func (a *API) listFavorites(w http.ResponseWriter, r *http.Request) {
	u, ok := a.currentUser(r)
	if !ok {
		jsonOut(w, 401, map[string]any{"error": "unauthorized", "message": "未绑定 DSH 账号"})
		return
	}
	q := r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	size, _ := strconv.Atoi(q.Get("size"))
	if size <= 0 || size > 100 {
		size = 24
	}
	if page < 1 {
		page = 1
	}
	items, total, err := a.store.ListFavorites(u.ID, q.Get("q"), page, size)
	if err != nil {
		jsonErr(w, 500, err.Error())
		return
	}
	keys, _ := a.store.FavoriteKeys(u.ID)
	jsonOut(w, 200, map[string]any{"items": items, "total": total, "page": page, "size": size, "keys": keys, "user": u})
}

// POST /api/favorites  { key, action?: "toggle"|"add"|"remove" }
func (a *API) toggleFavorite(w http.ResponseWriter, r *http.Request) {
	u, ok := a.currentUser(r)
	if !ok {
		jsonOut(w, 401, map[string]any{"error": "unauthorized", "message": "未绑定 DSH 账号"})
		return
	}
	var req struct {
		Key    string `json:"key"`
		Action string `json:"action"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&req); err != nil {
		jsonErr(w, 400, "请求格式错误")
		return
	}
	key := strings.TrimSpace(req.Key)
	if key == "" {
		jsonErr(w, 400, "缺少 key")
		return
	}
	p, err := a.store.GetPluginByKey(key)
	if err != nil {
		jsonErr(w, 404, "插件不存在")
		return
	}
	cur, _ := a.store.IsFavorite(u.ID, p.ID)
	next := !cur
	switch strings.ToLower(strings.TrimSpace(req.Action)) {
	case "add":
		next = true
	case "remove":
		next = false
	}
	fav, err := a.store.SetFavorite(u.ID, p.ID, next)
	if err != nil {
		jsonErr(w, 500, err.Error())
		return
	}
	jsonOut(w, 200, map[string]any{
		"key":       p.Key,
		"plugin_id": p.ID,
		"favorited": fav,
		"total":     a.store.FavoriteCount(u.ID),
	})
}
