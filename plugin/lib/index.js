/**
 * BlazeHub 客户端插件（Host 半）
 *
 * 能力：
 *  1. 读取 DSH 当前登录的 DeepSeek 账号凭据（ctx.get('deepseekAccount').getPlatformSession()），
 *     交给 BlazeHub 服务端校验后换取站内会话令牌并缓存到 $DSH_HOME/blazehub/session.json
 *  2. 注册同源 HTTP 接口 /blazehub/*：给 DSH 里的市场面板提供账号状态、插件检索、收藏读写代理
 *
 * 账号绑定自动完成：只要 DSH 登录了 DeepSeek 账号，同一账号在任何机器上都会映射到同一个
 * BlazeHub 用户，因此收藏可以跨机器同步。
 */
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'blazehub-client'
export const inject = ['webServer']

const CLIENT_VERSION = '0.3.0-rc.2'

function sha256(s) {
  return createHash('sha256').update(s).digest('hex')
}

function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

function sessionFile() {
  return path.join(dshHome(), 'blazehub', 'session.json')
}

async function loadSession() {
  try {
    const raw = await fs.readFile(sessionFile(), 'utf8')
    const obj = JSON.parse(raw)
    if (obj && typeof obj === 'object') return obj
  } catch {}
  return null
}

async function saveSession(obj) {
  try {
    const file = sessionFile()
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
    await fs.writeFile(file, JSON.stringify(obj, null, 2), { mode: 0o600 })
  } catch (e) {
    console.warn('[blazehub] 保存会话缓存失败:', e && e.message)
  }
}

async function clearSession() {
  try {
    await fs.unlink(sessionFile())
  } catch {}
}

function publicUser(u) {
  if (!u) return null
  return {
    id: u.id,
    name: u.name || '',
    avatar: u.avatar || '',
    contact: u.contact || '',
  }
}

function clientMeta() {
  const platform = process.platform === 'darwin' ? 'desktop-mac'
    : process.platform === 'win32' ? 'desktop-win'
      : 'desktop-linux'
  let locale = 'zh-CN'
  try {
    locale = Intl.DateTimeFormat().resolvedOptions().locale || locale
  } catch {}
  return {
    version: CLIENT_VERSION,
    platform,
    locale,
    timezone_offset_s: -new Date().getTimezoneOffset() * 60,
  }
}

// 在用户本机读取平台账号资料：云服务器出口可能被平台 WAF 拦截，本机通常可直连。
// 失败返回 null，后端仍会自行校验；成功则随绑定请求提交给后端做降级参考。
async function fetchLocalProfile(session) {
  const origin = String((session && session.origin) || 'https://platform.deepseek.com').replace(/\/+$/, '')
  if (!/^https:\/\//i.test(origin) || !session || !session.token) return null
  const meta = clientMeta()
  const headers = {
    'accept': 'application/json',
    'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'x-dsh-auth-token': String(session.token),
    'x-client-platform': meta.platform,
    'x-client-version': meta.version,
    'x-client-locale': /^zh/i.test(meta.locale) ? 'zh_CN' : 'en_US',
    'x-client-timezone-offset': String(meta.timezone_offset_s),
    'x-client-bundle-id': '',
  }
  const extra = session.requestHeaders && typeof session.requestHeaders === 'object' ? session.requestHeaders : null
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      const lk = String(k).toLowerCase()
      if (lk === 'host' || lk === 'content-length' || lk === 'connection' || typeof v !== 'string') continue
      headers[k] = v
    }
  }
  try {
    const res = await fetch(origin + '/auth-api/v0/users/current', { headers, signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    const data = await res.json()
    if (!data || data.code !== 0 || !data.data || data.data.biz_code !== 0) return null
    const u = data.data.biz_data || {}
    const id = String(u.id || '').trim()
    if (!id) return null
    const prof = u.id_profile || {}
    return {
      id,
      name: String(prof.name || ''),
      avatar: String(prof.picture || ''),
      contact: String(u.mobile_number || u.mobile || u.email || ''),
    }
  } catch {
    return null
  }
}

async function fetchJSON(url, opts = {}) {
  const { timeout = 12000, ...init } = opts
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) })
    const text = await res.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {}
    return { ok: res.ok, status: res.status, data }
  } catch (e) {
    const msg = e && e.name === 'TimeoutError' ? '请求超时' : (e && e.message) || 'fetch failed'
    return { ok: false, status: 0, data: null, network: true, error: msg }
  }
}

