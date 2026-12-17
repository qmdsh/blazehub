/**
 * BlazeHub 客户端插件兼容性判定（与服务端 internal/compat 一致的 JSON 版实现）
 *
 * 判定规则与 DSH 自身的 evaluatePluginCompatibility 保持一致：
 *  - 有 engines.dsh（plugins.dsh_range）时只看它；
 *  - 否则要求所有 @deepseek-ai/dsh / @deepseek-ai/dsh-* peerDependencies 都满足；
 *  - semver 采用 includePrerelease=true 语义（与 node-semver 的 satisfies 选项一致）；
 *  - 没有任何版本要求（known=false）视为兼容，不会被过滤。
 *
 * 供 AI 智能推荐在本地知识库检索时过滤掉不兼容当前 DSH 版本的插件。
 */

const RE_DIGITS = /^(0|[1-9][0-9]*)$/
const RE_IDENT = /^[0-9A-Za-z-]+$/
const RE_BUILD_STRIP = /\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*/g
const RE_OP_SPACE = /(~>|[<>]=?|=|\^)\s+/g
const RE_HYPHEN = /^\s*(\S+)\s+-\s+(\S+)\s*$/

function isNumeric(s) {
  if (!s) return false
  for (let i = 0; i < s.length; i++) {
    if (s[i] < '0' || s[i] > '9') return false
  }
  return true
}

function cmpNumStr(a, b) {
  if (a.length !== b.length) return a.length < b.length ? -1 : 1
  if (a === b) return 0
  return a < b ? -1 : 1
}

function cmpPreID(a, b) {
  const an = isNumeric(a)
  const bn = isNumeric(b)
  if (an && bn) return cmpNumStr(a, b)
  if (an && !bn) return -1
  if (!an && bn) return 1
  if (a === b) return 0
  return a < b ? -1 : 1
}

function parseVersion(s) {
  s = String(s == null ? '' : s).trim()
  if (s.startsWith('v')) s = s.slice(1)
  let i = s.indexOf('+')
  if (i >= 0) s = s.slice(0, i)
  let preStr = ''
  i = s.indexOf('-')
  if (i >= 0) {
    preStr = s.slice(i + 1)
    s = s.slice(0, i)
  }
  const parts = s.split('.')
  if (parts.length !== 3) throw new Error('invalid version')
  for (const p of parts) {
    if (!RE_DIGITS.test(p)) throw new Error('invalid version number')
  }
  const v = { major: parts[0], minor: parts[1], patch: parts[2], pre: [] }
  if (preStr !== '') {
    for (const id of preStr.split('.')) {
      if (!id || !RE_IDENT.test(id)) throw new Error('invalid prerelease')
      if (isNumeric(id) && id.length > 1 && id[0] === '0') throw new Error('leading zero in prerelease')
      v.pre.push(id)
    }
  }
  return v
}

function compare(a, b) {
  let c = cmpNumStr(a.major, b.major)
  if (c !== 0) return c
  c = cmpNumStr(a.minor, b.minor)
  if (c !== 0) return c
  c = cmpNumStr(a.patch, b.patch)
  if (c !== 0) return c
  if (a.pre.length === 0 && b.pre.length === 0) return 0
  if (a.pre.length === 0) return 1
  if (b.pre.length === 0) return -1
  const n = Math.min(a.pre.length, b.pre.length)
  for (let i = 0; i < n; i++) {
    c = cmpPreID(a.pre[i], b.pre[i])
    if (c !== 0) return c
  }
  if (a.pre.length === b.pre.length) return 0
  return a.pre.length < b.pre.length ? -1 : 1
}

function anyComparator() {
  return { op: '', ver: null, any: true }
}

function comparatorTest(c, v) {
  if (c.any) return true
  const cmp = compare(v, c.ver)
  switch (c.op) {
    case '>': return cmp > 0
    case '>=': return cmp >= 0
    case '<': return cmp < 0
    case '<=': return cmp <= 0
    default: return cmp === 0
  }
}

