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
import { promises as fs, existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createAI } from './ai.js'

export const name = 'blazehub-client'
export const inject = ['webServer']

const CLIENT_VERSION = '0.3.0-rc.2'
const PLUGIN_NAME = 'blazehub-client'

function sha256(s) {
  return createHash('sha256').update(s).digest('hex')
}

// 简单的 semver 比较（支持 x.y.z 与 -pre 后缀）
function compareVersions(a, b) {
  const parse = (v) => String(v || '').replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  const n = Math.max(pa.length, pb.length)
  for (let i = 0; i < n; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  const ra = /-/.test(String(a || ''))
  const rb = /-/.test(String(b || ''))
  if (ra !== rb) return ra ? -1 : 1
  const sa = String(a || '')
  const sb = String(b || '')
  if (sa === sb) return 0
  return sa > sb ? 1 : -1
}

// 读取当前正在运行的 BlazeHub 插件包版本
async function readOwnVersion() {
  try {
    const raw = await fs.readFile(new URL('../package.json', import.meta.url), 'utf8')
    const ver = String(JSON.parse(raw).version || '')
    if (ver) return ver
  } catch {}
  try {
    const profilesDir = path.join(dshHome(), 'profiles')
    for (const name of await fs.readdir(profilesDir)) {
      try {
        const raw = await fs.readFile(path.join(profilesDir, name, 'node_modules', PLUGIN_NAME, 'package.json'), 'utf8')
        const ver = String(JSON.parse(raw).version || '')
        if (ver) return ver
      } catch {}
    }
  } catch {}
  return ''
}

function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

// ---------------------------------------------------------------------------
// 探测本机 DSH 运行时版本（与 DSH 自身的插件兼容性判定使用同一来源：
// dsh-app-boot 的 package.json 版本，兜底用 runtime.json 的 desktopVersion / dsh/package.json）
// ---------------------------------------------------------------------------
let cachedDshVersion = { v: '', at: 0, probed: false }

function probeDshVersion() {
  const env = String(process.env.BLAZEHUB_DSH_VERSION || process.env.DSH_VERSION || '').trim()
  if (env && /^\d+\.\d+\.\d+/.test(env)) return env

  const resPaths = []
  try {
    if (process.resourcesPath) resPaths.push(String(process.resourcesPath))
  } catch {}
  try {
    const exe = String(process.execPath || '')
    if (exe) {
      const dir = path.dirname(exe)
      // macOS: .../Contents/MacOS/<exe> -> .../Contents/Resources
      resPaths.push(path.resolve(dir, '..', 'Resources'))
      // Windows / Linux: exe 同级或上级的 resources 目录
      resPaths.push(path.join(dir, 'resources'))
      resPaths.push(path.resolve(dir, '..', 'resources'))
    }
  } catch {}

  const cands = []
  for (const rp of resPaths) {
    cands.push({ file: path.join(rp, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'package.json'), field: 'version' })
    cands.push({ file: path.join(rp, 'app.asar.unpacked', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-app-boot', 'package.json'), field: 'version' })
    cands.push({ file: path.join(rp, 'runtime', 'primary-runtime', 'runtime.json'), field: 'desktopVersion' })
    cands.push({ file: path.join(rp, 'app.asar', 'dsh', 'package.json'), field: 'version' })
  }
  for (const c of cands) {
    try {
      if (!existsSync(c.file)) continue
      const obj = JSON.parse(readFileSync(c.file, 'utf8'))
      const v = String((obj && obj[c.field]) || '').trim()
      if (/^\d+\.\d+\.\d+/.test(v)) return v
    } catch {}
  }
  return ''
}

function dshRuntimeVersion() {
  const now = Date.now()
  const ttl = cachedDshVersion.v ? 10 * 60 * 1000 : 30 * 1000
  if (cachedDshVersion.probed && now - cachedDshVersion.at < ttl) return cachedDshVersion.v
  const v = probeDshVersion()
  cachedDshVersion = { v, at: now, probed: true }
  if (v) console.log('[blazehub] 检测到本机 DSH 运行时版本: ' + v)
  return v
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
  // AI 智能推荐（本地模型 + 本地 Wiki 知识库）
  const ai = createAI({ ctx, serverUrl, dshHome, getDshVersion: dshRuntimeVersion })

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
      dsh_version: dshRuntimeVersion(),
    }
  }

  // 透传兼容过滤参数给服务端：本机 DSH 版本自动注入，客户端只需传 compat=1
  function appendCompatParams(qp, url) {
    const dshParam = String(url.searchParams.get('dsh') || url.searchParams.get('dsh_version') || '').trim()
    const dsh = dshParam || dshRuntimeVersion()
    if (dsh) qp.set('dsh', dsh)
    const compat = url.searchParams.get('compat')
    if (compat !== null && dsh) qp.set('compat', compat)
    return dsh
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
    const versions = {}
    if (dir) {
      try {
        const pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'))
        installed = Object.keys((pkg && pkg.dependencies) || {})
        for (const n of installed) {
          const spec = String(pkg.dependencies[n] || '')
          let ver = ''
          try {
            const raw = await fs.readFile(path.join(dir, 'node_modules', n, 'package.json'), 'utf8')
            ver = String(JSON.parse(raw).version || '')
          } catch {}
          if (!ver) {
            const m = /^v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.\-]+)?)$/.exec(spec.trim())
            if (m) ver = m[1]
          }
          if (ver) versions[n] = ver
        }
      } catch {}
    }
    return {
      dir,
      name: (dir && path.basename(dir)) || '',
      installed,
      versions,
      hasManager: !!(pm && typeof pm.installBundle === 'function'),
    }
  }

  function pluginPackageNames(p) {
    const arr = []
    const base = (s) => {
      let x = String(s || '').trim()
      if (/^@/.test(x)) {
        const slash = x.indexOf('/')
        if (slash < 0) return ''
        const rest = x.slice(slash + 1)
        const at = rest.indexOf('@')
        return '@' + x.slice(1, slash) + '/' + (at >= 0 ? rest.slice(0, at) : rest)
      }
      const at2 = x.indexOf('@')
      return at2 > 0 ? x.slice(0, at2) : x
    }
    if (p && p.npm) arr.push(base(p.npm))
    const hint = String((p && p.install_hint) || '')
    const m = /(?:^|\s)add\s+(.+)$/.exec(hint)
    if (m) arr.push(base(m[1].trim().split(/\s+/)[0]))
    if (p && p.name) arr.push(String(p.name))
    const key = String((p && p.key) || '')
    if (key) arr.push(base(key.split('/').pop()))
    const out = []
    for (const n of arr) if (n && out.indexOf(n) < 0) out.push(n)
    return out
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

  function stripAnsi(s) {
    return String(s || '').replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '')
  }

  // 从 DSH 插件管理器返回的错误对象中提取可读的失败详情（版本要求、本地版本、平台、诊断输出等）
  function failureDetails(code, errObj, pkgResult) {
    const details = []
    const inc = []
    if (errObj && Array.isArray(errObj.incompatible)) inc.push(...errObj.incompatible)
    if (pkgResult && Array.isArray(pkgResult.incompatible)) inc.push(...pkgResult.incompatible)
    const seen = new Set()
    const summary = []
    for (const it of inc) {
      if (!it || typeof it !== 'object') continue
      const nm = String(it.name || '未知插件')
      const ver = it.version ? String(it.version) : ''
      const id = ver ? `${nm}@${ver}` : nm
      if (seen.has(id)) continue
      seen.add(id)
      details.push(`插件：${id}`)
      const reqs = it.requirements && typeof it.requirements === 'object' ? it.requirements : {}
      const reqParts = []
      for (const k of Object.keys(reqs)) {
        const label = k === 'engines.dsh' ? 'DSH 版本' : k
        details.push(`要求 ${label}：${String(reqs[k])}`)
        reqParts.push((k === 'engines.dsh' ? 'DSH 版本 ' : `${k} `) + String(reqs[k]))
      }
      if (it.runtimeVersion) details.push(`本地 DSH 版本：${String(it.runtimeVersion)}`)
      let line = id
      if (reqParts.length) line += ' 要求 ' + reqParts.join('、')
      if (it.runtimeVersion) line += `，但当前 DSH 是 ${String(it.runtimeVersion)}`
      summary.push(line)
    }
    if (errObj && Array.isArray(errObj.platforms) && errObj.platforms.length) {
      details.push('插件支持的平台：' + errObj.platforms.join('、'))
      details.push(`当前运行平台：${process.platform}-${process.arch}`)
    }
    const diag = errObj && errObj.diagnostic ? stripAnsi(errObj.diagnostic).trim() : ''
    if (diag) {
      for (const line of diag.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 6)) {
        details.push(line.slice(0, 400))
      }
    }
    if (!summary.length && pkgResult && pkgResult.output) {
      const lines = stripAnsi(pkgResult.output).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      for (const line of lines.slice(-8)) details.push(line.slice(0, 300))
    }
    if (pkgResult && pkgResult.timedOut) details.push('提示：安装命令长时间无输出，已按超时终止')
    return { summary: summary.join('；'), details: details.slice(0, 16) }
  }

  function summarizeInstall(result, extra) {
    const app = (result && result.application) || ''
    const code = result && result.error && result.error.code
    const upgraded = !!(extra && extra.upgraded)
    const base = {
      application: app,
      bundle: (result && result.bundle) || '',
      version: (result && result.version) || extra.version || '',
      mode: extra.mode,
      spec: extra.mode === 'source' ? extra.spec : '',
    }
    if (upgraded) {
      base.upgraded = true
      base.from = extra.from || ''
      base.to = base.version || extra.version || ''
    }
    if (app === 'applied' || app === 'overridden') {
      return { ...base, ok: true, message: upgraded ? '已从 v' + (extra.from || '?') + ' 更新到 v' + (base.to || '?') + '，已启用' : '安装成功，已启用' }
    }
    if (app === 'restart-required') {
      return { ...base, ok: true, message: upgraded ? '已从 v' + (extra.from || '?') + ' 更新到 v' + (base.to || '?') + '，重启 DSH 后生效' : '安装成功，重启 DSH 后生效' }
    }
    if (app === 'cancelled') {
      return { ...base, ok: false, error: 'cancelled', message: '安装已取消' }
    }
    const fd = failureDetails(code, result && result.error, result && result.packageResult)
    let msg = INSTALL_ERROR_TEXT[code] || '安装失败'
    if (code === 'incompatible-version' && fd.summary) msg += '：' + fd.summary
    if (result && Array.isArray(result.pendingBuilds) && result.pendingBuilds.length) {
      const pending = '该插件包含待批准的构建脚本：' + result.pendingBuilds.join('、') + '，未自动放行'
      msg += '（' + pending + '）'
      fd.details.push(pending)
    }
    return {
      ...base,
      ok: false,
      error: code || 'operation-error',
      message: msg,
      details: fd.details,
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
    // 若本地已安装同名插件，且待安装版本高于本地版本，则先移除旧版本再安装新版本（更新）
    const info = await profileInfo()
    const names = pluginPackageNames(p)
    let installedName = ''
    let installedVersion = ''
    for (const n of names) {
      if (info.installed.indexOf(n) >= 0) {
        installedName = n
        installedVersion = info.versions[n] || ''
        break
      }
    }
    const upgrading = !!(installedName && version && compareVersions(version, installedVersion) > 0)
    const rollbackOld = async () => {
      if (!upgrading) return ''
      const fail = '，恢复原版本 v' + (installedVersion || '?') + ' 也失败了，请在「设置 → 插件」中手动重新添加'
      try {
        const dir = artifactCacheDir()
        const safeVer = String(installedVersion || '').replace(/[^0-9A-Za-z._-]+/g, '_')
        const files = await fs.readdir(dir)
        const hit = files.find((f) => f.startsWith('artifact-') && f.endsWith('-' + safeVer + '.tgz'))
        if (!hit) return '，未找到旧版本 v' + (installedVersion || '?') + ' 的本地制品，请在「设置 → 插件」中手动重新添加'
        const r2 = await pm.installBundle(path.join(dir, hit), { requestId: randomUUID(), expected: { name: installedName, version: installedVersion } })
        if (r2 && (r2.application === 'applied' || r2.application === 'overridden' || r2.application === 'restart-required')) {
          return '，已恢复原版本 v' + installedVersion
        }
        return fail
      } catch {
        return fail
      }
    }
    if (upgrading) {
      if (typeof pm.removeBundle !== 'function') {
        return {
          ok: false,
          error: 'unsupported',
          mode,
          message: '当前 DSH 运行环境不支持自动更新（缺少 removeBundle），请在「设置 → 插件」中移除 v' + (installedVersion || '?') + ' 后重新安装',
        }
      }
      let rr
      try {
        rr = await pm.removeBundle(installedName)
      } catch (e) {
        return { ok: false, error: 'remove_failed', mode, message: '更新失败：移除旧版本 v' + (installedVersion || '?') + ' 失败：' + errorDetail(e) }
      }
      if (!rr || (rr.application !== 'applied' && rr.application !== 'overridden')) {
        return { ok: false, error: 'remove_failed', mode, message: '更新失败：' + changeErrorText('移除旧版本', rr) }
      }
    }
    const installOpts = upgrading
      ? { requestId: randomUUID(), expected: { name: installedName, version } }
      : { requestId: randomUUID() }
    let result
    try {
      result = await pm.installBundle(spec, installOpts)
    } catch (e) {
      const restoreNote = await rollbackOld()
      const ee = e && e.error
      if (ee && ee.code) {
        const code = String(ee.code)
        const fd = failureDetails(code, ee, e && e.packageResult)
        let msg = INSTALL_ERROR_TEXT[code] || ('安装失败：' + ((e && e.message) || '未知错误'))
        if (code === 'incompatible-version' && fd.summary) msg += '：' + fd.summary
        return {
          ok: false,
          error: code,
          mode,
          version,
          message: (upgrading ? '更新失败：' : '') + msg + restoreNote,
          details: fd.details,
          diagnostic: (ee && ee.diagnostic) || '',
        }
      }
      return {
        ok: false,
        error: 'install_failed',
        mode,
        message: (upgrading ? '更新失败：' : '安装失败：') + ((e && e.message) || '未知错误') + restoreNote,
        details: [],
      }
    }
    const out = summarizeInstall(result, { mode, version, spec, upgraded: upgrading, from: installedVersion })
    if (!out.ok && upgrading) {
      const note = await rollbackOld()
      if (note) out.message += note
    }
    if (artifactError && mode === 'source') out.artifact_error = artifactError
    return out
  }

  // ---------------------------------------------------------------------------
  // 市场插件更新自身（remove + install，tarball 来源无法走 updateBundle）
  // ---------------------------------------------------------------------------

  function updateStateFile() {
    return path.join(dshHome(), 'blazehub', 'self-update.json')
  }

  async function readUpdateState() {
    try {
      const raw = await fs.readFile(updateStateFile(), 'utf8')
      const obj = JSON.parse(raw)
      return obj && typeof obj === 'object' ? obj : null
    } catch {
      return null
    }
  }

  async function writeUpdateState(obj) {
    try {
      const file = updateStateFile()
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
      const tmp = `${file}.tmp-${process.pid}`
      await fs.writeFile(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 })
      await fs.rename(tmp, file)
    } catch {}
  }

  function pluginManager() {
    try {
      return typeof ctx.get === 'function' ? ctx.get('pluginManager') : null
    } catch {
      return null
    }
  }

  function errorDetail(e) {
    if (e && e.error && e.error.code) {
      return (INSTALL_ERROR_TEXT[e.error.code] || String(e.error.code)) + (e.error.diagnostic ? '（' + String(e.error.diagnostic).slice(0, 200) + '）' : '')
    }
    return (e && e.message) || '未知错误'
  }

  function changeErrorText(label, r) {
    if (!r) return label + '失败'
    const app = r.application
    if (app === 'applied' || app === 'overridden') return ''
    const code = r.error && r.error.code
    const fd = failureDetails(code, r.error, r.packageResult)
    let msg = INSTALL_ERROR_TEXT[code] || ''
    if (code === 'incompatible-version' && fd.summary) msg += '：' + fd.summary
    if (!msg && r.error && r.error.diagnostic) msg = String(r.error.diagnostic).split('\n')[0].slice(0, 240)
    if (!msg && fd.details.length) msg = fd.details.join('；').slice(0, 300)
    if (!msg) msg = code || app || '未知错误'
    if (code === 'stop-profile' || r.restartReason === 'no-hmr') {
      msg = '当前 DSH 运行环境未启用热更新，请重启 DSH 或在「设置 → 插件」中手动重新添加市场插件'
    }
    if (Array.isArray(r.pendingBuilds) && r.pendingBuilds.length) {
      msg += '（待批准的构建脚本：' + r.pendingBuilds.join('、') + '）'
    }
    return label + '失败：' + msg
  }

  async function selfStatus() {
    const current = await readOwnVersion()
    const info = await profileInfo()
    const pm = pluginManager()
    let latest = ''
    let url = ''
    let error = ''
    const r = await fetchJSON(serverUrl + '/plugin/version.json', { timeout: 8000 })
    if (r.ok && r.data) {
      latest = String(r.data.version || '')
      if (latest) {
        url = r.data.file ? `${serverUrl}/plugin/${String(r.data.file)}` : (r.data.url ? String(r.data.url) : `${serverUrl}/plugin/blazehub-client-${latest}.tgz`)
      }
    } else if (r.network) {
      error = '无法连接 BlazeHub 服务：' + r.error
    } else {
      error = '检查更新失败（HTTP ' + r.status + '）'
    }
    if (!url) url = serverUrl + '/plugin/blazehub-client-latest.tgz'
    const last = await readUpdateState()
    let lastUpdate = null
    if (last && last.status && last.status !== 'running' && !last.acked) lastUpdate = last
    return {
      current,
      latest,
      has_update: !!(latest && compareVersions(latest, current) > 0),
      url,
      installed: info.installed.indexOf(PLUGIN_NAME) >= 0,
      can_update: !!(pm && typeof pm.removeBundle === 'function' && typeof pm.installBundle === 'function'),
      profile: info.name,
      error,
      last_update: lastUpdate,
    }
  }

  let selfUpdating = false

  async function runSelfUpdate(pm, from, to, url) {
    let removed = false
    try {
      await writeUpdateState({ status: 'running', from, to, message: '正在移除旧版本 v' + from + '…', updatedAt: new Date().toISOString() })
      let rr
      try {
        rr = await pm.removeBundle(PLUGIN_NAME)
      } catch (e) {
        throw new Error('移除旧版本失败：' + errorDetail(e))
      }
      if (!rr || (rr.application !== 'applied' && rr.application !== 'overridden')) {
        throw new Error(changeErrorText('移除旧版本', rr))
      }
      removed = true
      await writeUpdateState({ status: 'running', from, to, message: '正在安装新版本 v' + to + '…', updatedAt: new Date().toISOString() })
      let ir
      try {
        ir = await pm.installBundle(url, { requestId: randomUUID(), expected: { name: PLUGIN_NAME, version: to } })
      } catch (e) {
        throw new Error('安装新版本失败：' + errorDetail(e))
      }
      const okInstall = ir && (ir.application === 'applied' || ir.application === 'overridden' || ir.application === 'restart-required')
      if (!okInstall) {
        throw new Error(changeErrorText('安装新版本', ir))
      }
      const installedVer = (ir && ir.version) || to
      const needRestart = ir.application === 'restart-required'
      await writeUpdateState({
        status: 'done',
        from,
        to: installedVer,
        needs_restart: needRestart,
        message: needRestart ? '新版本 v' + installedVer + ' 已安装，重启 DSH 后生效' : '市场插件已更新到 v' + installedVer,
        finishedAt: new Date().toISOString(),
      })
    } catch (e) {
      let restore = ''
      if (removed) {
        try {
          const restoreUrl = `${serverUrl}/plugin/blazehub-client-${from}.tgz`
          const rr2 = await pm.installBundle(restoreUrl, { requestId: randomUUID(), expected: { name: PLUGIN_NAME, version: from } })
          if (rr2 && (rr2.application === 'applied' || rr2.application === 'overridden' || rr2.application === 'restart-required')) {
            restore = '，已恢复原版本 v' + from
          } else {
            restore = '，恢复原版本也失败了，请在「设置 → 插件」中手动重新添加'
          }
        } catch {
          restore = '，恢复原版本也失败了，请在「设置 → 插件」中手动重新添加'
        }
      }
      await writeUpdateState({
        status: 'failed',
        from,
        to,
        message: ((e && e.message) || '更新失败') + restore,
        finishedAt: new Date().toISOString(),
      })
    } finally {
      selfUpdating = false
    }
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
      appendCompatParams(qp, url)
      const r = await fetchJSON(serverUrl + '/api/plugins?' + qp.toString())
      if (!r.ok) {
        return sendJSON(res, r.network ? 502 : r.status, {
          error: r.network ? 'server_unreachable' : 'upstream_error',
          message: r.network ? '无法连接 BlazeHub 服务：' + r.error : 'BlazeHub 服务返回异常',
        })
      }
      return sendJSON(res, 200, r.data)
    }

    if (sub === '/facets' && method === 'GET') {
      const qp = new URLSearchParams()
      for (const key of ['q', 'category', 'source']) {
        const v = url.searchParams.get(key)
        if (v !== null) qp.set(key, v)
      }
      appendCompatParams(qp, url)
      const r = await fetchJSON(serverUrl + '/api/facets?' + qp.toString())
      if (!r.ok) {
        return sendJSON(res, r.network ? 502 : r.status, {
          error: r.network ? 'server_unreachable' : 'upstream_error',
          message: r.network ? '无法连接 BlazeHub 服务：' + r.error : '获取筛选标签失败',
        })
      }
      return sendJSON(res, 200, r.data)
    }

    if (sub === '/compat' && method === 'GET') {
      const v = dshRuntimeVersion()
      return sendJSON(res, 200, { dsh_version: v, supported: !!v })
    }

    if (sub === '/categories' && method === 'GET') {
      const qp = new URLSearchParams()
      const source = url.searchParams.get('source')
      if (source) qp.set('source', source)
      appendCompatParams(qp, url)
      const r = await fetchJSON(serverUrl + '/api/categories?' + qp.toString())
      if (!r.ok) return sendJSON(res, r.network ? 502 : r.status, { error: 'upstream_error', message: '获取分类失败' })
      return sendJSON(res, 200, r.data)
    }

    if (sub === '/sources' && method === 'GET') {
      const qp = new URLSearchParams()
      appendCompatParams(qp, url)
      const r = await fetchJSON(serverUrl + '/api/sources?' + qp.toString())
      if (!r.ok) return sendJSON(res, r.network ? 502 : r.status, { error: 'upstream_error', message: '获取数据源失败' })
      return sendJSON(res, 200, r.data)
    }

    if (sub === '/detail' && method === 'GET') {
      const key = (url.searchParams.get('key') || '').trim()
      if (!key) return sendJSON(res, 400, { error: 'bad_request', message: '缺少插件 key' })
      const qp = new URLSearchParams()
      appendCompatParams(qp, url)
      const qs = qp.toString()
      const r = await fetchJSON(`${serverUrl}/api/plugins/${encodeURIComponent(key)}` + (qs ? '?' + qs : ''), { timeout: 15000 })
      if (!r.ok) {
        return sendJSON(res, r.network ? 502 : (r.status || 502), {
          error: r.network ? 'server_unreachable' : 'upstream_error',
          message: r.network ? '无法连接 BlazeHub 服务：' + r.error : (r.status === 404 ? '插件不存在' : '获取插件详情失败'),
        })
      }
      return sendJSON(res, 200, r.data)
    }

    if (sub === '/media' && method === 'GET') {
      const u = (url.searchParams.get('u') || '').trim()
      if (!/^https?:\/\//i.test(u)) return sendJSON(res, 400, { error: 'bad_request', message: '无效图片地址' })
      let r
      try {
        r = await fetch(`${serverUrl}/api/media?u=${encodeURIComponent(u)}`, { signal: AbortSignal.timeout(20000) })
      } catch {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('图片加载失败')
        return
      }
      if (!r.ok) {
        res.writeHead(r.status === 404 ? 404 : 502, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('图片加载失败')
        return
      }
      const ct = String(r.headers.get('content-type') || '')
      if (!/^image\//i.test(ct)) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('不支持的图片格式')
        return
      }
      let buf
      try {
        buf = Buffer.from(await r.arrayBuffer())
      } catch {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('图片加载失败')
        return
      }
      if (!buf.length || buf.length > 12 * 1024 * 1024) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('图片为空或过大')
        return
      }
      res.writeHead(200, {
        'Content-Type': ct,
        'Content-Length': String(buf.length),
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(buf)
      return
    }

    if (sub === '/installed' && method === 'GET') {
      const info = await profileInfo()
      return sendJSON(res, 200, { installed: info.installed, versions: info.versions, profile: info.name, has_manager: info.hasManager })
    }

    if (sub === '/self' && method === 'GET') {
      const st = await selfStatus()
      return sendJSON(res, 200, st)
    }

    if (sub === '/self-update/ack' && method === 'POST') {
      const last = await readUpdateState()
      if (last) await writeUpdateState({ ...last, acked: true })
      return sendJSON(res, 200, { ok: true })
    }

    if (sub === '/self-update' && method === 'POST') {
      if (selfUpdating) return sendJSON(res, 409, { ok: false, error: 'busy', message: '正在更新中，请稍候…' })
      const pm = pluginManager()
      if (!pm || typeof pm.removeBundle !== 'function' || typeof pm.installBundle !== 'function') {
        return sendJSON(res, 200, { ok: false, error: 'unsupported', message: '当前 DSH 运行环境不支持自动更新，请到「设置 → 插件」中手动重新添加市场插件' })
      }
      const st = await selfStatus()
      if (st.error && !st.latest) {
        return sendJSON(res, 200, { ok: false, error: 'check_failed', message: st.error, current: st.current })
      }
      if (!st.has_update) {
        return sendJSON(res, 200, { ok: false, error: 'up_to_date', message: '已是最新版本' + (st.current ? ' v' + st.current : ''), current: st.current, latest: st.latest })
      }
      selfUpdating = true
      sendJSON(res, 200, { ok: true, started: true, from: st.current, to: st.latest })
      // 先让响应写回面板，再执行更新（更新会卸载当前插件的 Host/Client）
      setTimeout(() => {
        runSelfUpdate(pm, st.current, st.latest, st.url).catch(() => { selfUpdating = false })
      }, 400)
      return
    }

    if (sub === '/ai/config' && method === 'GET') {
      return sendJSON(res, 200, await ai.status())
    }

    if (sub === '/ai/config' && method === 'POST') {
      if (req.headers['content-type'] && !/^application\/json\b/i.test(String(req.headers['content-type']))) {
        return sendJSON(res, 415, { ok: false, error: 'bad_request', message: '请求格式错误' })
      }
      let body
      try {
        body = await readJSON(req)
      } catch {
        return sendJSON(res, 400, { ok: false, error: 'bad_request', message: '请求格式错误' })
      }
      const out = await ai.updateConfig(body || {})
      return sendJSON(res, 200, out)
    }

    if (sub === '/ai/kb/build' && method === 'POST') {
      const out = await ai.startBuild()
      return sendJSON(res, 200, out)
    }

    if (sub === '/ai/recommend' && method === 'POST') {
      if (req.headers['content-type'] && !/^application\/json\b/i.test(String(req.headers['content-type']))) {
        return sendJSON(res, 415, { ok: false, error: 'bad_request', message: '请求格式错误' })
      }
      let body
      try {
        body = await readJSON(req)
      } catch {
        return sendJSON(res, 400, { ok: false, error: 'bad_request', message: '请求格式错误' })
      }
      const query = body && typeof body.query === 'string' ? body.query : ''
      const out = await ai.recommend(query)
      return sendJSON(res, 200, out)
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
