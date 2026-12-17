/**
 * BlazeHub AI 智能推荐（Host 半）
 *
 *  - 读取 DSH 本地已配置的模型（ctx.llm / agentDefaultModel），供用户在面板选择
 *  - 把 BlazeHub 全量插件拉取到本地，生成 Wiki 知识库（$DSH_HOME/blazehub/wiki/）
 *  - 使用本地知识库做检索，再把候选交给所选模型挑出 Top 10 推荐
 *
 * 不依赖任何外部 npm 包，仅使用 Node 内置模块与 DSH 的 llm 服务。
 */
import { createWriteStream, promises as fs } from 'node:fs'
import { once } from 'node:events'
import path from 'node:path'
import { evaluateCompat } from './compat.js'

// 本地知识库格式版本：v2 起条目带 DSH 版本要求字段（dsh_range / dsh_peer_ranges），
// 用于按本机 DSH 运行时版本过滤不兼容插件
const KB_VERSION = 2

const CAT_NAMES = {
  agi: 'AGI 架构', ui: 'UI 增强', tools: '工具与扩展', tool: '工具能力', usage: '用量计费',
  theme: '主题外观', model: '模型接入', identity: '身份通信', session: '会话消息', memory: '记忆',
  wsl: 'WSL/Windows', browser: '浏览器/Web', vision: '视觉多模态', voice: '语音音频', dev: '开发',
  docs: '文档', fun: '趣味', git: 'Git', market: '插件市场', skill: '技能', security: '安全',
  channel: '渠道', workflow: '工作流', integration: '集成', infrastructure: '基础设施',
  experimental: '实验性', notify: '通知提醒', remote: '远程控制',
}

const CAT_SYNONYMS = {
  theme: ['主题', '皮肤', '外观', '美化', '壁纸', '配色', '字体', '样式'],
  fun: ['趣味', '好玩', '娱乐', '桌宠', '宠物', '游戏', '吉祥物', '立绘', '二次元', '互动'],
  ui: ['界面', '交互', '面板', '前端', '布局', 'ui', '美化界面'],
  tools: ['工具', 'tool', '命令', '工具箱', '增强', '效率'],
  session: ['会话', '聊天', '对话', '消息', '标题', '聊天记录'],
  memory: ['记忆', '知识库', '偏好', '长期记忆', '上下文', '笔记'],
  model: ['模型', 'llm', 'api', '接入', '提供商', 'provider', '多模型', '切换模型'],
  usage: ['用量', '计费', '统计', '成本', 'token', '花费', '监控用量', '费用'],
  workflow: ['工作流', '流程', '定时', '自动化', '任务', '编排', '计划'],
  dev: ['开发', '编程', '代码', '调试', '编译', 'git', '终端', '工程'],
  docs: ['文档', 'word', 'pdf', 'markdown', '办公', '表格', 'excel', '幻灯片', 'ppt'],
  browser: ['浏览器', '网页', 'web', '抓取', '爬虫', '搜索网页'],
  vision: ['图片', '视觉', '多模态', '识图', '截图', '图像'],
  voice: ['语音', '朗读', 'tts', '音频', '播报', '配音', '听写'],
  notify: ['通知', '提醒', '消息推送', '通知栏', '告警'],
  remote: ['远程', '控制', 'ssh', '移动端', '手机', '远程访问'],
  skill: ['技能', 'skill', '提示词', 'prompt', '角色', '预设'],
  security: ['安全', '权限', '审计', '沙箱', '隐私', '密钥'],
  identity: ['身份', '账号', '登录', '认证', '令牌'],
  market: ['市场', '插件市场', '安装', '来源', '插件管理'],
  agi: ['agi', '智能体', 'agent', '自治', '规划'],
}

const STOP_TERMS = new Set([
  '的', '了', '和', '与', '或', '我', '想', '要', '一个', '一些', '插件', '市场', '推荐', '有没有',
  '什么', '怎么', '可以', '能够', '需要', '帮我', '给我', '让', '把', '在', '里', '用', '做', '支持',
  '功能', '实现', '这个', '那个', '以及', '进行', '使用', '适合', '用来', '相关', '最好', '希望',
  '能', '是', '有', '不', '就', '都', '也', '还', '很', '太', '更', '请', '你', '我们', '我的',
  '一下', '哪些', '哪个', '如何', '的话', '这种', '那种', '东西', '帮我推荐', '我想要', '想要',
])