function isX(s) {
  return s === '' || s === 'x' || s === 'X' || s === '*'
}

function parsePartial(s) {
  s = String(s == null ? '' : s).trim()
  s = s.replace(/^[vV= ]+/, '')
  let i = s.indexOf('+')
  if (i >= 0) s = s.slice(0, i)
  let pre = ''
  i = s.indexOf('-')
  if (i >= 0) {
    pre = s.slice(i + 1)
    s = s.slice(0, i)
    if (pre === '') throw new Error('empty prerelease')
    for (const id of pre.split('.')) {
      if (!id || !RE_IDENT.test(id)) throw new Error('invalid prerelease')
    }
  }
  const parts = s.split('.')
  if (parts.length === 0 || parts.length > 3) throw new Error('invalid partial version')
  const out = { M: '', m: '', p: '', pre }
  for (let k = 0; k < 3; k++) {
    let v = k < parts.length ? parts[k] : ''
    if (isX(v)) v = 'x'
    else if (!RE_DIGITS.test(v)) throw new Error('invalid partial number')
    if (k === 0) out.M = v
    else if (k === 1) out.m = v
    else out.p = v
  }
  if (pre !== '' && isX(out.p)) throw new Error('prerelease without patch')
  return out
}

function incNum(s) {
  if (!/^[0-9]+$/.test(s)) throw new Error('invalid number')
  return (BigInt(s) + 1n).toString()
}

function verStr(M, m, p, pre) {
  let s = `${M}.${m}.${p}`
  if (pre) s += `-${pre}`
  return s
}

function parseSimple(expr) {
  expr = String(expr || '').trim()
  if (expr === '') return anyComparator()
  let op = ''
  for (const cand of ['>=', '<=', '>', '<', '=']) {
    if (expr.startsWith(cand)) {
      op = cand
      expr = expr.slice(cand.length).trim()
      break
    }
  }
  if (expr === '') {
    if (op === '') return anyComparator()
    throw new Error('invalid comparator')
  }
  const v = parseVersion(expr)
  if (op === '=') op = ''
  return { op, ver: v, any: false }
}

function parseSimpleList(exprs) {
  const fields = String(exprs || '').trim().split(/\s+/).filter(Boolean)
  return fields.map(parseSimple)
}

function expandCaret(p) {
  if (isX(p.M)) return [anyComparator()]
  if (isX(p.m)) {
    const hi = incNum(p.M)
    return parseSimpleList(`>=${p.M}.0.0-0 <${hi}.0.0-0`)
  }
  if (isX(p.p)) {
    if (p.M === '0') {
      const hi = incNum(p.m)
      return parseSimpleList(`>=0.${p.m}.0-0 <0.${hi}.0-0`)
    }
    const hi = incNum(p.M)
    return parseSimpleList(`>=${p.M}.${p.m}.0-0 <${hi}.0.0-0`)
  }
  if (p.pre !== '') {
    if (p.M === '0') {
      if (p.m === '0') {
        const hi = incNum(p.p)
        return parseSimpleList(`>=${verStr(p.M, p.m, p.p, p.pre)} <0.0.${hi}-0`)
      }
      const hi = incNum(p.m)
      return parseSimpleList(`>=${verStr(p.M, p.m, p.p, p.pre)} <0.${hi}.0-0`)
    }
    const hi = incNum(p.M)
    return parseSimpleList(`>=${verStr(p.M, p.m, p.p, p.pre)} <${hi}.0.0-0`)
  }
  if (p.M === '0') {
    if (p.m === '0') {
      const hi = incNum(p.p)
      return parseSimpleList(`>=${verStr(p.M, p.m, p.p, '')} <0.0.${hi}-0`)
    }
    const hi = incNum(p.m)
    return parseSimpleList(`>=${verStr(p.M, p.m, p.p, '')} <0.${hi}.0-0`)
  }
  const hi = incNum(p.M)
  return parseSimpleList(`>=${verStr(p.M, p.m, p.p, '')} <${hi}.0.0-0`)
}

