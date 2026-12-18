window.__ModuleLoader__.load({id:`blazehub-client`,factory:require=>{var module={exports:{}};var exports=module.exports;Object.defineProperty(exports,Symbol.toStringTag,{value:`Module`});
var React = require("react");
var h = React.createElement;
var useState = React.useState, useEffect = React.useEffect, useRef = React.useRef;

var PANEL_ID = "blazehub";
var PAGE_SIZE = 24;
var CAT_NAMES = {
  agi: "AGI 架构", ui: "UI 增强", tools: "工具与扩展", usage: "用量计费", theme: "主题外观", model: "模型接入",
  identity: "身份通信", session: "会话消息", memory: "记忆", wsl: "WSL/Windows",
  browser: "浏览器/Web", vision: "视觉多模态", voice: "语音音频", dev: "开发", docs: "文档",
  fun: "趣味", git: "Git", market: "插件市场", skill: "技能", security: "安全", channel: "渠道",
  workflow: "工作流", integration: "集成", infrastructure: "基础设施", experimental: "实验性",
  notify: "通知提醒", remote: "远程控制"
};
function catName(code) { return CAT_NAMES[code] || code || "未分类"; }
function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "k";
  return String(n);
}
function fmtSize(n) {
  n = Number(n) || 0;
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
  if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
  return n + " B";
}
function shortSource(name) {
  return String(name).replace(/（[^）]*）/g, "").replace(/\([^)]*\)/g, "").trim() || name;
}
function initialOf(p) {
  var s = String((p && (p.title || p.name || p.key)) || "?").trim();
  // 标题如 "owner/repo" 时取 repo 首字母更好看
  if (s.indexOf("/") >= 0) s = s.split("/").pop() || s;
  return s.slice(0, 1).toUpperCase();
}
function hueOf(key) {
  var hsh = 0, s = String(key || "");
  for (var i = 0; i < s.length; i++) hsh = (hsh * 31 + s.charCodeAt(i)) >>> 0;
  return hsh % 360;
}
function avatarBg(seed) {
  var h1 = hueOf(seed);
  return "linear-gradient(135deg, hsl(" + h1 + " 72% 58%), hsl(" + ((h1 + 48) % 360) + " 72% 46%))";
}
function basePkgName(spec) {
  var s = String(spec || "").trim();
  if (!s) return "";
  s = s.replace(/^(?:link|file):/i, "");
  if (/^(?:https?:|git@|git\+|github:|gitlab:|bitbucket:)/i.test(s)) return "";
  if (s.charAt(0) === "@") {
    var slash = s.indexOf("/");
    if (slash < 0) return "";
    var rest = s.slice(slash + 1);
    var at = rest.indexOf("@");
    return "@" + s.slice(1, slash) + "/" + (at >= 0 ? rest.slice(0, at) : rest);
  }
  var at2 = s.indexOf("@");
  return at2 >= 0 ? s.slice(0, at2) : s;
}
function cmpVersion(a, b) {
  function parse(v) {
    var parts = String(v || "").replace(/^v/i, "").split("-")[0].split(".").map(function (n) { return parseInt(n, 10) || 0; });
    return parts;
  }
  var pa = parse(a), pb = parse(b);
  var n = Math.max(pa.length, pb.length);
  for (var i = 0; i < n; i++) {
    var d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  var sa = String(a || ""), sb = String(b || "");
  var ra = sa.indexOf("-") >= 0, rb = sb.indexOf("-") >= 0;
  if (ra !== rb) return ra ? -1 : 1;
  if (sa === sb) return 0;
  return sa > sb ? 1 : -1;
}
function pluginPackageNames(p) {
  var arr = [];
  if (p.npm) arr.push(basePkgName(p.npm));
  var hint = String(p.install_hint || "");
  var m = /(?:^|\s)add\s+(.+)$/.exec(hint);
  if (m) arr.push(basePkgName(m[1].trim().split(/\s+/)[0]));
  if (p.name) arr.push(String(p.name));
  var out = [];
  arr.forEach(function (n) { if (n && out.indexOf(n) < 0) out.push(n); });
  return out;
}
function sourceInstallSpecClient(p) {
  var hint = String((p && p.install_hint) || "");
  var m = /(?:^|\s)add\s+(.+)$/.exec(hint);
  if (m) {
    var s = m[1].trim().split(/\s+/)[0];
    if (s && s.charAt(0) !== "-") return s;
  }
  if (p && p.npm) return String(p.npm);
  if (p && p.repo_url && /^(https?:\/\/|github:|git@|gitlab:|bitbucket:)/i.test(String(p.repo_url))) return String(p.repo_url);
  return "";
}

var C = {
  text: "var(--dsw-alias-label-primary, #e8e9f0)",
  sub: "var(--dsw-alias-label-secondary, rgba(232,233,240,.72))",
  dim: "var(--dsw-alias-label-tertiary, rgba(232,233,240,.5))",
  bg: "var(--dsw-alias-bg-layer-2, rgba(127,127,127,.09))",
  bg3: "var(--dsw-alias-bg-layer-3, rgba(127,127,127,.14))",
  panel: "var(--dsw-alias-bg-layer-2, #1c1d24)",
  border: "var(--dsw-alias-border-l2, rgba(127,127,127,.24))",
  borderStrong: "var(--dsw-alias-border-l3, rgba(127,127,127,.42))",
  brand: "#4d6bfe",
  ok: "var(--dsw-alias-state-success-primary, #2bb673)",
  err: "var(--dsw-alias-state-error-primary, #e5484d)",
  warn: "var(--dsw-alias-state-warn-primary, #e8a33d)"
};
var MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

var CSS = [
  ".bh-root{box-sizing:border-box;height:100%;width:100%;overflow-y:auto;color:" + C.text + ";font-family:inherit;line-height:1.5}",
  ".bh-root *{box-sizing:border-box}",
  ".bh-inner{max-width:1100px;margin:0 auto;padding:26px 28px 56px}",
  ".bh-card{transition:border-color .15s,transform .15s,background .15s}",
  ".bh-card:hover{border-color:" + C.borderStrong + ";transform:translateY(-1px)}",
  ".bh-btn{transition:background .15s,border-color .15s,color .15s;cursor:pointer}",
  ".bh-btn:hover{background:" + C.bg3 + "}",
  ".bh-btn:disabled{opacity:.55;cursor:default}",
  ".bh-chip{transition:border-color .15s,color .15s,background .15s;cursor:pointer}",
  ".bh-chip:hover{border-color:" + C.borderStrong + "}",
  ".bh-input{outline:none;transition:border-color .15s,box-shadow .15s}",
  ".bh-input:focus{border-color:" + C.brand + ";box-shadow:0 0 0 3px rgba(77,107,254,.22)}",
  ".bh-link{color:inherit;text-decoration:none}",
  ".bh-link:hover{color:" + C.brand + "}",
  ".bh-link-btn{background:none;border:none;padding:0;margin:0;font:inherit;color:" + C.text + ";font-weight:650;cursor:pointer;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}",
  ".bh-link-btn:hover{color:" + C.brand + "}",
  ".bh-tabin{transition:background .15s,color .15s;cursor:pointer}",
  /* 详情弹窗 */
  ".bh-modal-mask{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:22px;background:rgba(7,9,16,.56);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}",
  ".bh-modal{width:min(720px,100%);max-height:min(780px,calc(100vh - 44px));display:flex;flex-direction:column;overflow:hidden;border-radius:18px;background:" + C.panel + ";border:1px solid " + C.borderStrong + ";box-shadow:0 24px 80px rgba(0,0,0,.42);color:" + C.text + "}",
  ".bh-mhead{padding:22px 24px 14px;display:flex;gap:14px;align-items:flex-start;flex:none}",
  ".bh-mtitle{font-size:18px;font-weight:700;line-height:1.35;word-break:break-word}",
  ".bh-micon{position:relative;width:54px;height:54px;border-radius:15px;overflow:hidden;flex:none;border:1px solid " + C.border + "}",
  ".bh-micon-ph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:750;font-size:21px}",
  ".bh-micon-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:" + C.bg + "}",
  ".bh-shots{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}",
  "@media (max-width:560px){.bh-shots{grid-template-columns:minmax(0,1fr)}}",
  ".bh-shot{padding:0;border:1px solid " + C.border + ";border-radius:10px;overflow:hidden;background:" + C.bg + ";cursor:zoom-in;display:flex;align-items:center;justify-content:center;aspect-ratio:16/10;min-width:0;transition:border-color .15s}",
  ".bh-shot:hover{border-color:" + C.borderStrong + "}",
  ".bh-shot img{width:100%;height:100%;object-fit:cover;display:block}",
  ".bh-lightbox{position:fixed;inset:0;z-index:1300;background:rgba(5,7,12,.88);display:flex;align-items:center;justify-content:center;padding:26px;cursor:zoom-out}",
  ".bh-lightbox img{max-width:100%;max-height:100%;object-fit:contain;border-radius:12px;display:block;box-shadow:0 24px 80px rgba(0,0,0,.55)}",
  ".bh-lightbox-x{position:fixed;top:16px;right:18px;width:34px;height:34px;border-radius:50%;border:1px solid rgba(255,255,255,.28);background:rgba(0,0,0,.42);color:#fff;font-size:19px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;font-family:inherit}",
  ".bh-modal-x{width:30px;height:30px;border-radius:9px;border:1px solid " + C.border + ";background:transparent;color:" + C.sub + ";font-size:17px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;flex:none;transition:background .15s,color .15s}",
  ".bh-modal-x:hover{background:" + C.bg3 + ";color:" + C.text + "}",
  ".bh-mbody{padding:0 24px 16px;overflow-y:auto;min-height:0;flex:1}",
  ".bh-msec{margin-top:16px}",
  ".bh-mh{font-size:12px;font-weight:650;color:" + C.dim + ";margin-bottom:7px;letter-spacing:.3px}",
  ".bh-mdesc{font-size:13.5px;line-height:1.78;color:" + C.text + ";white-space:pre-wrap;word-break:break-word}",
  ".bh-pill{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;padding:2px 8px;border-radius:999px;background:" + C.bg3 + ";color:" + C.sub + ";white-space:nowrap}",
  ".bh-cap{display:inline-block;font-size:11.5px;padding:2px 8px;border-radius:6px;border:1px solid " + C.border + ";background:" + C.bg + ";color:" + C.sub + ";font-family:" + MONO + "}",
  ".bh-vrow{display:flex;align-items:center;gap:8px;padding:7px 0;font-size:12.5px;flex-wrap:wrap}",
  ".bh-vrow + .bh-vrow{border-top:1px dashed " + C.border + "}",
  ".bh-vtoggle{display:flex;align-items:center;justify-content:center;gap:5px;width:100%;padding:8px 0 2px;margin-top:2px;border:none;border-top:1px dashed " + C.border + ";background:transparent;color:" + C.brand + ";font-size:12px;font-weight:600;cursor:pointer;font-family:inherit}",
  ".bh-vtoggle:hover{text-decoration:underline}",
  ".bh-mfoot{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:13px 24px;border-top:1px solid " + C.border + ";flex:none}",
  ".bh-mbtn{border:none;border-radius:10px;padding:9px 16px;font-size:13px;font-weight:650;line-height:1.2;cursor:pointer;background:" + C.brand + ";color:#fff;transition:filter .15s,background .15s;white-space:nowrap;font-family:inherit}",
  ".bh-mbtn:hover{filter:brightness(1.08)}",
  ".bh-mbtn:disabled{opacity:.6;cursor:default;filter:none}",
  ".bh-mbtn.done{background:" + C.bg3 + ";color:" + C.sub + ";opacity:1}",
  ".bh-result{margin-top:14px;padding:10px 12px;border-radius:12px;font-size:12.5px;line-height:1.65;border:1px solid transparent}",
  ".bh-result .sub{display:block;margin-top:3px;font-size:11.5px;color:" + C.sub + ";word-break:break-word}",
  ".bh-detail{margin-top:8px;padding:8px 10px;border-radius:9px;background:" + C.bg + ";border:1px solid " + C.border + "}",
  ".bh-detail-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;font-size:11.5px;font-weight:650;color:" + C.dim + "}",
  ".bh-detail-copy{border:1px solid " + C.border + ";background:transparent;color:" + C.sub + ";border-radius:6px;padding:1px 8px;font-size:11px;line-height:1.6;cursor:pointer;font-family:inherit}",
  ".bh-detail-copy:hover{color:" + C.text + ";border-color:" + C.borderStrong + "}",
  ".bh-detail-line{font-family:" + MONO + ";font-size:11.5px;line-height:1.65;color:" + C.sub + ";word-break:break-all;white-space:pre-wrap}",
  "@keyframes bh-spin{to{transform:rotate(360deg)}}",
  ".bh-spin{width:12px;height:12px;border-radius:50%;border:2px solid " + C.brand + ";border-top-color:transparent;display:inline-block;flex:none;animation:bh-spin .8s linear infinite}"
].join("\n");

async function api(path, opts) {
  opts = opts || {};
  var headers = { Accept: "application/json" };
  if (opts.body) headers["Content-Type"] = "application/json";
  if (opts.headers) Object.assign(headers, opts.headers);
  var res;
  try {
    res = await fetch("/blazehub" + path, { method: opts.method || "GET", headers: headers, body: opts.body, credentials: "same-origin" });
  } catch (e) {
    var ne = new Error("无法连接 BlazeHub 服务，请确认服务已启动");
    ne.network = true;
    throw ne;
  }
  var data = null;
  try { data = await res.json(); } catch (e) {}
  if (!res.ok) {
    var err = new Error((data && (data.message || data.error)) || ("请求失败（HTTP " + res.status + "）"));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function Badge(props) {
  return h("span", {
    style: { fontSize: 11, padding: "1px 7px", borderRadius: 999, background: props.bg || C.bg3, color: props.color || C.sub, whiteSpace: "nowrap", flex: "none", lineHeight: 1.6 }
  }, props.children);
}

function mediaProxyUrl(u) {
  u = String(u || "").trim();
  if (!/^https?:\/\//i.test(u)) return "";
  return "/blazehub/media?u=" + encodeURIComponent(u);
}

function MarketPage() {
  var statusState = useState({ loading: true, bound: false, data: null });
  var status = statusState[0], setStatus = statusState[1];
  var tabState = useState("all");
  var tab = tabState[0], setTab = tabState[1];
  var queryState = useState("");
  var query = queryState[0], setQuery = queryState[1];
  var dqState = useState("");
  var debouncedQuery = dqState[0], setDebouncedQuery = dqState[1];
  var catState = useState("");
  var category = catState[0], setCategory = catState[1];
  var srcState = useState("");
  var source = srcState[0], setSource = srcState[1];
  var catsState = useState([]);
  var cats = catsState[0], setCats = catsState[1];
  var sourcesState = useState([]);
  var sources = sourcesState[0], setSources = sourcesState[1];
  var itemsState = useState([]);
  var items = itemsState[0], setItems = itemsState[1];
  var totalState = useState(0);
  var total = totalState[0], setTotal = totalState[1];
  var pageState = useState(1);
  var page = pageState[0], setPage = pageState[1];
  var loadingState = useState(false);
  var loading = loadingState[0], setLoading = loadingState[1];
  var moreState = useState(false);
  var loadingMore = moreState[0], setLoadingMore = moreState[1];
  var errState = useState("");
  var listError = errState[0], setListError = errState[1];
  var favsState = useState(function () { return {}; });
  var favs = favsState[0], setFavs = favsState[1];
  var favCountState = useState(0);
  var favCount = favCountState[0], setFavCount = favCountState[1];
  var busyState = useState("");
  var busyKey = busyState[0], setBusyKey = busyState[1];
  var toastState = useState("");
  var toastMsg = toastState[0], setToastMsg = toastState[1];
  var installedState = useState(function () { return {}; });
  var installed = installedState[0], setInstalled = installedState[1];
  var installedVerState = useState(function () { return {}; });
  var installedVers = installedVerState[0], setInstalledVers = installedVerState[1];
  var modalState = useState(null);
  var modal = modalState[0], setModal = modalState[1];
  var verExpandState = useState(false);
  var verExpanded = verExpandState[0], setVerExpanded = verExpandState[1];
  var shotState = useState(null);
  var shotView = shotState[0], setShotView = shotState[1];
  var installState = useState(null);
  var installInfo = installState[0], setInstallInfo = installState[1];
  var seqRef = useRef(0);
  var modalSeq = useRef(0);
  var toastTimer = useRef(null);
  var reboundRef = useRef(false);
  var selfShownRef = useRef("");
  var selfState = useState({ loading: true, data: null, busy: false, note: "", error: "" });
  var selfInfo = selfState[0], setSelfInfo = selfState[1];
  var aiState = useState({ loading: true, data: null, error: "" });
  var aiInfo = aiState[0], setAiInfo = aiState[1];
  var aiBusyState = useState("");
  var aiBusy = aiBusyState[0], setAiBusy = aiBusyState[1];
  var aiQueryState = useState("");
  var aiQuery = aiQueryState[0], setAiQuery = aiQueryState[1];
  var aiRecState = useState({ loading: false, data: null, error: "", details: [] });
  var aiRec = aiRecState[0], setAiRec = aiRecState[1];
  var aiPollRef = useRef(null);
  var aiKbShownRef = useRef("");
  // 按本机 DSH 版本过滤不兼容插件
  var compatState = useState({ loading: true, dsh: "", supported: false });
  var compatInfo = compatState[0], setCompatInfo = compatState[1];
  var onlyCompatState = useState(function () {
    try { var v = window.localStorage.getItem("blazehub.compat.only"); return v === null ? true : v === "1"; } catch (e) { return true; }
  });
  var onlyCompat = onlyCompatState[0], setOnlyCompat = onlyCompatState[1];
  var compatMetaState = useState(null);
  var compatMeta = compatMetaState[0], setCompatMeta = compatMetaState[1];
  var facetsState = useState(null);
  var facets = facetsState[0], setFacets = facetsState[1];
  var facetSeq = useRef(0);

  function showToast(msg) {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(function () { setToastMsg(""); }, 2600);
  }
  useEffect(function () {
    return function () { if (toastTimer.current) clearTimeout(toastTimer.current); };
  }, []);

  async function loadCats() {
    try {
      var map = await api("/categories");
      var arr = Object.keys(map || {}).map(function (k) { return [k, map[k]]; });
      arr.sort(function (a, b) { return b[1] - a[1]; });
      setCats(arr.slice(0, 16));
    } catch (e) {}
  }
  async function loadSources() {
    try {
      var list = await api("/sources");
      setSources(Array.isArray(list) ? list : []);
    } catch (e) {}
  }
  async function loadCompat() {
    try {
      var d = await api("/compat");
      var dsh = String((d && d.dsh_version) || "").trim();
      setCompatInfo({ loading: false, dsh: dsh, supported: !!(d && d.supported && dsh) });
    } catch (e) {
      setCompatInfo({ loading: false, dsh: "", supported: false });
    }
  }
  function toggleOnlyCompat() {
    var next = !onlyCompat;
    setOnlyCompat(next);
    try { window.localStorage.setItem("blazehub.compat.only", next ? "1" : "0"); } catch (e) {}
  }
  function compatFiltering() {
    return !!(onlyCompat && compatInfo.supported && compatInfo.dsh);
  }
  function appendCompatQuery(qp) {
    // Host 会自动注入本机 dsh 版本；关闭过滤时不传 compat，仍会返回每项的兼容标记
    if (compatFiltering()) qp.set("compat", "1");
  }
  async function loadFacets() {
    if (tab !== "all") return;
    var seq = ++facetSeq.current;
    var qp = new URLSearchParams();
    qp.set("q", debouncedQuery);
    if (category) qp.set("category", category);
    if (source) qp.set("source", source);
    appendCompatQuery(qp);
    try {
      var f = await api("/facets?" + qp.toString());
      if (seq !== facetSeq.current) return;
      setFacets(f);
    } catch (e) {}
  }
  async function refreshInstalled() {
    try {
      var d = await api("/installed");
      var map = {};
      (d.installed || []).forEach(function (n) { map[n] = true; });
      setInstalled(map);
      setInstalledVers(Object.assign({}, (d && d.versions) || {}));
    } catch (e) {}
  }
  async function refreshSelf() {
    try {
      var d = await api("/self");
      setSelfInfo(function (s) { return Object.assign({}, s, { loading: false, data: d, error: "" }); });
      var lu = d && d.last_update;
      if (lu && lu.message) {
        var tag = String(lu.finishedAt || lu.status || "");
        if (selfShownRef.current !== tag) {
          selfShownRef.current = tag;
          showToast(lu.message);
          api("/self-update/ack", { method: "POST", body: "{}" }).catch(function () {});
        }
      }
    } catch (e) {
      setSelfInfo(function (s) { return Object.assign({}, s, { loading: false, data: null, error: (e && e.message) || "检查市场插件版本失败" }); });
    }
  }
  async function startSelfUpdate() {
    if (selfInfo.busy) return;
    setSelfInfo(function (s) { return Object.assign({}, s, { busy: true, note: "正在检查更新…", error: "" }); });
    try {
      var res = await api("/self-update", { method: "POST", body: "{}" });
      if (res && res.started) {
        setSelfInfo(function (s) { return Object.assign({}, s, { busy: true, note: "正在更新到 v" + (res.to || "最新版") + "，DSH 会自动重载市场插件…", error: "" }); });
      } else {
        setSelfInfo(function (s) { return Object.assign({}, s, { busy: false, note: "", error: (res && res.message) || "更新失败" }); });
      }
    } catch (e) {
      setSelfInfo(function (s) { return Object.assign({}, s, { busy: false, note: "", error: (e && e.message) || "更新失败" }); });
    }
  }
  async function syncFavKeys() {
    try {
      var d = await api("/favorites?size=1");
      var map = {};
      (d.keys || []).forEach(function (k) { map[k] = true; });
      setFavs(map);
      if (d.user) setFavCount(d.user.favorite_count || 0);
    } catch (e) {}
  }
  async function refreshStatus(force) {
    setStatus(function (s) { return Object.assign({}, s, { loading: true }); });
    try {
      var d = await api(force ? "/rebind" : "/status", force ? { method: "POST", body: "{}" } : {});
      setStatus({ loading: false, bound: !!d.bound, data: d });
      if (d.bound) {
        setFavCount(d.favorites_count || 0);
        syncFavKeys();
      } else {
        setFavs({});
        setFavCount(0);
      }
      return d;
    } catch (e) {
      setStatus({ loading: false, bound: false, data: { bound: false, message: e.message || "获取绑定状态失败" } });
    }
  }

  // ---------- AI 智能推荐：配置、本地知识库、请求模型 ----------
  async function refreshAI() {
    try {
      var d = await api("/ai/config");
      setAiInfo({ loading: false, data: d, error: "" });
      var b = d && d.build;
      if (b && b.running) {
        aiKbShownRef.current = "running:" + String(b.startedAt || "");
      } else if (b && b.finishedAt) {
        var tag = "done:" + String(b.finishedAt) + ":" + String(b.error || "ok");
        if (aiKbShownRef.current !== tag) {
          if (aiKbShownRef.current && aiKbShownRef.current.indexOf("running:") === 0) {
            if (b.error) showToast("知识库构建失败：" + b.error);
            else showToast(b.message || "本地知识库构建完成");
          }
          aiKbShownRef.current = tag;
        }
      }
    } catch (e) {
      setAiInfo(function (prev) {
        return { loading: false, data: prev && prev.data ? prev.data : null, error: (e && e.message) || "加载 AI 配置失败" };
      });
    }
  }
  function aiModels() {
    var d = aiInfo && aiInfo.data;
    return (d && Array.isArray(d.models)) ? d.models : [];
  }
  function pickDefaultModel(models) {
    var d = aiInfo && aiInfo.data;
    var def = d && d.default_model;
    if (def) {
      for (var i = 0; i < models.length; i++) {
        if (models[i].provider === def.provider && models[i].id === def.model) return models[i];
      }
    }
    return models[0] || null;
  }
  async function saveAIConfig(patch) {
    setAiBusy("config");
    try {
      var res = await api("/ai/config", { method: "POST", body: JSON.stringify(patch) });
      if (res && res.status) setAiInfo({ loading: false, data: res.status, error: "" });
      if (res && res.ok === false) {
        showToast(res.message || "保存 AI 配置失败");
        return res;
      }
      var st = (res && res.status) || (aiInfo && aiInfo.data);
      if (st && st.enabled && st.kb && !st.kb.ready && st.build && !st.build.running) {
        startKbBuild();
      }
      return res;
    } catch (e) {
      showToast((e && e.message) || "保存 AI 配置失败");
      return null;
    } finally {
      setAiBusy("");
    }
  }
  function toggleAI() {
    if (aiBusy) return;
    var d = aiInfo && aiInfo.data;
    if (!d) return;
    if (d.enabled) {
      saveAIConfig({ enabled: false });
      return;
    }
    var models = aiModels();
    if (!models.length) {
      showToast((d && d.models_error) || "未找到已配置的模型，请先在 DSH「设置 → 模型」中配置");
      refreshAI();
      return;
    }
    var cur = null;
    for (var i = 0; i < models.length; i++) {
      if (models[i].provider === d.provider && models[i].id === d.model) { cur = models[i]; break; }
    }
    if (!cur) cur = pickDefaultModel(models);
    saveAIConfig({ enabled: true, provider: cur.provider, model: cur.id });
  }
  function onPickModel(e) {
    var val = e.target.value || "";
    var idx = val.indexOf("::");
    if (idx < 0) return;
    var provider = val.slice(0, idx);
    var model = val.slice(idx + 2);
    var wasEnabled = !!(aiInfo && aiInfo.data && aiInfo.data.enabled);
    saveAIConfig({ provider: provider, model: model }).then(function (res) {
      if (res && res.ok && wasEnabled) setAiRec({ loading: false, data: null, error: "", details: [] });
    });
  }
  async function startKbBuild() {
    if (aiBusy === "build") return;
    setAiBusy("build");
    try {
      var r = await api("/ai/kb/build", { method: "POST", body: "{}" });
      if (r && r.started) showToast("开始构建本地知识库…");
      else if (r && r.running) showToast("知识库正在构建中");
      refreshAI();
    } catch (e) {
      showToast((e && e.message) || "启动知识库构建失败");
    } finally {
      setAiBusy("");
    }
  }
  async function runRecommend() {
    var q = aiQuery.trim();
    if (!q) { showToast("先描述一下你想找什么样的插件"); return; }
    if (aiRec.loading) return;
    setAiRec({ loading: true, data: null, error: "", details: [] });
    try {
      var r = await api("/ai/recommend", { method: "POST", body: JSON.stringify({ query: q }) });
      if (r && r.ok) {
        setAiRec({ loading: false, data: r, error: r.message || "", details: [] });
      } else {
        setAiRec({ loading: false, data: null, error: (r && r.message) || "推荐失败", details: (r && r.details) || [] });
        if (r && r.error === "kb_outdated") refreshAI();
      }
    } catch (e) {
      setAiRec({ loading: false, data: null, error: (e && e.message) || "推荐失败", details: [] });
    }
  }

  useEffect(function () {
    refreshStatus(false);
    refreshInstalled();
    refreshSelf();
    loadCompat();
    loadCats();
    loadSources();
    refreshAI();
  }, []);

  var aiRunning = !!(aiInfo.data && aiInfo.data.build && aiInfo.data.build.running);
  useEffect(function () {
    if (!aiRunning) {
      if (aiPollRef.current) { clearInterval(aiPollRef.current); aiPollRef.current = null; }
      return;
    }
    if (!aiPollRef.current) {
      aiPollRef.current = setInterval(function () { refreshAI(); }, 900);
    }
    return function () {};
  }, [aiRunning]);
  useEffect(function () {
    return function () { if (aiPollRef.current) clearInterval(aiPollRef.current); };
  }, []);

  useEffect(function () {
    var t = setTimeout(function () { setDebouncedQuery(query.trim()); }, 320);
    return function () { clearTimeout(t); };
  }, [query]);

  // 弹窗打开时按 Esc 关闭（优先关闭截图预览）
  useEffect(function () {
    if (!modal) return;
    function onKey(e) {
      if (e.key !== "Escape") return;
      if (shotView) { setShotView(null); return; }
      if (!(installInfo && installInfo.busy)) {
        modalSeq.current++;
        setModal(null);
        setInstallInfo(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return function () { window.removeEventListener("keydown", onKey); };
  }, [modal && modal.key, installInfo && installInfo.busy, shotView]);

  async function loadList(pageNo, append) {
    var seq = ++seqRef.current;
    if (!append) { setLoading(true); setListError(""); } else { setLoadingMore(true); }
    try {
      var data;
      if (tab === "fav") {
        if (!status.bound) {
          if (seq === seqRef.current) { setItems([]); setTotal(0); setLoading(false); setLoadingMore(false); }
          return;
        }
        data = await api("/favorites?q=" + encodeURIComponent(debouncedQuery) + "&page=" + pageNo + "&size=" + PAGE_SIZE);
        if (seq !== seqRef.current) return;
        var map = {};
        (data.keys || []).forEach(function (k) { map[k] = true; });
        setFavs(map);
        if (data.user) setFavCount(data.user.favorite_count || 0);
      } else {
        var qp = new URLSearchParams();
        qp.set("q", debouncedQuery);
        if (category) qp.set("category", category);
        if (source) qp.set("source", source);
        qp.set("sort", "stars");
        qp.set("page", String(pageNo));
        qp.set("size", String(PAGE_SIZE));
        appendCompatQuery(qp);
        data = await api("/plugins?" + qp.toString());
        if (seq !== seqRef.current) return;
        setCompatMeta(data.compat || null);
      }
      var list = data.items || [];
      setItems(function (prev) { return append ? prev.concat(list) : list; });
      setTotal(data.total || 0);
      setPage(pageNo);
    } catch (e) {
      if (seq !== seqRef.current) return;
      if (e.status === 401 && e.data && e.data.error === "not_bound") {
        setStatus({ loading: false, bound: false, data: e.data });
        setFavs({});
      }
      setListError(e.message || "加载失败");
      if (!append) setItems([]);
    } finally {
      if (seq === seqRef.current) { setLoading(false); setLoadingMore(false); }
    }
  }

  useEffect(function () {
    if (tab === "ai") return;
    if (compatInfo.loading) return; // 等本机 DSH 版本探测完成后再拉列表，避免先展示不兼容插件
    loadList(1, false);
  }, [tab, debouncedQuery, category, source, status.bound, onlyCompat, compatInfo.loading]);

  useEffect(function () {
    if (tab !== "all") return;
    if (compatInfo.loading) return;
    loadFacets();
  }, [tab, debouncedQuery, category, source, onlyCompat, compatInfo.loading]);

  async function toggleFav(p) {
    if (!status.bound) {
      showToast("请先登录 DSH 并绑定 DeepSeek 账号");
      return;
    }
    if (busyKey) return;
    setBusyKey(p.key);
    try {
      var d = await api("/favorites", { method: "POST", body: JSON.stringify({ key: p.key, action: "toggle" }) });
      setFavs(function (prev) {
        var next = Object.assign({}, prev);
        if (d.favorited) next[p.key] = true; else delete next[p.key];
        return next;
      });
      setFavCount(d.total || 0);
      if (tab === "fav" && !d.favorited) {
        setItems(function (prev) { return prev.filter(function (x) { return x.key !== p.key; }); });
        setTotal(function (t) { return Math.max(0, t - 1); });
      }
      showToast(d.favorited ? "已收藏，换机器登录同一 DSH 账号也会同步" : "已取消收藏");
    } catch (e) {
      if (e.status === 401) {
        showToast("账号绑定已失效，请重新绑定");
        refreshStatus(false);
      } else {
        showToast(e.message || "操作失败");
      }
    } finally {
      setBusyKey("");
    }
  }

  // ---------- 详情弹窗 + 本地一键安装 ----------
  function openDetail(p) {
    var key = p && p.key;
    if (!key) return;
    var seq = ++modalSeq.current;
    setShotView(null);
    setInstallInfo(null);
    setVerExpanded(false);
    refreshInstalled();
    setModal({ key: key, loading: true, error: "", data: null });
    api("/detail?key=" + encodeURIComponent(key)).then(function (d) {
      if (seq !== modalSeq.current) return;
      setModal({ key: key, loading: false, error: "", data: d });
    }).catch(function (e) {
      if (seq !== modalSeq.current) return;
      setModal({ key: key, loading: false, error: (e && e.message) || "加载插件详情失败", data: null });
    });
  }

  function closeModal() {
    if (installInfo && installInfo.busy) return;
    modalSeq.current++;
    setShotView(null);
    setModal(null);
    setInstallInfo(null);
  }

  async function startInstall() {
    if (!modal || !modal.data || (installInfo && installInfo.busy)) return;
    var p = modal.data.plugin || {};
    setInstallInfo({ busy: true, message: "正在准备安装…" });
    try {
      var res = await api("/install", { method: "POST", body: JSON.stringify({ key: p.key || modal.key }) });
      if (res && res.ok) {
        setInstallInfo({ busy: false, ok: true, message: res.message || "安装成功", mode: res.mode, application: res.application, version: res.version, upgraded: !!res.upgraded, from: res.from, to: res.to });
        if (res.bundle) {
          setInstalled(function (prev) { var next = Object.assign({}, prev); next[res.bundle] = true; return next; });
        }
        refreshInstalled();
      } else {
        setInstallInfo({ busy: false, ok: false, message: (res && res.message) || "安装失败", mode: res && res.mode, code: res && res.error, diagnostic: res && res.diagnostic, details: (res && res.details) || [] });
      }
    } catch (e) {
      setInstallInfo({ busy: false, ok: false, message: (e && e.message) || "安装失败", details: [] });
    }
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      document.execCommand("copy"); document.body.removeChild(ta);
    } catch (e) {}
  }
  function copyText(btn, text) {
    var done = function () {
      var old = btn.textContent;
      btn.textContent = "已复制";
      setTimeout(function () { btn.textContent = old; }, 1500);
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
        return;
      }
    } catch (e) {}
    fallbackCopy(text); done();
  }

  function isInstalled(p) {
    var names = pluginPackageNames(p || {});
    for (var i = 0; i < names.length; i++) if (installed[names[i]]) return true;
    return false;
  }
  function installedVersionOf(p) {
    var names = pluginPackageNames(p || {});
    for (var i = 0; i < names.length; i++) if (installedVers[names[i]]) return String(installedVers[names[i]]);
    return "";
  }

  var bound = status.bound;
  var stData = status.data || {};
  var serverUrl = stData.serverUrl || "";
  function detailUrl(key) {
    return serverUrl ? serverUrl + "/detail.html?key=" + encodeURIComponent(key) : "#";
  }

  function renderHeader() {
    var user = stData.user;
    var chip;
    if (status.loading && !stData.bound && !stData.message) {
      chip = h("div", { style: { fontSize: 12.5, color: C.dim } }, "正在检查 DSH 登录…");
    } else if (bound && user) {
      chip = h("div", { style: { display: "flex", alignItems: "center", gap: 8, padding: "5px 6px 5px 10px", borderRadius: 999, border: "1px solid " + C.border, background: C.bg } },
        h("span", { style: { width: 22, height: 22, borderRadius: "50%", background: avatarBg(user.name || "u"), color: "#fff", fontSize: 11, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", flex: "none" } }, String(user.name || "D").slice(0, 1).toUpperCase()),
        h("span", { style: { fontSize: 12.5, fontWeight: 600, maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, title: (user.name || "") + (user.contact ? " · " + user.contact : "") }, user.name || "DeepSeek 用户"),
        h("button", { type: "button", className: "bh-btn", onClick: function () { refreshStatus(true); }, style: { fontSize: 11.5, padding: "4px 9px", borderRadius: 999, border: "1px solid " + C.border, background: "transparent", color: C.sub }, title: "重新读取 DSH 登录并绑定" }, "重新绑定")
      );
    } else {
      chip = h("div", { style: { display: "flex", alignItems: "center", gap: 8, padding: "5px 6px 5px 12px", borderRadius: 999, border: "1px solid " + C.border, background: C.bg } },
        h("span", { style: { fontSize: 12.5, color: C.warn, fontWeight: 600 } }, "未绑定"),
        h("button", { type: "button", className: "bh-btn", onClick: function () { refreshStatus(true); }, style: { fontSize: 11.5, padding: "4px 10px", borderRadius: 999, border: "1px solid " + C.border, background: "transparent", color: C.text } }, "重试绑定")
      );
    }
    return h("div", { style: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 14, flexWrap: "wrap" } },
      h("div", { style: { minWidth: 220 } },
        h("div", { style: { display: "flex", alignItems: "center", gap: 9 } },
          h("span", { style: { width: 30, height: 30, borderRadius: 9, background: "linear-gradient(135deg,#ff8a3d,#ff4d6d)", display: "inline-flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 800, fontSize: 15 } }, "D"),
          h("span", { style: { fontSize: 20, fontWeight: 700, letterSpacing: .2 } }, "BlazeHub 插件市场")
        ),
        h("div", { style: { fontSize: 12.5, color: C.sub, marginTop: 6 } }, "在 DSH 里浏览、收藏、一键安装插件；收藏跟当前 DeepSeek 账号走，换机器登录同一账号即可看到。")
      ),
      chip
    );
  }

  function renderSelfBar() {
    var d = selfInfo.data;
    var cur = d && d.current ? "v" + d.current : "";
    var latest = d && d.latest ? "v" + d.latest : "";
    var hasUp = !!(d && d.has_update);
    var smallBtn = function (label, onClick, opts) {
      opts = opts || {};
      return h("button", {
        type: "button", className: "bh-btn", disabled: !!opts.disabled, onClick: onClick,
        title: opts.title || "",
        style: Object.assign({
          fontSize: 11.5, padding: "4px 10px", borderRadius: 999,
          border: "1px solid " + (opts.primary ? C.brand : C.border),
          background: opts.primary ? C.brand : "transparent",
          color: opts.primary ? "#fff" : C.text, whiteSpace: "nowrap", fontFamily: "inherit"
        }, opts.style || {})
      }, label);
    };
    if (selfInfo.busy) {
      return h("div", { style: { display: "flex", alignItems: "center", gap: 8, marginTop: 12, padding: "8px 12px", borderRadius: 12, border: "1px solid rgba(77,107,254,.4)", background: "rgba(77,107,254,.10)", fontSize: 12.5, color: C.text, flexWrap: "wrap" } },
        h("span", { className: "bh-spin" }),
        h("span", { style: { fontWeight: 600 } }, selfInfo.note || "正在更新市场插件…")
      );
    }
    if (selfInfo.error) {
      return h("div", { style: { display: "flex", alignItems: "center", gap: 8, marginTop: 12, padding: "7px 12px", borderRadius: 12, border: "1px solid rgba(229,72,77,.42)", background: "rgba(229,72,77,.10)", fontSize: 12.5, color: C.err, flexWrap: "wrap" } },
        h("span", { style: { flex: 1, minWidth: 180 } }, "更新失败：" + selfInfo.error),
        smallBtn("重试", startSelfUpdate)
      );
    }
    if (d && d.error && !hasUp) {
      return h("div", { style: { display: "flex", alignItems: "center", gap: 8, marginTop: 12, fontSize: 12, color: C.dim, flexWrap: "wrap" } },
        h("span", null, (cur ? "市场插件 " + cur + " · " : "") + "暂时无法检查更新：" + d.error),
        smallBtn("重试", refreshSelf)
      );
    }
    if (!d) return null;
    if (hasUp) {
      var can = d.can_update !== false;
      return h("div", { style: { display: "flex", alignItems: "center", gap: 8, marginTop: 12, padding: "7px 12px", borderRadius: 12, border: "1px solid rgba(232,163,61,.45)", background: "rgba(232,163,61,.10)", fontSize: 12.5, flexWrap: "wrap" } },
        h("span", { style: { flex: 1, minWidth: 180 } },
          "市场插件 " + (cur || "未知版本") + " · 发现新版本 " + latest,
          can ? null : h("span", { style: { color: C.dim, fontSize: 11.5 } }, "（当前环境需在「设置 → 插件」手动更新）")
        ),
        smallBtn("更新到 " + latest, startSelfUpdate, { primary: true, disabled: !can, title: "移除旧版并安装新版市场插件" })
      );
    }
    return h("div", { style: { display: "flex", alignItems: "center", gap: 8, marginTop: 12, fontSize: 12, color: C.dim } },
      h("span", null, "市场插件 " + (cur || "未知版本") + " · 已是最新"),
      smallBtn("检查更新", refreshSelf)
    );
  }

  function renderUnbound() {
    if (bound || status.loading) return null;
    var msg = stData.message || "请先在 DSH 中登录 DeepSeek 账号，再点击“重试绑定”";
    return h("div", { style: { marginTop: 14, padding: "11px 14px", borderRadius: 12, border: "1px solid " + C.warn, background: "rgba(232,163,61,.12)", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" } },
      h("span", { style: { fontSize: 14 } }, "⚠"),
      h("div", { style: { flex: 1, minWidth: 200 } },
        h("div", { style: { fontSize: 13, fontWeight: 600 } }, "尚未绑定 DSH 登录账号"),
        h("div", { style: { fontSize: 12.5, color: C.sub, marginTop: 2 } }, msg)
      ),
      h("button", { type: "button", className: "bh-btn", onClick: function () { refreshStatus(true); }, style: { fontSize: 12.5, padding: "6px 12px", borderRadius: 9, border: "1px solid " + C.warn, background: "transparent", color: C.text, cursor: "pointer" } }, "重新绑定")
    );
  }

  function renderToolbar() {
    var tabBtn = function (id, label, count) {
      var active = tab === id;
      return h("button", {
        key: id, type: "button", className: "bh-tabin",
        onClick: function () { setTab(id); },
        style: {
          padding: "7px 14px", borderRadius: 999, fontSize: 13, fontWeight: active ? 650 : 500,
          border: "1px solid " + (active ? C.brand : C.border),
          background: active ? C.brand : "transparent",
          color: active ? "#fff" : C.sub, whiteSpace: "nowrap"
        }
      }, label + (typeof count === "number" ? " " + count : ""));
    };
    return h("div", { style: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 20 } },
      h("div", { style: { display: "flex", gap: 6, background: C.bg, padding: 3, borderRadius: 999, border: "1px solid " + C.border } },
        tabBtn("all", "全部插件"),
        tabBtn("fav", "我的收藏", favCount),
        tabBtn("ai", "✦ AI 推荐")
      ),
      tab !== "ai"
        ? h("input", {
            className: "bh-input", type: "search", value: query, placeholder: tab === "fav" ? "搜索我的收藏…" : "搜索插件名称、作者、描述…",
            onChange: function (e) { setQuery(e.target.value); },
            style: { flex: "1 1 220px", maxWidth: 380, padding: "8px 12px", borderRadius: 10, border: "1px solid " + C.border, background: C.bg, color: C.text, fontSize: 13, fontFamily: "inherit" }
          })
        : h("span", { style: { flex: "1 1 200px", fontSize: 12.5, color: C.dim } }, "描述你的需求，由本地已配置的模型结合本地 Wiki 知识库推荐 Top 10 插件"),
      h("span", { style: { marginLeft: "auto", fontSize: 12.5, color: C.dim, whiteSpace: "nowrap" } },
        tab === "ai"
          ? ((aiInfo.data && aiInfo.data.kb && aiInfo.data.kb.ready) ? "本地知识库 " + fmtNum(aiInfo.data.kb.count) + " 个插件" : "")
          : (loading ? "加载中…" : (total > 0 ? "共 " + fmtNum(total) + " 个" : ""))
      )
    );
  }

  function renderFilters() {
    if (tab !== "all") return null;
    var catList = cats;
    var srcList = sources;
    var categoryAllCount = null;
    var sourceAllCount = null;
    if (facets) {
      var counts = facets.categories || {};
      var entries = Object.keys(counts).map(function (k) { return [k, counts[k]]; });
      entries.sort(function (a, b) { return b[1] - a[1]; });
      var shown = debouncedQuery ? entries : entries.slice(0, 16);
      if (category && !shown.some(function (p) { return p[0] === category; })) shown = [[category, counts[category] || 0]].concat(shown);
      catList = shown;
      if (typeof facets.category_all === "number") categoryAllCount = facets.category_all;
      var sl = Array.isArray(facets.sources) ? facets.sources.slice() : [];
      var filtering = debouncedQuery !== "" || category !== "";
      sl = sl.filter(function (s) { return !filtering || s.count > 0 || s.name === source; });
      srcList = sl;
      if (typeof facets.source_all === "number") sourceAllCount = facets.source_all;
    }
    var chips = [];
    chips.push(h("button", {
      key: "__all", type: "button", className: "bh-chip",
      onClick: function () { setCategory(""); },
      style: { fontSize: 12, padding: "4px 10px", borderRadius: 999, border: "1px solid " + (!category ? C.brand : C.border), background: !category ? "rgba(77,107,254,.16)" : "transparent", color: !category ? C.text : C.sub }
    }, "全部分类" + (categoryAllCount !== null ? " " + categoryAllCount : "")));
    catList.forEach(function (pair) {
      var code = pair[0], n = pair[1];
      var active = category === code;
      chips.push(h("button", {
        key: code, type: "button", className: "bh-chip",
        onClick: function () { setCategory(active ? "" : code); },
        style: { fontSize: 12, padding: "4px 10px", borderRadius: 999, border: "1px solid " + (active ? C.brand : C.border), background: active ? "rgba(77,107,254,.16)" : "transparent", color: active ? C.text : C.sub }
      }, catName(code) + " " + n));
    });
    var srcChips = [];
    if (srcList.length > 0) {
      srcChips.push(h("button", {
        key: "__allsrc", type: "button", className: "bh-chip",
        onClick: function () { setSource(""); },
        style: { fontSize: 12, padding: "4px 10px", borderRadius: 999, border: "1px solid " + (!source ? C.brand : C.border), background: !source ? "rgba(77,107,254,.16)" : "transparent", color: !source ? C.text : C.sub }
      }, "全部来源" + (sourceAllCount !== null ? " " + sourceAllCount : "")));
      srcList.forEach(function (s) {
        var active = source === s.name;
        srcChips.push(h("button", {
          key: s.name, type: "button", className: "bh-chip", title: s.name,
          onClick: function () { setSource(active ? "" : s.name); },
          style: { fontSize: 12, padding: "4px 10px", borderRadius: 999, border: "1px solid " + (active ? C.brand : C.border), background: active ? "rgba(77,107,254,.16)" : "transparent", color: active ? C.text : C.sub }
        }, shortSource(s.name) + " " + s.count));
      });
    }
    var compatRow = null;
    if (compatInfo.supported) {
      var on = onlyCompat;
      var filteredN = (compatMeta && typeof compatMeta.filtered === "number") ? compatMeta.filtered : 0;
      compatRow = h("div", { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
        h("button", {
          type: "button", role: "switch", "aria-checked": on ? "true" : "false", "aria-label": "仅显示兼容当前 DSH 版本的插件",
          onClick: toggleOnlyCompat,
          title: on ? "点击显示全部插件（不兼容的会标注）" : "点击仅显示兼容当前 DSH 版本的插件",
          style: { width: 34, height: 20, borderRadius: 999, border: "none", padding: 0, position: "relative", flex: "none", cursor: "pointer", background: on ? C.brand : "var(--dsw-alias-border-l3, rgba(127,127,127,.45))", transition: "background .15s" }
        }, h("span", { style: { position: "absolute", top: 2, left: on ? 16 : 2, width: 16, height: 16, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,.35)", transition: "left .15s" } })),
        h("span", { style: { fontSize: 12, color: C.text, fontWeight: 600 } }, "仅显示兼容当前 DSH 版本的插件"),
        h("span", { style: { fontSize: 11.5, color: C.dim, fontFamily: MONO } }, compatInfo.dsh),
        on && filteredN > 0 ? h("span", { style: { fontSize: 11.5, color: C.dim } }, "· 已过滤 " + filteredN + " 个不兼容插件") : null,
        !on ? h("span", { style: { fontSize: 11.5, color: C.warn } }, "· 当前显示全部插件，不兼容的会标红") : null
      );
    }
    return h("div", { style: { marginTop: 12, display: "flex", flexDirection: "column", gap: 8 } },
      compatRow,
      srcChips.length > 0 ? h("div", { style: { display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" } },
        h("span", { style: { fontSize: 11.5, color: C.dim, flex: "none", width: 32 } }, "来源"),
        srcChips
      ) : null,
      h("div", { style: { display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" } },
        h("span", { style: { fontSize: 11.5, color: C.dim, flex: "none", width: 32 } }, "分类"),
        chips
      )
    );
  }

  function renderCard(p) {
    var isFav = !!favs[p.key];
    var busy = busyKey === p.key;
    var inst = isInstalled(p);
    var desc = p.description || p.description_en || p.title_en || "暂无描述";
    var badges = [];
    if (inst) badges.push(h(Badge, { key: "inst", bg: "rgba(77,107,254,.15)", color: C.brand }, "已安装"));
    if (p.featured) badges.push(h(Badge, { key: "feat", bg: "rgba(232,163,61,.18)", color: C.warn }, "精选"));
    if (p.has_artifact) badges.push(h(Badge, { key: "art", bg: "rgba(43,182,115,.16)", color: C.ok }, "已镜像"));
    if (p.compat_ok === false) badges.push(h(Badge, { key: "compat", bg: "rgba(229,72,77,.15)", color: C.err }, "不兼容"));
    return h("div", { key: p.key, className: "bh-card", style: { border: "1px solid " + C.border, borderRadius: 14, background: C.bg, padding: "14px 15px 13px", display: "flex", flexDirection: "column", minWidth: 0 } },
      h("div", { style: { display: "flex", gap: 11, alignItems: "flex-start" } },
        h("div", { style: { width: 40, height: 40, borderRadius: 11, background: avatarBg(p.key), color: "#fff", fontWeight: 750, fontSize: 17, display: "flex", alignItems: "center", justifyContent: "center", flex: "none" } }, initialOf(p)),
        h("div", { style: { minWidth: 0, flex: 1 } },
          h("div", { style: { display: "flex", alignItems: "center", gap: 6, minWidth: 0 } },
            h("button", { type: "button", className: "bh-link-btn", title: p.title || p.name, onClick: function () { openDetail(p); } }, p.title || p.name || p.key),
            badges.length > 0 ? h("span", { style: { display: "inline-flex", alignItems: "center", gap: 4, flex: "none" } }, badges) : null
          ),
          h("div", { style: { fontSize: 12, color: C.dim, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, p.owner || p.npm || "unknown")
        )
      ),
      h("div", { style: { fontSize: 12.5, color: C.sub, lineHeight: 1.55, marginTop: 10, minHeight: 38, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" } }, desc),
      p.compat_ok === false
        ? h("div", { style: { fontSize: 11.5, color: C.err, marginTop: 6, lineHeight: 1.5 } },
            "不兼容当前 DSH" + (compatInfo.dsh ? " " + compatInfo.dsh : "") + (p.compat_req ? "（要求 " + p.compat_req + "）" : ""))
        : null,
      h("div", { style: { display: "flex", alignItems: "center", gap: 8, marginTop: 12, flexWrap: "wrap" } },
        h("span", { style: { fontSize: 12, color: C.dim, whiteSpace: "nowrap" } }, "★ " + fmtNum(p.stars)),
        p.category ? h("span", { style: { fontSize: 11.5, padding: "2px 8px", borderRadius: 999, background: C.bg3, color: C.sub, whiteSpace: "nowrap" } }, catName(p.category)) : null,
        h("span", { style: { flex: 1 } }),
        h("button", {
          type: "button", className: "bh-btn", disabled: busy,
          onClick: function () { toggleFav(p); },
          title: isFav ? "取消收藏" : "收藏（跟 DSH 登录账号同步）",
          style: {
            fontSize: 12.5, padding: "5px 10px", borderRadius: 9, whiteSpace: "nowrap",
            border: "1px solid " + (isFav ? C.warn : C.border),
            background: isFav ? "rgba(232,163,61,.14)" : "transparent",
            color: isFav ? C.warn : C.text
          }
        }, busy ? "…" : (isFav ? "★ 已收藏" : "☆ 收藏")),
        h("button", {
          type: "button", className: "bh-btn",
          onClick: function () { openDetail(p); },
          style: { fontSize: 12.5, color: C.sub, padding: "5px 9px", border: "1px solid " + C.border, borderRadius: 9, whiteSpace: "nowrap", background: "transparent" }
        }, "详情")
      )
    );
  }

  function renderList() {
    if (tab === "fav" && !bound) {
      return h("div", { style: { marginTop: 28, textAlign: "center", color: C.sub, fontSize: 13.5, padding: "38px 16px", border: "1px dashed " + C.border, borderRadius: 14 } },
        h("div", { style: { fontSize: 22, marginBottom: 6 } }, "☆"),
        "登录 DSH 并完成绑定后，这里会显示你的收藏，换机器也会同步过来。"
      );
    }
    if (loading && items.length === 0) {
      return h("div", { style: { marginTop: 28, textAlign: "center", color: C.dim, fontSize: 13, padding: "40px 0" } }, "正在加载插件…");
    }
    if (listError) {
      return h("div", { style: { marginTop: 28, textAlign: "center", color: C.err, fontSize: 13, padding: "32px 16px", border: "1px solid " + C.border, borderRadius: 14 } },
        h("div", null, listError),
        h("button", { type: "button", className: "bh-btn", onClick: function () { loadList(1, false); }, style: { marginTop: 10, padding: "6px 14px", borderRadius: 9, border: "1px solid " + C.border, background: "transparent", color: C.text, cursor: "pointer" } }, "重试")
      );
    }
    if (!loading && items.length === 0) {
      return h("div", { style: { marginTop: 28, textAlign: "center", color: C.sub, fontSize: 13.5, padding: "40px 16px", border: "1px dashed " + C.border, borderRadius: 14 } },
        h("div", { style: { fontSize: 22, marginBottom: 6 } }, "⌕"),
        tab === "fav" ? "还没有收藏，去「全部插件」点 ☆ 收藏吧。" : "没有找到匹配的插件",
        (tab === "all" && compatFiltering())
          ? h("div", { style: { marginTop: 10 } },
              h("div", { style: { fontSize: 12.5, color: C.sub, marginBottom: 10, lineHeight: 1.6 } }, "已开启「仅显示兼容当前 DSH 版本（" + compatInfo.dsh + "）」，可能匹配的插件都与当前版本不兼容。"),
              h("button", {
                type: "button", className: "bh-btn", onClick: toggleOnlyCompat,
                style: { padding: "7px 16px", borderRadius: 10, border: "1px solid " + C.border, background: C.bg, color: C.text, fontSize: 12.5, cursor: "pointer" }
              }, "关闭兼容过滤，查看全部插件")
            )
          : null
      );
    }
    return h("div", null,
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(300px,1fr))", gap: 12, marginTop: 16 } }, items.map(renderCard)),
      page * PAGE_SIZE < total ? h("div", { style: { textAlign: "center", marginTop: 18 } },
        h("button", {
          type: "button", className: "bh-btn", disabled: loadingMore,
          onClick: function () { loadList(page + 1, true); },
          style: { padding: "8px 20px", borderRadius: 10, border: "1px solid " + C.border, background: C.bg, color: C.text, fontSize: 13 }
        }, loadingMore ? "加载中…" : "加载更多")
      ) : null
    );
  }

  function renderRecCard(it, i) {
    var p = { key: it.key, title: it.title, name: it.name, owner: it.owner, npm: it.npm, category: it.category, stars: it.stars, downloads: it.downloads };
    var inst = isInstalled(p);
    var isFav = !!favs[it.key];
    var busyFav = busyKey === it.key;
    var rank = i + 1;
    var rankBg = rank === 1 ? "linear-gradient(135deg,#ffb347,#ff7a18)"
      : rank === 2 ? "linear-gradient(135deg,#b8c4d6,#8b98ae)"
        : rank === 3 ? "linear-gradient(135deg,#e0a478,#b8734a)" : C.bg3;
    return h("div", { key: it.key, style: { marginTop: 10, padding: "13px 14px", borderRadius: 14, border: "1px solid " + C.border, background: C.bg } },
      h("div", { style: { display: "flex", alignItems: "flex-start", gap: 10 } },
        h("div", { style: { width: 28, height: 28, borderRadius: 9, background: rankBg, color: rank <= 3 ? "#fff" : C.sub, fontWeight: 750, fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center", flex: "none" } }, "#" + rank),
        h("div", { style: { flex: 1, minWidth: 0 } },
          h("div", { style: { display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" } },
            h("button", {
              type: "button", className: "bh-link-btn", title: it.key,
              onClick: function () { openDetail(p); },
              style: { fontSize: 14.5, fontWeight: 700, whiteSpace: "normal", overflow: "visible", textOverflow: "clip", wordBreak: "break-word" }
            }, it.title || it.name || it.key),
            inst ? h(Badge, { bg: "rgba(77,107,254,.15)", color: C.brand }, "已安装") : null,
            it.featured ? h(Badge, { bg: "rgba(232,163,61,.18)", color: C.warn }, "精选") : null,
            it.has_artifact ? h(Badge, { bg: "rgba(43,182,115,.16)", color: C.ok }, "已镜像") : null
          ),
          h("div", { style: { display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap", marginTop: 4, fontSize: 11.5, color: C.dim } },
            it.owner ? h("span", null, "by " + it.owner) : null,
            it.category ? h("span", null, catName(it.category)) : null,
            h("span", null, "★ " + fmtNum(it.stars || 0)),
            h("span", null, "下载 " + fmtNum(it.downloads || 0)),
            it.latest_version ? h("span", { style: { fontFamily: MONO } }, "v" + it.latest_version) : null
          )
        )
      ),
      h("div", { style: { marginTop: 9, padding: "8px 10px", borderRadius: 10, background: "rgba(77,107,254,.08)", border: "1px solid rgba(77,107,254,.22)", fontSize: 12.5, lineHeight: 1.65, color: C.text } },
        h("span", { style: { color: C.brand, fontWeight: 650, marginRight: 6 } }, "✦ AI 推荐理由"), it.reason
      ),
      it.description ? h("div", { style: { marginTop: 8, fontSize: 12, color: C.sub, lineHeight: 1.6, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" } }, it.description) : null,
      h("div", { style: { display: "flex", alignItems: "center", gap: 8, marginTop: 10, flexWrap: "wrap" } },
        h("span", { style: { fontSize: 11.5, color: C.dim, fontFamily: MONO, flex: "1 1 120px", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, title: it.key }, it.key),
        h("button", {
          type: "button", className: "bh-btn", disabled: busyFav,
          onClick: function () { toggleFav(p); },
          style: { fontSize: 12, padding: "5px 10px", borderRadius: 9, border: "1px solid " + (isFav ? C.warn : C.border), background: isFav ? "rgba(232,163,61,.14)" : "transparent", color: isFav ? C.warn : C.text, cursor: "pointer", whiteSpace: "nowrap" }
        }, busyFav ? "…" : (isFav ? "★ 已收藏" : "☆ 收藏")),
        h("button", {
          type: "button", className: "bh-btn",
          onClick: function () { openDetail(p); },
          style: { fontSize: 12, padding: "5px 12px", borderRadius: 9, border: "1px solid " + C.brand, background: C.brand, color: "#fff", cursor: "pointer", fontWeight: 600, whiteSpace: "nowrap" }
        }, "详情 / 安装")
      )
    );
  }

  function renderRecommendResult() {
    if (aiRec.loading) {
      var curModel = (aiInfo.data && aiInfo.data.model) || "";
      return h("div", { style: { marginTop: 14, padding: "12px 14px", borderRadius: 12, border: "1px solid rgba(77,107,254,.35)", background: "rgba(77,107,254,.08)", display: "flex", alignItems: "center", gap: 9, fontSize: 12.5, color: C.text } },
        h("span", { className: "bh-spin" }),
        h("span", null, "正在检索本地知识库并请求模型推荐" + (curModel ? "（" + curModel + "）" : "") + "，通常需要几秒到几十秒…")
      );
    }
    if (aiRec.error) {
      return h("div", { style: { marginTop: 14, padding: "12px 14px", borderRadius: 12, border: "1px solid rgba(229,72,77,.42)", background: "rgba(229,72,77,.10)", color: C.err, fontSize: 12.5, lineHeight: 1.65 } },
        h("div", null, aiRec.error),
        aiRec.details && aiRec.details.length ? h("div", { style: { marginTop: 8, padding: "8px 10px", borderRadius: 9, background: C.bg, border: "1px solid " + C.border, color: C.sub, fontFamily: MONO, fontSize: 11.5, whiteSpace: "pre-wrap", wordBreak: "break-word" } },
          aiRec.details.map(function (line, i) { return h("div", { key: i }, line); })
        ) : null,
        h("button", { type: "button", className: "bh-btn", onClick: runRecommend, style: { marginTop: 10, padding: "6px 13px", borderRadius: 9, border: "1px solid " + C.border, background: "transparent", color: C.text, cursor: "pointer", fontSize: 12.5 } }, "重试")
      );
    }
    var data = aiRec.data;
    if (!data) return null;
    var items = data.items || [];
    if (!items.length) {
      return h("div", { style: { marginTop: 14, padding: "14px", borderRadius: 12, border: "1px dashed " + C.border, color: C.sub, fontSize: 12.5, textAlign: "center" } }, data.message || "没有找到合适的插件，换个描述再试");
    }
    return h("div", { style: { marginTop: 16 } },
      h("div", { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 2 } },
        h("span", { style: { fontSize: 13.5, fontWeight: 700 } }, "为你推荐 Top " + items.length),
        h("span", { style: { fontSize: 11.5, color: C.dim } },
          "本地知识库候选 " + (data.candidates || 0) + " 个"
          + (data.dsh_version ? "（已过滤不兼容 DSH " + data.dsh_version + " 的 " + (data.filtered_incompatible || 0) + " 个）" : "")
          + " · 模型 " + (data.model || "") + " · 耗时 " + ((data.elapsed_ms || 0) / 1000).toFixed(1) + "s"
        )
      ),
      items.map(function (it, i) { return renderRecCard(it, i); })
    );
  }

  function renderAIPanel() {
    if (aiInfo.loading && !aiInfo.data) {
      return h("div", { style: { marginTop: 24, textAlign: "center", color: C.dim, fontSize: 13, padding: "40px 0" } }, "正在读取 DSH 模型配置…");
    }
    if (aiInfo.error && !aiInfo.data) {
      return h("div", { style: { marginTop: 24, textAlign: "center", color: C.err, fontSize: 13, padding: "32px 16px", border: "1px solid " + C.border, borderRadius: 14 } },
        h("div", null, "加载 AI 推荐配置失败：" + aiInfo.error),
        h("button", { type: "button", className: "bh-btn", onClick: refreshAI, style: { marginTop: 10, padding: "6px 14px", borderRadius: 9, border: "1px solid " + C.border, background: "transparent", color: C.text, cursor: "pointer" } }, "重试")
      );
    }
    var d = aiInfo.data || {};
    var kb = d.kb || {};
    var build = d.build || {};
    var models = Array.isArray(d.models) ? d.models : [];
    var enabled = !!d.enabled;
    var saving = aiBusy === "config";
    var building = !!build.running;
    var selVal = (d.provider && d.model) ? (d.provider + "::" + d.model) : "";
    var kbSize = kb.bytes ? (kb.bytes >= 1048576 ? (kb.bytes / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(kb.bytes / 1024)) + " KB") : "";
    var buildPct = build.total > 0 ? Math.min(100, Math.round((build.done / build.total) * 100)) : 0;
    var cardStyle = { marginTop: 14, padding: "16px 18px", borderRadius: 16, border: "1px solid " + C.border, background: C.bg };

    var toggle = h("button", {
      type: "button", role: "switch", "aria-checked": enabled ? "true" : "false", "aria-label": "启用 AI 智能推荐",
      disabled: saving, onClick: toggleAI,
      title: enabled ? "关闭 AI 智能推荐" : "开启 AI 智能推荐",
      style: { width: 40, height: 23, borderRadius: 999, border: "none", padding: 0, position: "relative", flex: "none", cursor: saving ? "default" : "pointer", background: enabled ? C.brand : "var(--dsw-alias-border-l3, rgba(127,127,127,.45))", opacity: saving ? 0.65 : 1, transition: "background .15s" }
    }, h("span", { style: { position: "absolute", top: 2.5, left: enabled ? 19 : 2.5, width: 18, height: 18, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,.35)", transition: "left .15s" } }));

    var modelRow = h("div", { style: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 14 } },
      h("span", { style: { fontSize: 12.5, color: C.sub, fontWeight: 600, flex: "none" } }, "模型"),
      models.length
        ? h("select", {
            value: selVal, onChange: onPickModel, disabled: saving, "aria-label": "选择本地已配置的模型",
            style: { flex: "1 1 260px", maxWidth: 460, padding: "8px 10px", borderRadius: 10, border: "1px solid " + C.border, background: C.bg3, color: C.text, fontSize: 13, fontFamily: "inherit", outline: "none", cursor: saving ? "default" : "pointer" }
          },
          h("option", { value: "" }, "请选择本地已配置的模型"),
          models.map(function (m) {
            var label = (m.provider_name && m.provider_name !== m.id ? m.provider_name + " · " : m.provider + " · ") + (m.name && m.name !== m.id ? m.name + "（" + m.id + "）" : m.id);
            return h("option", { key: m.provider + "::" + m.id, value: m.provider + "::" + m.id }, label);
          })
        )
        : h("span", { style: { fontSize: 12.5, color: C.warn, flex: "1 1 240px", lineHeight: 1.6 } }, (d.models_error || "未找到本地已配置的模型") + "。请到 DSH「设置 → 模型」中配置并启用模型后点右侧刷新。"),
      h("button", { type: "button", className: "bh-btn", onClick: refreshAI, title: "重新读取 DSH 模型配置", style: { fontSize: 12, padding: "6px 12px", borderRadius: 9, border: "1px solid " + C.border, background: "transparent", color: C.sub, cursor: "pointer", flex: "none" } }, "刷新模型")
    );

    var warnLine = d.model_error && enabled ? h("div", { style: { marginTop: 10, fontSize: 12, color: C.warn, lineHeight: 1.6 } }, "提示：" + d.model_error) : null;

    var kbBlock;
    if (building) {
      kbBlock = h("div", null,
        h("div", { style: { display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: C.text, fontWeight: 600, flexWrap: "wrap" } },
          h("span", { className: "bh-spin" }),
          h("span", null, (build.phase ? build.phase + " · " : "") + (build.message || "正在构建本地知识库…")),
          build.total > 0 ? h("span", { style: { fontSize: 11.5, color: C.dim, fontWeight: 500 } }, build.done + " / " + build.total + (buildPct ? "（" + buildPct + "%）" : "")) : null
        ),
        h("div", { style: { marginTop: 8, height: 6, borderRadius: 999, background: C.bg3, overflow: "hidden" } },
          h("div", { style: { height: "100%", width: (buildPct > 0 ? buildPct : 12) + "%", background: C.brand, borderRadius: 999, transition: "width .25s" } })
        ),
        h("div", { style: { marginTop: 6, fontSize: 11.5, color: C.dim, lineHeight: 1.6 } }, "正在拉取全部插件到本地，生成 Wiki 分类页面与检索索引；构建在 DSH Host 中后台进行，离开面板也会继续。")
      );
    } else if (kb.ready) {
      var built = kb.built_at ? new Date(kb.built_at).toLocaleString("zh-CN") : "";
      kbBlock = h("div", { style: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" } },
        h("div", { style: { flex: "1 1 260px", minWidth: 0 } },
          h("div", { style: { fontSize: 12.5, color: C.text, fontWeight: 600 } }, "本地知识库已就绪：" + fmtNum(kb.count) + " 个插件" + (kbSize ? " · " + kbSize : "")),
          h("div", { style: { fontSize: 11.5, color: C.dim, marginTop: 3, lineHeight: 1.6, wordBreak: "break-all" } }, "构建于 " + built + (kb.path ? " · 目录：" + kb.path : "")),
          kb.compat === false
            ? h("div", { style: { fontSize: 11.5, color: C.warn, marginTop: 3, lineHeight: 1.6 } }, "知识库为旧版，未包含版本兼容信息；推荐时会自动重建以过滤不兼容插件。")
            : (d.dsh_version
              ? h("div", { style: { fontSize: 11.5, color: C.ok, marginTop: 3, lineHeight: 1.6 } }, "AI 推荐会自动排除不兼容当前 DSH 版本（" + d.dsh_version + "）的插件")
              : null)
        ),
        h("button", {
          type: "button", className: "bh-btn", disabled: !enabled || saving || building, onClick: startKbBuild,
          title: enabled ? "重新拉取全部插件并重建知识库" : "开启 AI 智能推荐后可重建",
          style: { fontSize: 12.5, padding: "7px 13px", borderRadius: 9, border: "1px solid " + C.border, background: "transparent", color: enabled ? C.text : C.dim, cursor: enabled ? "pointer" : "default", flex: "none" }
        }, "重新构建")
      );
    } else {
      kbBlock = h("div", { style: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" } },
        h("div", { style: { flex: "1 1 260px", fontSize: 12.5, color: C.sub, lineHeight: 1.6 } },
          build.error ? h("span", { style: { color: C.err } }, "上次构建失败：" + build.error) : "尚未构建本地知识库。开启后会拉取全部插件并在本地生成 Wiki 知识库（约需几十秒）。"
        ),
        h("button", {
          type: "button", className: "bh-mbtn", disabled: !enabled || saving || building, onClick: startKbBuild,
          style: { fontSize: 12.5, padding: "8px 15px", borderRadius: 10, opacity: (!enabled || saving || building) ? 0.55 : 1, cursor: (!enabled || saving || building) ? "default" : "pointer", flex: "none" }
        }, "构建本地知识库")
      );
    }

    var recBlock = null;
    if (enabled) {
      recBlock = h("div", { style: cardStyle },
        h("div", { style: { display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" } },
          h("span", { style: { fontSize: 14, fontWeight: 700 } }, "告诉 AI 你想要什么插件"),
          h("span", { style: { fontSize: 11.5, color: C.dim } }, "基于本地知识库检索 + 当前模型推荐 Top 10")
        ),
        h("textarea", {
          className: "bh-input", value: aiQuery, rows: 2, maxLength: 500,
          placeholder: "例如：想要一个帮我记住项目偏好和决策的插件；或者让 DSH 界面更好看的主题；或者能定时提醒我写日报的工具…",
          onChange: function (e) { setAiQuery(e.target.value); },
          onKeyDown: function (e) { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); runRecommend(); } },
          disabled: aiRec.loading,
          style: { width: "100%", resize: "vertical", minHeight: 64, padding: "10px 12px", borderRadius: 12, border: "1px solid " + C.border, background: C.bg3, color: C.text, fontSize: 13.5, lineHeight: 1.6, fontFamily: "inherit", boxSizing: "border-box" }
        }),
        h("div", { style: { display: "flex", alignItems: "center", gap: 10, marginTop: 10, flexWrap: "wrap" } },
          h("button", {
            type: "button", className: "bh-mbtn",
            disabled: aiRec.loading || !aiQuery.trim() || !kb.ready,
            onClick: runRecommend,
            style: { display: "inline-flex", alignItems: "center", gap: 7, fontSize: 13, padding: "9px 16px", borderRadius: 10, opacity: (aiRec.loading || !aiQuery.trim() || !kb.ready) ? 0.55 : 1, cursor: (aiRec.loading || !aiQuery.trim() || !kb.ready) ? "default" : "pointer" }
          },
            aiRec.loading ? h("span", { className: "bh-spin", style: { borderColor: "#fff", borderTopColor: "transparent", borderWidth: 2, borderStyle: "solid" } }) : null,
            aiRec.loading ? "正在推荐…" : "✦ 推荐 Top 10"
          ),
          h("span", { style: { fontSize: 11.5, color: C.dim } }, !kb.ready ? "请等待本地知识库构建完成" : (d.dsh_version ? "已排除不兼容 DSH " + d.dsh_version + " 的插件 · Ctrl/⌘ + Enter 快速发送" : "Ctrl/⌘ + Enter 快速发送")),
          h("span", { style: { marginLeft: "auto", fontSize: 11.5, color: C.dim } }, String(aiQuery.length) + "/500")
        ),
        renderRecommendResult()
      );
    }

    return h("div", null,
      h("div", { style: cardStyle },
        h("div", { style: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" } },
          h("div", { style: { flex: "1 1 260px", minWidth: 0 } },
            h("div", { style: { fontSize: 14.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 7 } },
              h("span", null, "✦ AI 智能推荐"),
              enabled ? h(Badge, { bg: "rgba(43,182,115,.15)", color: C.ok }, "已开启") : h(Badge, null, "未开启")
            ),
            h("div", { style: { fontSize: 12.5, color: C.sub, lineHeight: 1.65, marginTop: 4 } },
              "开启后选择一个本地已配置的模型，把 BlazeHub 全部插件拉取到本地生成 Wiki 知识库，再由模型结合知识库为你的需求推荐 Top 10 插件。模型 Token 消耗由你本地的模型配置承担。"
            )
          ),
          h("div", { style: { display: "flex", alignItems: "center", gap: 8, flex: "none" } },
            h("span", { style: { fontSize: 12.5, color: C.sub, fontWeight: 600 } }, enabled ? "已开启" : "已关闭"),
            toggle
          )
        ),
        modelRow,
        warnLine,
        h("div", { style: { height: 1, background: C.border, margin: "14px 0 12px" } }),
        h("div", { style: { fontSize: 12, fontWeight: 650, color: C.dim, marginBottom: 8, letterSpacing: .3 } }, "本地 Wiki 知识库"),
        kbBlock
      ),
      !enabled ? h("div", { style: Object.assign({}, cardStyle, { color: C.dim, fontSize: 12.5, lineHeight: 1.7, textAlign: "center", borderStyle: "dashed" }) },
        "打开上方开关并选择本地模型后，这里会出现 AI 推荐输入框；若已有本地知识库会直接复用，无需重复构建。"
      ) : recBlock
    );
  }

  function renderModal() {
    if (!modal) return null;
    var data = modal.data;
    var loadingModal = modal.loading;
    var p = (data && data.plugin) || {};
    var versions = (data && data.versions) || [];
    var sources = (data && data.source_tags) || [];
    var caps = [];
    try { caps = JSON.parse(p.capabilities || "[]"); } catch (e) {}
    if (!Array.isArray(caps)) caps = [];
    var shots = [];
    try { shots = JSON.parse(p.screenshots || "[]"); } catch (e) {}
    if (!Array.isArray(shots)) shots = [];
    shots = shots.map(mediaProxyUrl).filter(Boolean).slice(0, 8);
    var iconSrc = mediaProxyUrl(p.icon_url);
    var inst = data ? isInstalled(p) : false;
    var compatBlock = (data && data.compat) || null;
    var incompatible = !!(compatBlock && compatBlock.known && compatBlock.compatible === false);
    var hasArtifact = versions.some(function (v) { return v && v.artifact_ok; });
    var latestVersion = (versions[0] && versions[0].version) || "";
    var localVersion = installedVersionOf(p);
    var hasUpdate = !!(inst && localVersion && latestVersion && cmpVersion(latestVersion, localVersion) > 0);
    var sourceSpec = sourceInstallSpecClient(p);
    var canInstall = hasArtifact || !!sourceSpec;
    var busy = !!(installInfo && installInfo.busy);
    var done = !!(installInfo && installInfo.ok) || (inst && !hasUpdate);
    var metaPills = [];
    if (data && !loadingModal && !modal.error) {
      if (p.stars != null) metaPills.push(h("span", { key: "st", className: "bh-pill", style: { background: "rgba(232,163,61,.15)", color: C.warn } }, "★ " + fmtNum(p.stars) + " Stars"));
      if (p.downloads) metaPills.push(h("span", { key: "dl", className: "bh-pill" }, "下载 " + fmtNum(p.downloads)));
      if (p.category) metaPills.push(h("span", { key: "cat", className: "bh-pill", style: { background: "rgba(77,107,254,.13)", color: C.brand } }, catName(p.category)));
      if (latestVersion) metaPills.push(h("span", { key: "ver", className: "bh-pill", style: { fontFamily: MONO } }, "v" + latestVersion));
      metaPills.push(h("span", { key: "art", className: "bh-pill", style: hasArtifact ? { background: "rgba(43,182,115,.14)", color: C.ok } : null }, hasArtifact ? "本地已镜像" : "待镜像"));
      if (inst) metaPills.push(h("span", { key: "inst", className: "bh-pill", style: { background: "rgba(77,107,254,.13)", color: C.brand } }, "已安装" + (localVersion ? " v" + localVersion : "")));
      if (hasUpdate) metaPills.push(h("span", { key: "upd", className: "bh-pill", style: { background: "rgba(232,163,61,.16)", color: C.warn, fontWeight: 600 } }, "可更新至 v" + latestVersion));
      if (compatBlock && compatBlock.known) {
        metaPills.push(h("span", {
          key: "compat", className: "bh-pill",
          style: compatBlock.compatible ? { background: "rgba(43,182,115,.14)", color: C.ok } : { background: "rgba(229,72,77,.14)", color: C.err }
        }, (compatBlock.compatible ? "兼容 DSH " : "不兼容 DSH ") + compatBlock.dsh));
      }
    }

    var body = [];
    if (loadingModal) {
      body.push(h("div", { key: "ld", style: { padding: "44px 0 30px", textAlign: "center", color: C.sub, fontSize: 13 } }, "正在加载插件详情…"));
    } else if (modal.error) {
      body.push(h("div", { key: "er", style: { padding: "36px 0 24px", textAlign: "center", color: C.err, fontSize: 13 } },
        h("div", null, modal.error),
        h("button", {
          type: "button", className: "bh-btn",
          onClick: function () { openDetail({ key: modal.key }); },
          style: { marginTop: 12, padding: "6px 14px", borderRadius: 9, border: "1px solid " + C.border, background: "transparent", color: C.text, fontSize: 12.5, cursor: "pointer" }
        }, "重试")
      ));
    } else if (data) {
      if (incompatible) {
        body.push(h("div", { key: "compatwarn", className: "bh-msec", style: { padding: "9px 12px", borderRadius: 10, border: "1px solid rgba(229,72,77,.42)", background: "rgba(229,72,77,.10)", color: C.err, fontSize: 12.5, lineHeight: 1.65 } },
          h("div", null, "与当前 DSH 版本 " + compatBlock.dsh + " 不兼容" + (compatBlock.requirement ? "：要求 " + compatBlock.requirement : "")),
          h("div", { style: { color: C.sub, fontSize: 11.5, marginTop: 3 } }, "DSH 会以 incompatible-version 拒绝安装该插件。请等待作者适配当前版本，或安装时留意兼容提示。")
        ));
      }
      body.push(h("div", { key: "desc", className: "bh-msec" },
        h("div", { className: "bh-mdesc" }, p.description || p.description_en || "暂无描述")
      ));
      if (shots.length > 0) {
        body.push(h("div", { key: "shots", className: "bh-msec" },
          h("div", { className: "bh-mh" }, "截图（" + shots.length + "）"),
          h("div", { className: "bh-shots" }, shots.map(function (u, i) {
            return h("button", {
              key: i, type: "button", className: "bh-shot", title: "点击查看大图", "aria-label": "查看截图 " + (i + 1),
              onClick: function () { setShotView(u); }
            },
              h("img", {
                src: u, alt: "插件截图 " + (i + 1), loading: "lazy",
                onError: function (ev) { var b = ev.currentTarget.parentElement; if (b) b.style.display = "none"; }
              })
            );
          }))
        ));
      }
      if (caps.length > 0) {
        body.push(h("div", { key: "caps", className: "bh-msec" },
          h("div", { className: "bh-mh" }, "能力声明"),
          h("div", { style: { display: "flex", flexWrap: "wrap", gap: 6 } }, caps.map(function (c, i) { return h("span", { key: i, className: "bh-cap" }, c); }))
        ));
      }
      var VER_FOLD = 3;
      var localVerIdx = -1;
      if (localVersion) {
        for (var lv = 0; lv < versions.length; lv++) {
          if (versions[lv] && String(versions[lv].version) === localVersion) { localVerIdx = lv; break; }
        }
      }
      var shownVerItems = [];
      for (var vi = 0; vi < versions.length; vi++) {
        if (verExpanded || vi < VER_FOLD || vi === localVerIdx) shownVerItems.push({ v: versions[vi], i: vi });
      }
      var hiddenVerCount = versions.length - shownVerItems.length;
      var renderVerRow = function (item) {
        var v = item.v || {};
        return h("div", { key: v.id || item.i, className: "bh-vrow" },
          h("span", { style: { fontFamily: MONO, fontWeight: 600 } }, "v" + v.version),
          v.is_pre ? h("span", { style: { fontSize: 11, color: C.warn } }, "预发布") : null,
          v.released_at ? h("span", { style: { color: C.dim, fontSize: 12 } }, String(v.released_at).slice(0, 10)) : null,
          v.size > 0 ? h("span", { style: { color: C.dim, fontSize: 11.5 } }, fmtSize(v.size)) : null,
          h("span", { style: { flex: 1 } }),
          (localVersion && String(v.version) === localVersion) ? h(Badge, { bg: "rgba(77,107,254,.13)", color: C.brand }, "本地已装") : null,
          v.artifact_ok ? h(Badge, { bg: "rgba(43,182,115,.14)", color: C.ok }, "已镜像") : h(Badge, null, "待镜像")
        );
      };
      body.push(h("div", { key: "vers", className: "bh-msec" },
        h("div", { className: "bh-mh" }, "版本与本地制品" + (versions.length > 0 ? "（" + versions.length + "）" : "")),
        h("div", null, versions.length > 0 ? shownVerItems.map(renderVerRow) : h("div", { style: { fontSize: 12.5, color: C.dim } }, "暂无版本信息")),
        (hiddenVerCount > 0 || (verExpanded && versions.length > VER_FOLD))
          ? h("button", {
              type: "button", className: "bh-vtoggle",
              onClick: function () { setVerExpanded(!verExpanded); }
            }, verExpanded ? "收起版本列表 ▴" : "展开其余 " + hiddenVerCount + " 个版本 ▾")
          : null
      ));
      if (sources.length > 0) {
        body.push(h("div", { key: "src", className: "bh-msec" },
          h("div", { className: "bh-mh" }, "数据源"),
          h("div", { style: { display: "flex", flexWrap: "wrap", gap: 6 } }, sources.map(function (s, i) { return h("span", { key: i, className: "bh-pill" }, shortSource(s)); }))
        ));
      }
      if (installInfo && installInfo.message) {
        var tone = busy
          ? { bg: "rgba(77,107,254,.10)", bd: "rgba(77,107,254,.35)" }
          : installInfo.ok
            ? { bg: "rgba(43,182,115,.12)", bd: "rgba(43,182,115,.45)" }
            : { bg: "rgba(229,72,77,.12)", bd: "rgba(229,72,77,.42)" };
        var subText = "";
        var detailLines = (!busy && !installInfo.ok && installInfo.details) ? installInfo.details : [];
        if (!busy) {
          if (installInfo.ok) {
            subText = installInfo.mode === "artifact" ? "来源：BlazeHub 本地镜像" : "来源：源站安装（本地镜像待补齐）";
            if (installInfo.upgraded && installInfo.from) subText += " · 原版本 v" + installInfo.from;
            if (installInfo.application === "restart-required") subText += " · 重启 DSH 后生效";
          } else if (installInfo.diagnostic && !detailLines.length) {
            subText = String(installInfo.diagnostic).slice(0, 300);
          }
        } else {
          subText = hasArtifact ? "正在下载 BlazeHub 本地制品并写入当前 profile…" : "本地制品待补齐，正在通过源站安装到当前 profile…";
        }
        body.push(h("div", { key: "res", className: "bh-result", style: { background: tone.bg, borderColor: tone.bd, color: C.text } },
          h("div", null, installInfo.message),
          subText ? h("span", { className: "sub" }, subText) : null,
          detailLines.length
            ? h("div", { className: "bh-detail" },
                h("div", { className: "bh-detail-head" },
                  h("span", null, "错误详情"),
                  h("button", { type: "button", className: "bh-detail-copy", onClick: function (ev) { copyText(ev.currentTarget, [installInfo.message].concat(detailLines).join("\n")); } }, "复制")
                ),
                detailLines.map(function (line, i) { return h("div", { key: i, className: "bh-detail-line" }, line); })
              )
            : null
        ));
      }
    }

    var modeNote = "";
    if (data && !loadingModal && !modal.error) {
      if (incompatible) modeNote = "当前 DSH 版本 " + compatBlock.dsh + " 不满足该插件要求，安装会被拒绝";
      else if (hasUpdate) modeNote = "本地已安装 v" + localVersion + "，将移除旧版本后使用 BlazeHub 本地镜像更新到 v" + latestVersion;
      else if (done && inst) modeNote = "本地已是最新版本" + (localVersion ? " v" + localVersion : "");
      else if (hasArtifact) modeNote = "将使用 BlazeHub 本地镜像安装" + (latestVersion ? "（v" + latestVersion + "）" : "");
      else if (sourceSpec) modeNote = "本地镜像待补齐，将回退到源站安装";
      else modeNote = "暂无可用安装来源";
    }

    return [
      h("div", { key: "modal", className: "bh-modal-mask", onClick: function (e) { if (e.target === e.currentTarget) closeModal(); } },
        h("div", { className: "bh-modal", role: "dialog", "aria-modal": "true", "aria-label": "插件详情" },
          h("div", { className: "bh-mhead" },
            h("div", { className: "bh-micon" },
              h("span", { className: "bh-micon-ph", style: { background: avatarBg(p.key || modal.key) } }, initialOf(p.key ? p : { key: modal.key })),
              iconSrc ? h("img", {
                className: "bh-micon-img", src: iconSrc, alt: "", loading: "lazy",
                onError: function (ev) { ev.currentTarget.style.display = "none"; }
              }) : null
            ),
          h("div", { style: { flex: 1, minWidth: 0 } },
            h("div", { style: { display: "flex", alignItems: "flex-start", gap: 8 } },
              h("div", { className: "bh-mtitle", style: { flex: 1, minWidth: 0 } }, p.title || p.name || modal.key),
              h("button", { type: "button", className: "bh-modal-x", title: "关闭", "aria-label": "关闭", onClick: closeModal }, "×")
            ),
            data && !loadingModal && !modal.error
              ? h("div", { style: { fontSize: 12.5, color: C.sub, marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, (p.owner ? "by " + p.owner : (p.npm || "")))
              : null,
            metaPills.length > 0
              ? h("div", { style: { display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 } }, metaPills)
              : null
          )
        ),
        h("div", { className: "bh-mbody" }, body),
        h("div", { className: "bh-mfoot" },
          data && !loadingModal && !modal.error
            ? h("div", { style: { flex: 1, minWidth: 150, display: "flex", flexDirection: "column", gap: 3 } },
                h("a", { href: detailUrl(p.key || modal.key), target: "_blank", rel: "noreferrer", className: "bh-link", style: { fontSize: 12.5, color: C.sub, alignSelf: "flex-start" } }, "在浏览器中打开详情 ↗"),
                modeNote ? h("span", { style: { fontSize: 11.5, color: C.dim } }, modeNote) : null
              )
            : h("span", { style: { flex: 1 } }),
          data && !loadingModal && !modal.error
            ? h("button", {
                type: "button",
                className: "bh-mbtn" + (done || incompatible ? " done" : ""),
                style: hasUpdate && !busy && !done && !incompatible ? { background: C.warn, color: "#1a1205" } : null,
                disabled: busy || done || !canInstall || incompatible,
                onClick: startInstall
              }, busy ? (hasUpdate ? "正在更新…" : "正在安装…")
                 : done ? (installInfo && installInfo.upgraded ? "已更新到 v" + (installInfo.to || installInfo.version || latestVersion) : "已安装")
                 : incompatible ? "与当前 DSH 版本不兼容"
                 : hasUpdate ? "更新到 v" + latestVersion
                 : "一键安装到本地")
            : null
        )
      )
      ),
      shotView ? h("div", {
        key: "lightbox", className: "bh-lightbox", onClick: function () { setShotView(null); }
      },
        h("img", { src: shotView, alt: "截图预览" }),
        h("button", {
          type: "button", className: "bh-lightbox-x", title: "关闭预览", "aria-label": "关闭预览",
          onClick: function (ev) { ev.stopPropagation(); setShotView(null); }
        }, "×")
      ) : null
    ];
  }

  return h("div", { className: "bh-root", style: modal ? { overflowY: "hidden" } : null },
    h("style", null, CSS),
    h("div", { className: "bh-inner" },
      renderHeader(),
      renderSelfBar(),
      renderUnbound(),
      renderToolbar(),
      renderFilters(),
      tab === "ai" ? renderAIPanel() : renderList(),
      toastMsg ? h("div", { style: { position: "sticky", bottom: 14, marginTop: 16, display: "flex", justifyContent: "center", pointerEvents: "none" } },
        h("div", { style: { pointerEvents: "auto", padding: "8px 16px", borderRadius: 999, background: "rgba(20,20,28,.92)", color: "#fff", fontSize: 12.5, boxShadow: "0 6px 22px rgba(0,0,0,.28)" } }, toastMsg)
      ) : null
    ),
    renderModal()
  );
}

function BlazeHubIcon(props) {
  var size = (props && props.size) || 18;
  return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" },
    h("path", { d: "M4.5 8.5a2.5 2.5 0 0 1 2.5-2.5h10a2.5 2.5 0 0 1 2.5 2.5v8a2.5 2.5 0 0 1-2.5 2.5H7a2.5 2.5 0 0 1-2.5-2.5z" }),
    h("path", { d: "M9 9.5h6v5H9z" }),
    h("path", { d: "M12 4.5l1.1 2.2 2.4.3-1.7 1.7.4 2.4L12 9.9l-2.2 1.2.4-2.4-1.7-1.7 2.4-.3z" })
  );
}

function apply(ctx) {
  try {
    ctx.slots.inject("sidebar.panellist", function () {
      return ctx.slots.register({ name: "sidebar.panellist", id: PANEL_ID, order: 20, label: "BlazeHub 市场" }, BlazeHubIcon);
    });
  } catch (e) {
    if (ctx.logger && ctx.logger.warn) ctx.logger.warn("[blazehub] 侧栏入口注册失败: " + (e && e.message));
  }
  try {
    ctx.slots.inject("main", function () {
      return ctx.slots.register({ name: "main", key: PANEL_ID }, MarketPage);
    });
  } catch (e) {
    if (ctx.logger && ctx.logger.warn) ctx.logger.warn("[blazehub] 市场面板注册失败: " + (e && e.message));
  }
  if (ctx.logger && ctx.logger.info) ctx.logger.info("[blazehub] 客户端面板已注册");
}

exports.name = "blazehub-client";
exports.inject = ["slots"];
exports.apply = apply;
return module.exports;}});