const LLM_FAILURE_TEXT = {
  NO_ADAPTER: '所选模型未被当前 DSH 注册（模型提供方不可用）',
  MISSING_CREDENTIAL: '所选模型缺少凭据，请先在 DSH「设置 → 模型」中配置 API Key 或登录对应账号',
  INVALID_CREDENTIAL: '所选模型的凭据无效，请检查 DSH 模型配置',
  AUTH: '模型鉴权失败（API Key 无效或没有权限）',
  RATE_LIMIT: '模型请求过于频繁，请稍后重试',
  QUOTA: '模型额度已耗尽',
  ACCOUNT_QUOTA: '模型账号额度不足',
  CONTEXT_WINDOW_EXCEEDED: '输入内容超出模型上下文窗口',
  TIMEOUT: '模型调用超时',
  NETWORK: '无法连接模型提供方，请检查网络或 DSH 模型配置',
}

function catDisplay(code) {
  const k = String(code || '').trim()
  if (!k) return '未分类'
  return CAT_NAMES[k] || k
}

function normalizeCatKey(code) {
  const k = String(code || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'other'
  return k
}

function oneLine(s) {
  return String(s || '').replace(/\s+/g, ' ').trim()
}

function capLimit() {
  return 90 * 1024 * 1024 // 知识库目录过大时跳过缓存，避免占用过多内存
}

function makeError(code, message, details) {
  const e = new Error(message)
  e.__bh = true
  e.code = code
  e.details = details || []
  return e
}

function describeLlmFailure(f) {
  const code = String((f && f.code) || 'error')
  let msg = LLM_FAILURE_TEXT[code] || ''
  if (!msg && /^HTTP_/.test(code)) msg = `模型提供方返回 HTTP ${code.slice(5)}`
  if (!msg) msg = String((f && f.message) || '模型调用失败')
  const details = ['错误代码：' + code]
  if (f && f.message) {
    const m = String(f.message)
    if (!msg.includes(m)) details.push(m.slice(0, 300))
  }
  if (f && f.provider) details.push('提供方：' + String(f.provider))
  if (f && f.model) details.push('模型：' + String(f.model))
  return { code, message: msg, details }
}

function tokenizeQuery(q) {
  const raw = String(q || '').toLowerCase().trim()
  const terms = new Set()
  const wordRe = /[a-z0-9][a-z0-9._+-]*/g
  let m
  while ((m = wordRe.exec(raw))) {
    const w = m[0]
    if (w.length >= 2 && !STOP_TERMS.has(w)) terms.add(w)
    for (const part of w.split(/[._+-]+/)) {
      if (part.length >= 2 && !STOP_TERMS.has(part)) terms.add(part)
    }
  }
  const cjkRuns = raw.match(/[\u4e00-\u9fff]+/g) || []
  for (const run of cjkRuns) {
    if (run.length >= 2 && run.length <= 6 && !STOP_TERMS.has(run)) terms.add(run)
    for (let i = 0; i + 1 < run.length; i++) {
      const bg = run.slice(i, i + 2)
      if (!STOP_TERMS.has(bg)) terms.add(bg)
    }
    if (run.length === 1 && !STOP_TERMS.has(run)) terms.add(run)
  }
  return { raw, terms: Array.from(terms).slice(0, 80) }
}

function guessCategories(raw) {
  const set = new Set()
  for (const [cat, words] of Object.entries(CAT_SYNONYMS)) {
    for (const w of words) {
      if (raw.includes(String(w).toLowerCase())) {
        set.add(cat)
        break
      }
    }
  }
  return set
}

function prepareEntry(e) {
  e._title = [e.title, e.name, e.title_en, e.key].filter(Boolean).join(' ').toLowerCase()
  e._cat = [e.category, catDisplay(e.category), e.categories, e.tags].filter(Boolean).join(' ').toLowerCase()
  e._desc = [e.description, e.description_en].filter(Boolean).join(' ').toLowerCase()
  e._cap = [e.capabilities, e.npm, e.repo_url, e.install_hint].filter(Boolean).join(' ').toLowerCase()
  e._pop = Math.log10(Math.max(0, Number(e.stars) || 0) + 1) * 0.9
    + Math.log10(Math.max(0, Number(e.downloads) || 0) + 1) * 0.45
    + (e.featured ? 1.2 : 0)
    + (e.has_artifact ? 0.25 : 0)
  return e
}

function scoreEntry(e, tq, extraCats) {
  let s = 0
  let hits = 0
  const raw = tq.raw
  if (raw.length >= 2 && raw.length <= 24) {
    if (e._title.includes(raw)) { s += 12; hits += 2 }
    if (e._cat.includes(raw)) { s += 4; hits += 1 }
    if (e._desc.includes(raw)) { s += 5; hits += 1 }
  }
  for (const t of tq.terms) {
    const w = t.length >= 4 ? 2.2 : (t.length >= 2 ? 1 : 0.4)
    let hit = false
    if (e._title.includes(t)) { s += 7 * w; hit = true }
    if (e._cat.includes(t)) { s += 5 * w; hit = true }
    if (e._desc.includes(t)) { s += 2.2 * w; hit = true }
    if (e._cap.includes(t)) { s += 2.6 * w; hit = true }
    if (hit) hits++
  }
  if (extraCats && extraCats.has(e.category)) { s += 6; hits++ }
  if (hits === 0) return 0
  s += e._pop * 0.55
  s *= 1 + Math.min(0.4, (hits - 1) * 0.06)
  return s
}

function summarizeCaps(capsRaw) {
  try {
    const arr = JSON.parse(capsRaw || '[]')
    if (Array.isArray(arr)) return arr.slice(0, 4).map(String).join('、').slice(0, 60)
  } catch {}
  return ''
}

function parsePicks(text) {
  let s = String(text || '').trim()
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const tryParse = (t) => {
    try { return JSON.parse(t) } catch { return undefined }
  }
  let val = tryParse(s)
  if (val === undefined) {
    const a = s.indexOf('[')
    const b = s.lastIndexOf(']')
    if (a >= 0 && b > a) val = tryParse(s.slice(a, b + 1))
  }
  if (val === undefined) {
    const a = s.indexOf('{')
    const b = s.lastIndexOf('}')
    if (a >= 0 && b > a) val = tryParse(s.slice(a, b + 1))
  }
  if (val && !Array.isArray(val) && typeof val === 'object') {
    const arr = val.items || val.recommendations || val.plugins || val.picks
    if (Array.isArray(arr)) val = arr
  }
  if (!Array.isArray(val)) return null
  return val.filter((x) => x && typeof x === 'object')
}

function cleanReason(v) {
  let s = oneLine(typeof v === 'string' ? v : '')
  s = s.replace(/^[-*•\d.、\s]+/, '').replace(/^["“]|["”]$/g, '')
  if (!s) return '与你的需求匹配'
  return Array.from(s).slice(0, 80).join('')
}

export function createAI({ ctx, serverUrl, dshHome, getDshVersion }) {
  const baseUrl = String(serverUrl || '').replace(/\/+$/, '')
  const currentDshVersion = () => {
    try { return typeof getDshVersion === 'function' ? String(getDshVersion() || '').trim() : '' } catch { return '' }
  }
  const baseDir = () => path.join(dshHome(), 'blazehub')
  const configFile = () => path.join(baseDir(), 'ai.json')
  const wikiDir = () => path.join(baseDir(), 'wiki')
  const catalogFile = () => path.join(wikiDir(), 'plugins.jsonl')
  const metaFile = () => path.join(wikiDir(), 'meta.json')

  let buildState = {
    running: false, phase: '', done: 0, total: 0, message: '', startedAt: 0, finishedAt: 0, error: '',
  }
  let recommendBusy = false
  let catalogCache = { mtimeMs: 0, entries: null, ver: '', incompatible: 0 }
  let cleanupDone = false

  function logWarn(...args) {
    try { console.warn('[blazehub][ai]', ...args) } catch {}
  }

  function getLlm() {
    try {
      const l = typeof ctx.get === 'function' ? ctx.get('llm') : null
      return l && typeof l.stream === 'function' ? l : null
    } catch {
      return null
    }
  }

  function getDefaultSelection() {
    try {
      const d = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : null
      if (d && typeof d.currentSelection === 'function') {
        const s = d.currentSelection()
        if (s && s.provider && s.model) return { provider: String(s.provider), model: String(s.model) }
      }
    } catch {}
    return null
  }

  async function loadConfig() {
    try {
      const raw = await fs.readFile(configFile(), 'utf8')
      const o = JSON.parse(raw)
      if (o && typeof o === 'object') {
        return { enabled: !!o.enabled, provider: String(o.provider || ''), model: String(o.model || '') }
      }
    } catch {}
    return { enabled: false, provider: '', model: '' }
  }

  async function saveConfig(cfg) {
    const file = configFile()
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
    await fs.writeFile(tmp, JSON.stringify(cfg, null, 2), { mode: 0o600 })
    await fs.rename(tmp, file)
  }

  async function listLocalModels() {
    const llm = getLlm()
    if (!llm) {
      return {
        available: false,
        models: [],
        default_model: getDefaultSelection(),
        error: '当前 DSH 未提供模型服务（ctx.llm 不可用），请确认 DSH 版本或已完成模型配置',
      }
    }
    let providers = []
    try {
      providers = typeof llm.listProviders === 'function' ? llm.listProviders() : []
    } catch (e) {
      return {
        available: true,
        models: [],
        default_model: getDefaultSelection(),
        error: '读取已配置模型失败：' + ((e && e.message) || String(e)),
      }
    }
    if (!Array.isArray(providers)) providers = []
    const models = []
    const seen = new Set()
    let firstErr = ''
    for (const p of providers) {
      if (!p || !p.id) continue
      let list = []
      try {
        list = typeof llm.listModels === 'function' ? await llm.listModels(p.id) : []
      } catch (e) {
        if (!firstErr) firstErr = `提供方 ${p.name || p.id} 读取模型列表失败：${(e && e.message) || String(e)}`
        continue
      }
      for (const m of (Array.isArray(list) ? list : [])) {
        if (!m || !m.id) continue
        if (Array.isArray(m.inputModalities) && !m.inputModalities.includes('text')) continue
        const k = `${p.id}::${m.id}`
        if (seen.has(k)) continue
        seen.add(k)
        models.push({
          provider: String(p.id),
          provider_name: String(p.name || p.id),
          id: String(m.id),
          name: String(m.name || m.id),
          description: String(m.description || ''),
        })
      }
    }
    const error = models.length
      ? ''
      : (firstErr || '未找到已配置的模型，请先在 DSH「设置 → 模型」中配置并启用至少一个模型')
    return {
      available: true,
      models: models.slice(0, 300),
      default_model: getDefaultSelection(),
      error,
    }
  }

  async function readKbMeta() {
    try {
      const o = JSON.parse(await fs.readFile(metaFile(), 'utf8'))
      if (o && typeof o === 'object' && Number(o.count) > 0) return o
    } catch {}
    return null
  }

  async function status() {
    const cfg = await loadConfig()
    const lm = await listLocalModels()
    const meta = await readKbMeta()
    const selectedOk = !!(cfg.provider && cfg.model && lm.models.some((m) => m.provider === cfg.provider && m.id === cfg.model))
    let modelError = ''
    if (cfg.enabled && !cfg.provider) modelError = '请先选择一个本地已配置的模型'
    else if (cfg.enabled && cfg.provider && cfg.model && !selectedOk) modelError = '已选模型当前不可用，请重新选择'
    else if (cfg.enabled && !lm.models.length) modelError = lm.error || '未找到已配置的模型'
    return {
      enabled: !!cfg.enabled,
      provider: cfg.provider,
      model: cfg.model,
      model_ok: selectedOk,
      model_error: modelError,
      llm_available: !!lm.available,
      models: lm.models,
      default_model: lm.default_model,
      models_error: lm.models.length ? '' : (lm.error || ''),
      dsh_version: currentDshVersion(),
      kb: {
        ready: !!(meta && Number(meta.count) > 0),
        count: meta ? Number(meta.count) || 0 : 0,
        built_at: meta ? String(meta.built_at || '') : '',
        bytes: meta ? Number(meta.bytes) || 0 : 0,
        categories: meta && meta.categories ? meta.categories : {},
        path: wikiDir(),
        compat: !!(meta && Number(meta.version || 1) >= KB_VERSION),
      },
      build: { ...buildState },
      recommend_busy: recommendBusy,
    }
  }

  async function updateConfig(patch) {
    const cur = await loadConfig()
    const p = patch && typeof patch === 'object' ? patch : {}
    const next = {
      enabled: p.enabled === undefined ? cur.enabled : !!p.enabled,
      provider: p.provider === undefined ? cur.provider : String(p.provider || '').trim(),
      model: p.model === undefined ? cur.model : String(p.model || '').trim(),
    }
    if (next.enabled) {
      const lm = await listLocalModels()
      if (!lm.available) {
        return { ok: false, error: 'llm_unavailable', message: lm.error || '当前 DSH 模型服务不可用', status: await status() }
      }
      if (!next.provider || !next.model) {
        return { ok: false, error: 'no_model', message: '请先选择一个本地已配置的模型', status: await status() }
      }
      if (!lm.models.some((m) => m.provider === next.provider && m.id === next.model)) {
        return {
          ok: false, error: 'model_invalid',
          message: `所选模型当前不可用（${next.provider} / ${next.model}），请重新选择`,
          status: await status(),
        }
      }
    }
    await saveConfig(next)
    return { ok: true, status: await status() }
  }

  async function cleanupTmp() {
    try {
      const entries = await fs.readdir(baseDir(), { withFileTypes: true })
      for (const d of entries) {
        if (d.isDirectory() && d.name.startsWith('wiki.tmp-')) {
          await fs.rm(path.join(baseDir(), d.name), { recursive: true, force: true }).catch(() => {})
        }
      }
    } catch {}
  }

  async function fetchStatsTotal() {
    try {
      const res = await fetch(baseUrl + '/api/stats', { signal: AbortSignal.timeout(8000) })
      if (!res.ok) return 0
      const data = await res.json()
      return Number(data && data.plugins) || 0
    } catch {
      return 0
    }
  }

  async function runBuild() {
    const tmpDir = path.join(baseDir(), `wiki.tmp-${process.pid}-${Date.now()}`)
    const tmpWiki = path.join(tmpDir, 'wiki')
    let ws = null
    try {
      await fs.mkdir(path.join(tmpWiki, 'categories'), { recursive: true, mode: 0o700 })
      buildState.total = await fetchStatsTotal()
      buildState.phase = '下载插件目录'
      buildState.message = '正在从 BlazeHub 拉取全部插件…'
      buildState.done = 0

      const res = await fetch(baseUrl + '/api/plugins/export', {
        headers: { accept: 'application/x-ndjson', 'accept-encoding': 'gzip' },
        signal: AbortSignal.timeout(300000),
      })
      if (!res.ok) throw new Error(`拉取插件目录失败（HTTP ${res.status}）`)
      if (!res.body) throw new Error('拉取插件目录失败（响应为空）')

      ws = createWriteStream(path.join(tmpDir, 'plugins.jsonl'), { mode: 0o600 })
      let buf = []
      let count = 0
      const catBuckets = new Map()
      const flushBuf = async () => {
        if (!buf.length) return
        const chunk = buf.join('')
        buf = []
        if (!ws.write(chunk)) await once(ws, 'drain')
      }
      const processLine = async (line) => {
        const t = line.trim()
        if (!t) return
        let e
        try { e = JSON.parse(t) } catch { return }
        if (!e || !e.key) return
        const entry = {
          key: String(e.key),
          name: String(e.name || ''),
          title: String(e.title || ''),
          title_en: String(e.title_en || ''),
          owner: String(e.owner || ''),
          category: String(e.category || ''),
          categories: String(e.categories || ''),
          tags: String(e.tags || ''),
          description: String(e.description || ''),
          description_en: String(e.description_en || ''),
          capabilities: String(e.capabilities || ''),
          npm: String(e.npm || ''),
          repo_url: String(e.repo_url || ''),
          install_hint: String(e.install_hint || ''),
          stars: Number(e.stars) || 0,
          downloads: Number(e.downloads) || 0,
          featured: !!e.featured,
          has_artifact: !!e.has_artifact,
          latest_version: String(e.latest_version || ''),
          updated_at: String(e.updated_at || ''),
          dsh_range: String(e.dsh_range || ''),
          dsh_peer_ranges: String(e.dsh_peer_ranges || ''),
        }
        buf.push(JSON.stringify(entry) + '\n')
        const ck = normalizeCatKey(entry.category)
        let bucket = catBuckets.get(ck)
        if (!bucket) {
          bucket = []
          catBuckets.set(ck, bucket)
        }
        bucket.push(entry)
        count++
        if (buf.length >= 300) await flushBuf()
        if (count % 300 === 0) {
          buildState.done = count
          buildState.message = `已拉取 ${count}${buildState.total ? ' / ' + buildState.total : ''} 个插件…`
        }
      }

      const decoder = new TextDecoder()
      const reader = res.body.getReader()
      let pending = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        pending += decoder.decode(value, { stream: true })
        let idx
        while ((idx = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, idx)
          pending = pending.slice(idx + 1)
          await processLine(line)
        }
      }
      pending += decoder.decode()
      if (pending.trim()) await processLine(pending)
      await flushBuf()
      await new Promise((resolve, reject) => ws.end((err) => (err ? reject(err) : resolve())))
      ws = null

      if (!count) throw new Error('没有从 BlazeHub 拉取到任何插件')

      buildState.phase = '生成本地 Wiki'
      buildState.message = `正在生成 ${count} 个插件的 Wiki 页面…`
      buildState.done = count

      const categories = {}
      const catLinks = []
      for (const [ck, list] of catBuckets) {
        list.sort((a, b) => (Number(b.featured) - Number(a.featured)) || (b.stars - a.stars) || (b.downloads - a.downloads))
        const display = catDisplay(ck === 'other' ? '' : ck)
        categories[ck] = list.length
        let md = `# ${display}（${list.length} 个插件）\n\n> BlazeHub 本地 Wiki · 自动生成，用于 AI 智能推荐\n\n`
        for (const e of list) {
          md += `## ${e.title || e.name || e.key}\n\n`
          md += `- Key：\`${e.key}\`\n`
          md += `- 作者：${e.owner || '未知'} · 分类：${display}`
          if (e.npm) md += ` · npm：\`${e.npm}\``
          md += `\n- Stars：${e.stars} · 下载：${e.downloads}`
          if (e.featured) md += ' · 精选'
          if (e.has_artifact) md += ' · 已镜像'
          if (e.latest_version) md += ` · 最新 v${e.latest_version}`
          md += '\n\n'
          if (e.description) md += `${e.description}\n\n`
          else if (e.description_en) md += `${e.description_en}\n\n`
        }
        await fs.writeFile(path.join(tmpWiki, 'categories', `${ck}.md`), md, { mode: 0o600 })
        catLinks.push({ code: ck, name: display, count: list.length })
      }
      catLinks.sort((a, b) => b.count - a.count)

      let idxMd = `# BlazeHub 本地插件 Wiki\n\n- 构建时间：${new Date().toISOString()}\n- 插件总数：${count}\n- 分类数：${catLinks.length}\n- 数据来源：${baseUrl}\n\n## 分类目录\n\n`
      for (const c of catLinks) idxMd += `- [${c.name}（${c.count}）](categories/${c.code}.md)\n`
      await fs.writeFile(path.join(tmpWiki, 'index.md'), idxMd, { mode: 0o600 })

      await fs.rename(path.join(tmpDir, 'plugins.jsonl'), path.join(tmpWiki, 'plugins.jsonl'))

      let bytes = Buffer.byteLength(idxMd)
      try {
        bytes += (await fs.stat(path.join(tmpWiki, 'plugins.jsonl'))).size
        for (const c of catLinks) {
          bytes += (await fs.stat(path.join(tmpWiki, 'categories', `${c.code}.md`))).size
        }
      } catch {}

      const meta = {
        built_at: new Date().toISOString(),
        count,
        bytes,
        categories: Object.fromEntries(catLinks.map((c) => [c.code, c.count])),
        server_url: baseUrl,
        version: KB_VERSION,
      }
      await fs.writeFile(path.join(tmpWiki, 'meta.json'), JSON.stringify(meta, null, 2), { mode: 0o600 })

      await fs.rm(wikiDir(), { recursive: true, force: true })
      await fs.rename(tmpWiki, wikiDir())
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
      catalogCache = { mtimeMs: 0, entries: null, ver: '', incompatible: 0 }

      buildState = {
        running: false,
        phase: '完成',
        done: count,
        total: count,
        message: `已生成 ${count} 个插件的本地知识库（${catLinks.length} 个分类页面）`,
        startedAt: buildState.startedAt,
        finishedAt: Date.now(),
        error: '',
      }
    } catch (e) {
      try { if (ws) ws.destroy() } catch {}
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
      const msg = (e && e.message) || String(e)
      buildState = {
        running: false,
        phase: '失败',
        done: buildState.done,
        total: buildState.total,
        message: msg,
        startedAt: buildState.startedAt,
        finishedAt: Date.now(),
        error: msg,
      }
      logWarn('构建本地知识库失败:', msg)
      throw e
    }
  }

  async function startBuild() {
    if (buildState.running) {
      return { ok: true, started: false, running: true, message: '知识库正在构建中，请稍候…' }
    }
    if (!cleanupDone) {
      cleanupDone = true
      await cleanupTmp()
    }
    await cleanupTmp()
    buildState = {
      running: true, phase: '准备', done: 0, total: 0,
      message: '准备连接 BlazeHub 服务…', startedAt: Date.now(), finishedAt: 0, error: '',
    }
    runBuild().catch(() => {}).finally(() => {})
    return { ok: true, started: true }
  }

  // 给知识库条目挂上按当前 DSH 版本判定的兼容结果（同一版本只算一次）
  function applyCompat(entries, ver) {
    let incompatible = 0
    for (const e of entries) {
      if (!ver) {
        e._compatAllowed = true
        e._compatKnown = false
        continue
      }
      const r = evaluateCompat(ver, e.dsh_range, e.dsh_peer_ranges)
      e._compatKnown = r.known
      e._compatAllowed = r.compatible
      if (r.known && !r.compatible) incompatible++
    }
    return incompatible
  }

  async function loadCatalog(runtimeVersion) {
    const ver = String(runtimeVersion || '').trim()
    let st
    try {
      st = await fs.stat(catalogFile())
    } catch {
      return { entries: [], incompatible: 0 }
    }
    if (catalogCache.entries && catalogCache.mtimeMs === st.mtimeMs && catalogCache.ver === ver) {
      return { entries: catalogCache.entries, incompatible: catalogCache.incompatible }
    }
    if (st.size > capLimit()) {
      // 理论上不会超过；若过大则仍然读取但仅保留关键字段
      logWarn('知识库索引较大:', st.size)
    }
    const raw = await fs.readFile(catalogFile(), 'utf8')
    const entries = []
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      try {
        const e = JSON.parse(line)
        if (e && e.key) entries.push(prepareEntry(e))
      } catch {}
    }
    const incompatible = applyCompat(entries, ver)
    catalogCache = { mtimeMs: st.mtimeMs, entries, ver, incompatible }
    return { entries, incompatible }
  }

  async function retrieveCandidates(query, limit, runtimeVersion) {
    const { entries, incompatible } = await loadCatalog(runtimeVersion)
    const tq = tokenizeQuery(query)
    const extraCats = guessCategories(tq.raw)
    const scored = []
    for (const e of entries) {
      if (e._compatAllowed === false) continue
      const sc = scoreEntry(e, tq, extraCats)
      if (sc > 0) scored.push([sc, e])
    }
    scored.sort((a, b) => b[0] - a[0])
    const picked = []
    const seen = new Set()
    const perCat = new Map()
    for (const [sc, e] of scored) {
      if (picked.length >= limit) break
      const ck = e.category || ''
      const n = perCat.get(ck) || 0
      if (n >= 14) continue
      perCat.set(ck, n + 1)
      picked.push({ score: sc, entry: e })
      seen.add(e.key)
    }
    if (picked.length < Math.min(limit, 30)) {
      const byPop = entries.slice().sort((a, b) => b._pop - a._pop)
      for (const e of byPop) {
        if (picked.length >= Math.min(limit, 30)) break
        if (seen.has(e.key) || e._compatAllowed === false) continue
        picked.push({ score: e._pop * 0.2, entry: e })
        seen.add(e.key)
      }
    }
    return { picked, incompatible }
  }

  function buildCandidateText(picked) {
    return picked.map((it, i) => {
      const e = it.entry
      const desc = oneLine(e.description || e.description_en || '').slice(0, 150)
      const cat = catDisplay(e.category)
      const caps = summarizeCaps(e.capabilities)
      let line = `${i + 1}. [${e.key}] ${e.title || e.name || e.key} | 分类:${cat} | ★${e.stars} 下载:${e.downloads}`
      if (e.featured) line += ' 精选'
      if (e.has_artifact) line += ' 已镜像'
      if (caps) line += ` | 能力:${caps}`
      line += ` | ${desc}`
      return line
    }).join('\n')
  }

  async function callModel({ provider, model, system, user, timeoutMs, maxTokens }) {
    const llm = getLlm()
    if (!llm) throw makeError('llm_unavailable', '当前 DSH 未提供模型服务（ctx.llm 不可用）')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let text = ''
    let failure = null
    try {
      const stream = llm.stream({
        provider,
        model,
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
        temperature: 0.2,
        maxTokens,
        signal: controller.signal,
      })
      for await (const chunk of stream) {
        if (!chunk) continue
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
          text += chunk.text
        } else if (chunk.type === 'finish') {
          const reason = chunk.reason || {}
          if (reason.kind === 'error') failure = reason.failure || { code: 'error' }
          else if (reason.kind === 'aborted') failure = reason.failure || { code: 'aborted' }
        }
      }
    } catch (e) {
      if (controller.signal.aborted) {
        throw makeError('timeout', `模型调用超时（${Math.round(timeoutMs / 1000)} 秒），请稍后重试或换一个更快的模型`)
      }
      if (e && e.code) failure = { code: e.code, message: e.message, provider, model }
      else throw makeError('model_error', '模型调用失败：' + ((e && e.message) || String(e)))
    } finally {
      clearTimeout(timer)
    }
    if (controller.signal.aborted) {
      throw makeError('timeout', `模型调用超时（${Math.round(timeoutMs / 1000)} 秒），请稍后重试或换一个更快的模型`)
    }
    if (failure) {
      const d = describeLlmFailure(failure)
      throw makeError(d.code, d.message, d.details)
    }
    return text
  }

  async function recommend(query) {
    const q = String(query || '').trim()
    if (!q) return { ok: false, error: 'bad_request', message: '请输入你的需求或使用场景' }
    if (Array.from(q).length > 500) return { ok: false, error: 'bad_request', message: '需求描述请控制在 500 字以内' }
    const cfg = await loadConfig()
    if (!cfg.enabled) return { ok: false, error: 'disabled', message: 'AI 智能推荐未开启，请先打开开关并选择模型' }
    if (!cfg.provider || !cfg.model) return { ok: false, error: 'no_model', message: '尚未选择模型，请先选择一个本地已配置的模型' }
    const meta = await readKbMeta()
    if (!meta || !Number(meta.count)) {
      return { ok: false, error: 'kb_missing', message: '本地知识库尚未构建，请先点击「构建本地知识库」' }
    }
    if (Number(meta.version || 1) < KB_VERSION) {
      // 旧版知识库缺少 DSH 版本要求字段：后台自动重建，避免推荐出不兼容插件
      if (!buildState.running) startBuild().catch(() => {})
      return {
        ok: false, error: 'kb_outdated',
        message: '本地知识库正在后台更新以补充 DSH 版本兼容信息，请稍候再试（可回到面板查看构建进度）',
      }
    }
    if (recommendBusy) return { ok: false, error: 'busy', message: '正在推荐中，请等待当前请求完成' }
    recommendBusy = true
    const startedAt = Date.now()
    const dshVersion = currentDshVersion()
    try {
      const { picked, incompatible } = await retrieveCandidates(q, 60, dshVersion)
      if (!picked.length) {
        return {
          ok: false, error: 'no_candidates',
          message: dshVersion
            ? `本地知识库中没有检索到兼容当前 DSH 版本（${dshVersion}）的相关插件，请换个描述或重新构建知识库`
            : '本地知识库中没有检索到相关插件，请换个描述或重新构建知识库',
        }
      }
      const system = [
        '你是 BlazeHub 插件市场的推荐助手。你只能从用户给出的候选插件列表中挑选，绝不能编造或推荐列表之外的插件。',
        '请根据用户的需求，从候选列表中选出最合适的最多 10 个插件，按匹配度从高到低排序。',
        '只输出一个 JSON 数组，不要输出 Markdown 代码块、解释或多余文字。格式为：[{"index": 候选编号(从1开始的数字), "reason": "一句话中文推荐理由（30字以内）"}]。',
        '如果没有合适的插件，输出 []。挑选时优先考虑功能是否真正满足需求，其次参考 Stars、下载量、精选、已镜像状态。',
        dshVersion ? `候选插件均已排除与当前 DSH 版本（${dshVersion}）不兼容的插件。` : '',
      ].filter(Boolean).join('\n')
      const user = [
        `用户需求：${q}`,
        '',
        `候选插件列表（共 ${picked.length} 个，每行格式：编号. [key] 名称 | 分类 | 数据 | 描述）：`,
        buildCandidateText(picked),
        '',
        '请从上面的候选中选出最多 10 个最符合用户需求的插件，只输出 JSON 数组。',
      ].join('\n')
      const out = await callModel({
        provider: cfg.provider,
        model: cfg.model,
        system,
        user,
        timeoutMs: 90000,
        maxTokens: 1500,
      })
      const picks = parsePicks(out)
      if (picks === null) {
        return {
          ok: false, error: 'bad_output',
          message: '模型返回的内容无法解析为推荐列表，请重试',
          details: ['模型原始输出：' + oneLine(out).slice(0, 300)],
        }
      }
      const items = []
      const used = new Set()
      for (const pick of picks) {
        let it = null
        const idx = Number(pick.index)
        if (Number.isInteger(idx) && idx >= 1 && idx <= picked.length) it = picked[idx - 1]
        if (!it && pick.key) {
          const found = picked.find((x) => x.entry.key === String(pick.key))
          if (found) it = found
        }
        if (!it || used.has(it.entry.key)) continue
        used.add(it.entry.key)
        const e = it.entry
        items.push({
          key: e.key,
          title: e.title || e.name || e.key,
          name: e.name || '',
          owner: e.owner || '',
          category: e.category || '',
          stars: e.stars || 0,
          downloads: e.downloads || 0,
          has_artifact: !!e.has_artifact,
          featured: !!e.featured,
          npm: e.npm || '',
          description: e.description || e.description_en || '',
          latest_version: e.latest_version || '',
          reason: cleanReason(pick.reason),
        })
        if (items.length >= 10) break
      }
      return {
        ok: true,
        items,
        provider: cfg.provider,
        model: cfg.model,
        candidates: picked.length,
        filtered_incompatible: incompatible,
        dsh_version: dshVersion,
        elapsed_ms: Date.now() - startedAt,
        message: items.length ? '' : '模型没有从候选插件中挑出合适的插件，可以换个更具体的描述再试',
      }
    } catch (e) {
      if (e && e.__bh) return { ok: false, error: e.code, message: e.message, details: e.details || [] }
      return {
        ok: false, error: 'recommend_failed',
        message: '推荐失败：' + ((e && e.message) || '未知错误'), details: [],
      }
    } finally {
      recommendBusy = false
    }
  }

  return { status, updateConfig, startBuild, recommend }
}