function expandTilde(p) {
  if (isX(p.M)) return [anyComparator()]
  if (isX(p.m)) {
    const hi = incNum(p.M)
    return parseSimpleList(`>=${p.M}.0.0-0 <${hi}.0.0-0`)
  }
  if (isX(p.p)) {
    const hi = incNum(p.m)
    return parseSimpleList(`>=${p.M}.${p.m}.0-0 <${p.M}.${hi}.0-0`)
  }
  const hi = incNum(p.m)
  if (p.pre !== '') {
    return parseSimpleList(`>=${verStr(p.M, p.m, p.p, p.pre)} <${p.M}.${hi}.0-0`)
  }
  return parseSimpleList(`>=${verStr(p.M, p.m, p.p, '')} <${p.M}.${hi}.0-0`)
}

function expandXRange(op, p) {
  const xM = isX(p.M)
  const xm = xM || isX(p.m)
  const xp = xm || isX(p.p)
  if (op === '=' && xp) op = ''
  if (xM) {
    if (op === '>' || op === '<') return parseSimpleList('<0.0.0-0')
    return [anyComparator()]
  }
  if (op !== '' && xp) {
    let m = p.m
    let pv = p.p
    if (xm) m = '0'
    pv = '0'
    let M = p.M
    if (op === '>') {
      op = '>='
      if (xm) {
        const n = incNum(M)
        M = n
        m = '0'
        pv = '0'
      } else {
        const n = incNum(m)
        m = n
        pv = '0'
      }
    } else if (op === '<=') {
      op = '<'
      if (xm) {
        M = incNum(M)
      } else {
        m = incNum(m)
      }
    }
    return parseSimpleList(`${op}${M}.${m}.${pv}-0`)
  }
  if (xm) {
    const hi = incNum(p.M)
    return parseSimpleList(`>=${p.M}.0.0-0 <${hi}.0.0-0`)
  }
  if (xp) {
    const hi = incNum(p.m)
    return parseSimpleList(`>=${p.M}.${p.m}.0-0 <${p.M}.${hi}.0-0`)
  }
  return parseSimpleList(op + verStr(p.M, p.m, p.p, p.pre))
}

function expandHyphen(fromS, toS) {
  const from = parsePartial(fromS)
  const to = parsePartial(toS)
  const parts = []
  if (isX(from.M)) {
    // 无下界
  } else if (isX(from.m)) {
    parts.push(`>=${from.M}.0.0-0`)
  } else if (isX(from.p)) {
    parts.push(`>=${from.M}.${from.m}.0-0`)
  } else if (from.pre !== '') {
    parts.push(`>=${verStr(from.M, from.m, from.p, from.pre)}`)
  } else {
    parts.push(`>=${from.M}.${from.m}.${from.p}-0`)
  }
  if (isX(to.M)) {
    // 无上界
  } else if (isX(to.m)) {
    const hi = incNum(to.M)
    parts.push(`<${hi}.0.0-0`)
  } else if (isX(to.p)) {
    const hi = incNum(to.m)
    parts.push(`<${to.M}.${hi}.0-0`)
  } else if (to.pre !== '') {
    parts.push(`<=${verStr(to.M, to.m, to.p, to.pre)}`)
  } else {
    const hi = incNum(to.p)
    parts.push(`<${to.M}.${to.m}.${hi}-0`)
  }
  if (parts.length === 0) return [anyComparator()]
  return parseSimpleList(parts.join(' '))
}