function sendJSON(res, status, obj) {
  if (res.writableEnded) return
  const body = JSON.stringify(obj)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readJSON(req, limit = 64 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export function apply(ctx, config = {}) {
  const serverUrl = String(config.serverUrl || 'http://127.0.0.1:8899').replace(/\/+$/, '')

  async function readDshAccount() {
    let acct = null
    try {
      acct = typeof ctx.get === 'function' ? ctx.get('deepseekAccount') : ctx.deepseekAccount
    } catch {}
    if (!acct || typeof acct.getPlatformSession !== 'function') {
      return { service: false, session: null }
    }
    try {
      const session = await acct.getPlatformSession()
      return { service: true, session: session || null }
    } catch (e) {
      return { service: true, session: null, error: (e && e.message) || 'getPlatformSession failed' }
    }
  }

  let inflight = null
  // 正在执行的一键安装（同一插件防重复触发）
  const installing = new Map()

  async function ensureBound(force = false) {
    if (inflight) {
      if (!force) return inflight
      try { await inflight } catch {}
    }
    inflight = doEnsureBound(force).finally(() => { inflight = null })
    return inflight
  }

  async function doEnsureBound(force) {
    const { service, session } = await readDshAccount()
    if (!service) {
      return { bound: false, reason: 'no_dsh_account', message: '当前 DSH 未提供账号服务，无法绑定 DeepSeek 账号。' }
    }
    if (!session || !session.token) {
      return { bound: false, reason: 'dsh_signed_out', message: '请先在 DSH 中登录 DeepSeek 账号，然后点击“重新绑定”。' }
    }
    const dshToken = String(session.token)
    if (dshToken.startsWith('dsh_mock_')) {
      return { bound: false, reason: 'dsh_token_invalid', message: 'DSH 当前为开发/未登录凭据，请在 DSH 中登录 DeepSeek 账号。' }
    }
    const dshHash = sha256(dshToken)
    const saved = await loadSession()

    if (!force && saved && saved.serverUrl === serverUrl && saved.dshHash === dshHash && saved.token) {
      const me = await fetchJSON(serverUrl + '/api/auth/me', {
        headers: { Authorization: 'Bearer ' + saved.token },
        timeout: 8000,
      })
      if (me.ok && me.data && me.data.user) {
        return {
          bound: true,
          user: publicUser(me.data.user),
          favorites_count: me.data.favorites_count || 0,
          source: 'cache',
        }
      }
      if (me.network) {
        return { bound: false, reason: 'server_unreachable', message: '无法连接 BlazeHub 服务：' + me.error }
      }
      // 令牌失效（401）或其他异常：清除缓存后重新绑定
      await clearSession()
      if (!me.ok && me.status !== 401) {
        return { bound: false, reason: 'server_error', message: 'BlazeHub 服务返回异常（HTTP ' + me.status + '）' }
      }
    }

    const clientProfile = await fetchLocalProfile(session)
    const payload = { dsh_token: dshToken, client: clientMeta(), device: os.hostname() }
    if (clientProfile) payload.client_profile = clientProfile
    const resp = await fetchJSON(serverUrl + '/api/auth/dsh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      timeout: 20000,
    })
    if (!resp.ok || !resp.data || !resp.data.token) {
      let reason = 'bind_failed'
      let message = '账号绑定失败（HTTP ' + resp.status + '）'
      if (resp.network) {
        reason = 'server_unreachable'
        message = '无法连接 BlazeHub 服务：' + resp.error
      } else if (resp.status === 401) {
        reason = 'dsh_token_invalid'
        message = (resp.data && resp.data.message) || 'DSH 登录已失效，请在 DSH 中重新登录 DeepSeek 账号'
      } else if (resp.status === 502) {
        reason = 'platform_verify_failed'
        message = (resp.data && resp.data.message) || '校验 DSH 登录失败，请稍后重试'
      } else if (resp.data && resp.data.message) {
        message = resp.data.message
      }
      return { bound: false, reason, message }
    }
    const user = publicUser(resp.data.user)
    await saveSession({
      serverUrl,
      token: resp.data.token,
      dshHash,
      user,
      updatedAt: new Date().toISOString(),
    })
    return {
      bound: true,
      user,
      favorites_count: resp.data.favorites_count || 0,
      source: 'fresh',
    }
  }

  // 带用户令牌访问后端：令牌失效时自动用当前 DSH 登录态重新绑定一次
  async function withUser(pathAndQuery, init = {}, retry = true) {
    let bound = await ensureBound(false)
    if (!bound.bound) return { boundFailed: bound }
    let saved = await loadSession()
    if (!saved || !saved.token) {
      bound = await ensureBound(true)
      if (!bound.bound) return { boundFailed: bound }
      saved = await loadSession()
      if (!saved || !saved.token) {
        return { boundFailed: { bound: false, reason: 'bind_failed', message: '账号绑定失败，请重试' } }
      }
    }
    const headers = { ...(init.headers || {}), Authorization: 'Bearer ' + saved.token }
    let r = await fetchJSON(serverUrl + pathAndQuery, { ...init, headers })
    if (r.status === 401 && retry) {
      await clearSession()
      const again = await ensureBound(true)
      if (!again.bound) return { boundFailed: again }
      saved = await loadSession()
      if (saved && saved.token) {
        r = await fetchJSON(serverUrl + pathAndQuery, {
          ...init,
          headers: { ...(init.headers || {}), Authorization: 'Bearer ' + saved.token },
        })
      }
    }
    return r
  }

  function statusPayload(bound) {
    return {
      serverUrl,
      bound: !!bound.bound,
      reason: bound.reason || '',
      message: bound.message || '',
      user: bound.user || null,
      favorites_count: bound.favorites_count || 0,
    }
  }

  // ---------------------------------------------------------------------------
  // 详情弹窗 + 本地一键安装
  // ---------------------------------------------------------------------------

  function artifactCacheDir() {
    return path.join(dshHome(), 'blazehub', 'artifacts')
  }

  // 当前 DSH profile 的信息（已装依赖、目录）
  async function profileInfo() {
    let pc = null
    let pm = null
    try { pc = typeof ctx.get === 'function' ? ctx.get('profileContext') : null } catch {}
    try { pm = typeof ctx.get === 'function' ? ctx.get('pluginManager') : null } catch {}
    let dir = (pc && (pc.dir || (pc.profile && pc.profile.dir))) || (pm && pm.profile && pm.profile.dir) || ''
    let installed = []
    if (dir) {
      try {
        const pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'))
        installed = Object.keys((pkg && pkg.dependencies) || {})
      } catch {}
    }
    return {
      dir,
      name: (dir && path.basename(dir)) || '',
      installed,
      hasManager: !!(pm && typeof pm.installBundle === 'function'),
    }
  }

  // 从插件记录的安装提示中提取可用于 `pnpm add` 的 spec
  function sourceInstallSpec(p) {
    const hint = String((p && p.install_hint) || '')
    const m = /(?:^|\s)add\s+(.+)$/.exec(hint)
    if (m) {
      const spec = m[1].trim().split(/\s+/)[0]
      if (spec && !spec.startsWith('-')) return spec
    }
    if (p && p.npm) return String(p.npm)
    if (p && p.repo_url && /^(https?:\/\/|github:|git@|gitlab:|bitbucket:)/i.test(String(p.repo_url))) return String(p.repo_url)
    return ''
  }

  // 下载本地镜像制品到 $DSH_HOME/blazehub/artifacts（持久化缓存，供 pnpm 引用）
  async function ensureArtifactFile(v) {
    const dir = artifactCacheDir()
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    const safeVer = String(v.version || '').replace(/[^0-9A-Za-z._-]+/g, '_') || 'ver'
    const file = path.join(dir, `artifact-${v.id}-${safeVer}.tgz`)
    try {
      const st = await fs.stat(file)
      if (st.isFile() && st.size > 64) return file
    } catch {}
    const res = await fetch(`${serverUrl}/api/artifacts/${v.id}/download`, {
      signal: AbortSignal.timeout(180000),
    })
    if (!res.ok) throw new Error('下载本地制品失败（HTTP ' + res.status + '）')
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length < 64 || buf[0] !== 0x1f || buf[1] !== 0x8b) throw new Error('本地制品内容无效')
    const tmp = `${file}.part-${process.pid}-${Date.now()}`
    await fs.writeFile(tmp, buf, { mode: 0o600 })
    await fs.rename(tmp, file)
    return file
  }

  const INSTALL_ERROR_TEXT = {
    'already-installed': '该插件已经安装过了，无需重复安装',
    'incompatible-version': '与当前 DSH 版本不兼容，已取消安装',
    'not-bundle': '该包不是 DSH 插件（缺少 bundle 声明），未安装',
    'invalid-spec': '插件安装地址无效',
    'ambiguous-install': '安装来源不明确，无法安装',
    'unsupported-platform': '该插件不支持当前系统平台',
    'unexpected-package': '安装内容与预期不符，已自动回滚',
    'stale-approval': '构建脚本授权已过期，请重试',
    'stop-profile': '当前 DSH profile 已停止，无法安装',
    'operation-error': '安装过程中出现错误',
  }

  function summarizeInstall(result, extra) {
    const app = (result && result.application) || ''
    const code = result && result.error && result.error.code
    const base = {
      application: app,
      bundle: (result && result.bundle) || '',
      version: (result && result.version) || extra.version || '',
      mode: extra.mode,
      spec: extra.mode === 'source' ? extra.spec : '',
    }
    if (app === 'applied' || app === 'overridden') {
      return { ...base, ok: true, message: '安装成功，已启用' }
    }
    if (app === 'restart-required') {
      return { ...base, ok: true, message: '安装成功，重启 DSH 后生效' }
    }
    if (app === 'cancelled') {
      return { ...base, ok: false, error: 'cancelled', message: '安装已取消' }
    }
    let msg = INSTALL_ERROR_TEXT[code] || '安装失败'
    if (result && Array.isArray(result.pendingBuilds) && result.pendingBuilds.length) {
      msg += '（该插件包含待批准的构建脚本：' + result.pendingBuilds.join('、') + '，未自动放行）'
    }
    return {
      ...base,
      ok: false,
      error: code || 'operation-error',
      message: msg,
      diagnostic: (result && result.error && result.error.diagnostic) || '',
    }
  }

  async function doInstall(key) {
    const dresp = await fetchJSON(`${serverUrl}/api/plugins/${encodeURIComponent(key)}`, { timeout: 15000 })
    if (!dresp.ok || !dresp.data) {
      if (dresp.network) return { ok: false, error: 'server_unreachable', message: '无法连接 BlazeHub 服务：' + dresp.error }
      return { ok: false, error: 'not_found', message: dresp.status === 404 ? '插件不存在或已下架' : '获取插件信息失败（HTTP ' + dresp.status + '）' }
    }
    const detail = dresp.data
    const p = detail.plugin || {}
    const versions = detail.versions || []
    const art = versions.find((v) => v && v.artifact_ok)
    let spec = ''
    let mode = ''
    let version = ''
    let artifactError = ''
    if (art) {
      try {
        spec = await ensureArtifactFile(art)
        mode = 'artifact'
        version = art.version || ''
      } catch (e) {
        artifactError = (e && e.message) || '下载失败'
        spec = ''
      }
    }
    if (!spec) {
      spec = sourceInstallSpec(p)
      mode = 'source'
      version = (versions[0] && versions[0].version) || ''
    }
    if (!spec) {
      return {
        ok: false,
        error: 'no_install_source',
        message: artifactError ? '下载本地制品失败（' + artifactError + '），且没有可用的源站安装地址' : '该插件尚未完成本地镜像，也没有可用的源站安装地址',
      }
    }
    let pm = null
    try { pm = typeof ctx.get === 'function' ? ctx.get('pluginManager') : null } catch {}
    if (!pm || typeof pm.installBundle !== 'function') {
      return {
        ok: false,
        error: 'unsupported',
        message: '当前 DSH 运行环境未提供插件管理服务，请到「设置 → 插件 → 添加插件」手动安装',
      }
    }
    let result
    try {
      result = await pm.installBundle(spec, { requestId: randomUUID() })
    } catch (e) {
      return {
        ok: false,
        error: 'install_failed',
        mode,
        message: '安装失败：' + ((e && e.message) || '未知错误'),
      }
    }
    const out = summarizeInstall(result, { mode, version, spec })
    if (artifactError && mode === 'source') out.artifact_error = artifactError
    return out
  }

  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://dsh.local')
    const sub = url.pathname.slice('/blazehub'.length).replace(/\/+$/, '') || '/'
    const method = (req.method || 'GET').toUpperCase()

    if ((sub === '/status' || sub === '/') && method === 'GET') {
      const bound = await ensureBound(false)
      return sendJSON(res, 200, statusPayload(bound))
    }

    if (sub === '/rebind' && method === 'POST') {
      const bound = await ensureBound(true)
      return sendJSON(res, 200, statusPayload(bound))
    }

    if (sub === '/plugins' && method === 'GET') {
      const qp = new URLSearchParams()
      for (const key of ['q', 'category', 'source', 'sort', 'page', 'size']) {
        const v = url.searchParams.get(key)
        if (v !== null) qp.set(key, v)
      }
      const r = await fetchJSON(serverUrl + '/api/plugins?' + qp.toString())
      if (!r.ok) {
        return sendJSON(res, r.network ? 502 : r.status, {
          error: r.network ? 'server_unreachable' : 'upstream_error',
          message: r.network ? '无法连接 BlazeHub 服务：' + r.error : 'BlazeHub 服务返回异常',
        })
      }
      return sendJSON(res, 200, r.data)
    }

    if (sub === '/categories' && method === 'GET') {
      const qp = new URLSearchParams()
      const source = url.searchParams.get('source')
      if (source) qp.set('source', source)
      const r = await fetchJSON(serverUrl + '/api/categories?' + qp.toString())
      if (!r.ok) return sendJSON(res, r.network ? 502 : r.status, { error: 'upstream_error', message: '获取分类失败' })
      return sendJSON(res, 200, r.data)
    }

    if (sub === '/sources' && method === 'GET') {
      const r = await fetchJSON(serverUrl + '/api/sources')
      if (!r.ok) return sendJSON(res, r.network ? 502 : r.status, { error: 'upstream_error', message: '获取数据源失败' })
      return sendJSON(res, 200, r.data)
    }

    if (sub === '/detail' && method === 'GET') {
      const key = (url.searchParams.get('key') || '').trim()
      if (!key) return sendJSON(res, 400, { error: 'bad_request', message: '缺少插件 key' })
      const r = await fetchJSON(`${serverUrl}/api/plugins/${encodeURIComponent(key)}`, { timeout: 15000 })
      if (!r.ok) {
        return sendJSON(res, r.network ? 502 : (r.status || 502), {
          error: r.network ? 'server_unreachable' : 'upstream_error',
          message: r.network ? '无法连接 BlazeHub 服务：' + r.error : (r.status === 404 ? '插件不存在' : '获取插件详情失败'),
        })
      }
      return sendJSON(res, 200, r.data)
    }

    if (sub === '/installed' && method === 'GET') {
      const info = await profileInfo()
      return sendJSON(res, 200, { installed: info.installed, profile: info.name, has_manager: info.hasManager })
    }

    if (sub === '/install' && method === 'POST') {
      if (req.headers['content-type'] && !/^application\/json\b/i.test(String(req.headers['content-type']))) {
        return sendJSON(res, 415, { error: 'bad_request', message: '请求格式错误' })
      }
      let body
      try {
        body = await readJSON(req)
      } catch (e) {
        return sendJSON(res, 400, { error: 'bad_request', message: '请求格式错误' })
      }
      const key = body && typeof body.key === 'string' ? body.key.trim() : ''
      if (!key) return sendJSON(res, 400, { error: 'bad_request', message: '缺少插件 key' })
      if (installing.has(key)) {
        return sendJSON(res, 409, { error: 'installing', message: '该插件正在安装中，请稍候' })
      }
      const task = doInstall(key)
        .catch((e) => ({ ok: false, error: 'install_failed', message: '安装失败：' + ((e && e.message) || '未知错误') }))
        .finally(() => { installing.delete(key) })
      installing.set(key, task)
      const result = await task
      return sendJSON(res, 200, result)
    }

    if (sub === '/favorites' && method === 'GET') {
      const qp = new URLSearchParams()
      for (const key of ['q', 'page', 'size']) {
        const v = url.searchParams.get(key)
        if (v !== null) qp.set(key, v)
      }
      const r = await withUser('/api/favorites?' + qp.toString())
      if (r.boundFailed) {
        return sendJSON(res, 401, {
          error: 'not_bound',
          reason: r.boundFailed.reason || '',
          message: r.boundFailed.message || '未绑定 DSH 账号',
        })
      }
      if (r.network) return sendJSON(res, 502, { error: 'server_unreachable', message: '无法连接 BlazeHub 服务：' + r.error })
      if (!r.ok) return sendJSON(res, r.status || 500, r.data || { error: 'upstream_error', message: '读取收藏失败' })
      return sendJSON(res, 200, r.data)
    }

    if (sub === '/favorites' && method === 'POST') {
      let body
      try {
        body = await readJSON(req)
      } catch (e) {
        return sendJSON(res, 400, { error: 'bad_request', message: '请求格式错误' })
      }
      const key = body && typeof body.key === 'string' ? body.key.trim() : ''
      const action = body && typeof body.action === 'string' ? body.action : 'toggle'
      if (!key) return sendJSON(res, 400, { error: 'bad_request', message: '缺少插件 key' })
      const r = await withUser('/api/favorites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key, action }),
      })
      if (r.boundFailed) {
        return sendJSON(res, 401, {
          error: 'not_bound',
          reason: r.boundFailed.reason || '',
          message: r.boundFailed.message || '未绑定 DSH 账号',
        })
      }
      if (r.network) return sendJSON(res, 502, { error: 'server_unreachable', message: '无法连接 BlazeHub 服务：' + r.error })
      if (!r.ok) return sendJSON(res, r.status || 500, r.data || { error: 'upstream_error', message: '收藏操作失败' })
      return sendJSON(res, 200, r.data)
    }

    return sendJSON(res, 404, { error: 'not_found', message: '未知接口' })
  }

  const route = {
    kind: 'prefix',
    path: '/blazehub',
    handler: (req, res) => {
      Promise.resolve(handle(req, res)).catch((e) => {
        console.warn('[blazehub] 请求处理失败:', e && e.message)
        sendJSON(res, 500, { error: 'internal_error', message: '内部错误' })
      })
    },
  }

  let webServer = null
  try {
    webServer = typeof ctx.get === 'function' ? ctx.get('webServer') : ctx.webServer
  } catch {}
  if (!webServer || typeof webServer.register !== 'function') {
    console.warn('[blazehub] 未找到 webServer，跳过 HTTP 接口注册')
    return
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => webServer.register(route))
  } else {
    const dispose = webServer.register(route)
    if (typeof ctx.on === 'function') ctx.on('dispose', dispose)
  }
  // 提前预热绑定（不阻塞启动）
  ensureBound(false).catch(() => {})
  console.log('[blazehub] 已加载，市场地址: ' + serverUrl)
}