function expandToken(tok) {
  if (tok === '') return []
  if (tok.startsWith('^')) return expandCaret(parsePartial(tok.slice(1)))
  if (tok.startsWith('~>')) return expandTilde(parsePartial(tok.slice(2)))
  if (tok.startsWith('~')) return expandTilde(parsePartial(tok.slice(1)))
  let op = ''
  let rest = tok
  for (const cand of ['>=', '<=', '>', '<', '=']) {
    if (tok.startsWith(cand)) {
      op = cand
      rest = tok.slice(cand.length)
      break
    }
  }
  return expandXRange(op, parsePartial(rest))
}

function parseRangePart(part) {
  part = String(part || '').trim()
  if (part === '') return [anyComparator()]
  part = part.replace(RE_BUILD_STRIP, '')
  const m = part.match(RE_HYPHEN)
  if (m) return expandHyphen(m[1], m[2])
  part = part.replace(RE_OP_SPACE, '$1')
  const fields = part.trim().split(/\s+/).filter(Boolean)
  if (fields.length === 0) return [anyComparator()]
  let out = []
  for (const f of fields) out = out.concat(expandToken(f))
  if (out.length === 0) out.push(anyComparator())
  return out
}

function parseRange(s) {
  const raw = String(s == null ? '' : s).trim()
  if (raw === '') throw new Error('empty range')
  const norm = raw.replace(/\s+/g, ' ')
  const parts = norm.split('||')
  const sets = []
  for (const p of parts) {
    const ps = p.trim()
    if (ps === '') continue
    sets.push(parseRangePart(ps))
  }
  if (sets.length === 0) throw new Error('invalid range')
  return sets
}

function rangeTest(sets, v) {
  for (const set of sets) {
    let ok = true
    for (const c of set) {
      if (!comparatorTest(c, v)) {
        ok = false
        break
      }
    }
    if (ok) return true
  }
  return false
}

/** 判定 version 是否满足 npm 风格范围（includePrerelease=true）；空/非法范围返回 false */
export function satisfies(version, rangeStr) {
  try {
    if (String(rangeStr == null ? '' : rangeStr).trim() === '') return false
    const v = parseVersion(version)
    const sets = parseRange(rangeStr)
    return rangeTest(sets, v)
  } catch {
    return false
  }
}

export function validVersion(v) {
  try {
    parseVersion(v)
    return true
  } catch {
    return false
  }
}

function parsePeerRanges(peerRanges) {
  if (Array.isArray(peerRanges)) return peerRanges.map((x) => String(x == null ? '' : x))
  const raw = String(peerRanges == null ? '' : peerRanges).trim()
  if (!raw || raw === '[]' || raw === 'null') return []
  try {
    const arr = JSON.parse(raw)
    if (Array.isArray(arr)) return arr.map((x) => String(x == null ? '' : x))
  } catch {}
  return []
}

/**
 * 判定插件要求是否匹配当前 DSH 版本。
 * 返回 { compatible, known, requirement }：
 *  - known=false 表示没有任何版本要求信息（DSH 会视为兼容）；
 *  - known=true 且 compatible=false 表示安装时会被 DSH 以 incompatible-version 拒绝。
 */
export function evaluateCompat(runtimeVersion, dshRange, peerRanges) {
  const rv = String(runtimeVersion == null ? '' : runtimeVersion).trim()
  if (rv === '') return { compatible: true, known: false, requirement: '' }
  const range = String(dshRange == null ? '' : dshRange).trim()
  if (range !== '') {
    return { compatible: satisfies(rv, range), known: true, requirement: range }
  }
  const raw = parsePeerRanges(peerRanges)
  const peers = []
  for (let r of raw) {
    r = r.trim()
    if (!r || peers.includes(r)) continue
    peers.push(r)
  }
  if (peers.length === 0) return { compatible: true, known: false, requirement: '' }
  let ok = true
  for (const r of peers) {
    if (r === 'workspace:^' || r === 'workspace:~' || r === 'workspace:*') continue
    if (!satisfies(rv, r)) {
      ok = false
      break
    }
  }
  return { compatible: ok, known: true, requirement: peers.join(' && ') }
}
