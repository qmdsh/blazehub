window.__ModuleLoader__.load({id:`blazehub-client`,factory:require=>{var module={exports:{}};var exports=module.exports;Object.defineProperty(exports,Symbol.toStringTag,{value:`Module`});
var React = require("react");
var h = React.createElement;
var useState = React.useState, useEffect = React.useEffect, useRef = React.useRef;

var PANEL_ID = "blazehub";
var PAGE_SIZE = 24;
var CAT_NAMES = {
  agi: "AGI 架构", ui: "UI 增强", usage: "用量计费", theme: "主题外观", model: "模型接入",
  identity: "身份通信", session: "会话消息", memory: "记忆", tools: "工具能力", wsl: "WSL/Windows",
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
function shortSource(name) {
  return String(name).replace(/（[^）]*）/g, "").replace(/\([^)]*\)/g, "").trim() || name;
}
function initialOf(p) {
  var s = String(p.title || p.name || p.key || "?").trim();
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

var C = {
  text: "var(--dsw-alias-label-primary, #e8e9f0)",
  sub: "var(--dsw-alias-label-secondary, rgba(232,233,240,.72))",
  dim: "var(--dsw-alias-label-tertiary, rgba(232,233,240,.5))",
  bg: "var(--dsw-alias-bg-layer-2, rgba(127,127,127,.09))",
  bg3: "var(--dsw-alias-bg-layer-3, rgba(127,127,127,.14))",
  border: "var(--dsw-alias-border-l2, rgba(127,127,127,.24))",
  borderStrong: "var(--dsw-alias-border-l3, rgba(127,127,127,.42))",
  brand: "var(--dsw-alias-brand-primary, #4d6bfe)",
  ok: "var(--dsw-alias-state-success-primary, #2bb673)",
  err: "var(--dsw-alias-state-error-primary, #e5484d)",
  warn: "var(--dsw-alias-state-warn-primary, #e8a33d)"
};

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
  ".bh-tabin{transition:background .15s,color .15s;cursor:pointer}"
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
    style: { fontSize: 11, padding: "1px 7px", borderRadius: 999, background: props.bg || C.bg3, color: props.color || C.sub, whiteSpace: "nowrap", flex: "none" }
  }, props.children);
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
  var seqRef = useRef(0);
  var toastTimer = useRef(null);
  var reboundRef = useRef(false);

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

  useEffect(function () {
    refreshStatus(false);
    loadCats();
    loadSources();
  }, []);

  useEffect(function () {
    var t = setTimeout(function () { setDebouncedQuery(query.trim()); }, 320);
    return function () { clearTimeout(t); };
  }, [query]);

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
        data = await api("/plugins?" + qp.toString());
        if (seq !== seqRef.current) return;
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
    loadList(1, false);
  }, [tab, debouncedQuery, category, source, status.bound]);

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
        h("div", { style: { fontSize: 12.5, color: C.sub, marginTop: 6 } }, "在 DSH 里浏览、收藏插件；收藏跟当前 DeepSeek 账号走，换机器登录同一账号即可看到。")
      ),
      chip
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
        tabBtn("fav", "我的收藏", favCount)
      ),
      h("input", {
        className: "bh-input", type: "search", value: query, placeholder: tab === "fav" ? "搜索我的收藏…" : "搜索插件名称、作者、描述…",
        onChange: function (e) { setQuery(e.target.value); },
        style: { flex: "1 1 220px", maxWidth: 380, padding: "8px 12px", borderRadius: 10, border: "1px solid " + C.border, background: C.bg, color: C.text, fontSize: 13, fontFamily: "inherit" }
      }),
      h("span", { style: { marginLeft: "auto", fontSize: 12.5, color: C.dim, whiteSpace: "nowrap" } },
        loading ? "加载中…" : (total > 0 ? "共 " + fmtNum(total) + " 个" : "")
      )
    );
  }

  function renderFilters() {
    if (tab !== "all") return null;
    var chips = [];
    chips.push(h("button", {
      key: "__all", type: "button", className: "bh-chip",
      onClick: function () { setCategory(""); },
      style: { fontSize: 12, padding: "4px 10px", borderRadius: 999, border: "1px solid " + (!category ? C.brand : C.border), background: !category ? "rgba(77,107,254,.16)" : "transparent", color: !category ? C.text : C.sub }
    }, "全部分类"));
    cats.forEach(function (pair) {
      var code = pair[0], n = pair[1];
      var active = category === code;
      chips.push(h("button", {
        key: code, type: "button", className: "bh-chip",
        onClick: function () { setCategory(active ? "" : code); },
        style: { fontSize: 12, padding: "4px 10px", borderRadius: 999, border: "1px solid " + (active ? C.brand : C.border), background: active ? "rgba(77,107,254,.16)" : "transparent", color: active ? C.text : C.sub }
      }, catName(code) + " " + n));
    });
    var srcChips = [];
    if (sources.length > 0) {
      srcChips.push(h("button", {
        key: "__allsrc", type: "button", className: "bh-chip",
        onClick: function () { setSource(""); },
        style: { fontSize: 12, padding: "4px 10px", borderRadius: 999, border: "1px solid " + (!source ? C.brand : C.border), background: !source ? "rgba(77,107,254,.16)" : "transparent", color: !source ? C.text : C.sub }
      }, "全部来源"));
      sources.forEach(function (s) {
        var active = source === s.name;
        srcChips.push(h("button", {
          key: s.name, type: "button", className: "bh-chip", title: s.name,
          onClick: function () { setSource(active ? "" : s.name); },
          style: { fontSize: 12, padding: "4px 10px", borderRadius: 999, border: "1px solid " + (active ? C.brand : C.border), background: active ? "rgba(77,107,254,.16)" : "transparent", color: active ? C.text : C.sub }
        }, shortSource(s.name) + " " + s.count));
      });
    }
    return h("div", { style: { marginTop: 12, display: "flex", flexDirection: "column", gap: 8 } },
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
    var desc = p.description || p.description_en || p.title_en || "暂无描述";
    var badge = p.featured
      ? h(Badge, { bg: "rgba(232,163,61,.18)", color: C.warn }, "精选")
      : (p.has_artifact ? h(Badge, { bg: "rgba(43,182,115,.16)", color: C.ok }, "已镜像") : null);
    return h("div", { key: p.key, className: "bh-card", style: { border: "1px solid " + C.border, borderRadius: 14, background: C.bg, padding: "14px 15px 13px", display: "flex", flexDirection: "column", minWidth: 0 } },
      h("div", { style: { display: "flex", gap: 11, alignItems: "flex-start" } },
        h("div", { style: { width: 40, height: 40, borderRadius: 11, background: avatarBg(p.key), color: "#fff", fontWeight: 750, fontSize: 17, display: "flex", alignItems: "center", justifyContent: "center", flex: "none" } }, initialOf(p)),
        h("div", { style: { minWidth: 0, flex: 1 } },
          h("div", { style: { display: "flex", alignItems: "center", gap: 6, minWidth: 0 } },
            h("a", { className: "bh-link", href: detailUrl(p.key), target: "_blank", rel: "noreferrer", title: p.title || p.name, style: { fontWeight: 650, fontSize: 14.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 } }, p.title || p.name || p.key),
            badge
          ),
          h("div", { style: { fontSize: 12, color: C.dim, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, p.owner || p.npm || "unknown")
        )
      ),
      h("div", { style: { fontSize: 12.5, color: C.sub, lineHeight: 1.55, marginTop: 10, minHeight: 38, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" } }, desc),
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
        h("a", { href: detailUrl(p.key), target: "_blank", rel: "noreferrer", className: "bh-link", style: { fontSize: 12.5, color: C.sub, padding: "5px 9px", border: "1px solid " + C.border, borderRadius: 9, whiteSpace: "nowrap" } }, "详情 ↗")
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
        tab === "fav" ? "还没有收藏，去「全部插件」点 ☆ 收藏吧。" : "没有找到匹配的插件"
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

  return h("div", { className: "bh-root" },
    h("style", null, CSS),
    h("div", { className: "bh-inner" },
      renderHeader(),
      renderUnbound(),
      renderToolbar(),
      renderFilters(),
      renderList(),
      toastMsg ? h("div", { style: { position: "sticky", bottom: 14, marginTop: 16, display: "flex", justifyContent: "center", pointerEvents: "none" } },
        h("div", { style: { pointerEvents: "auto", padding: "8px 16px", borderRadius: 999, background: "rgba(20,20,28,.92)", color: "#fff", fontSize: 12.5, boxShadow: "0 6px 22px rgba(0,0,0,.28)" } }, toastMsg)
      ) : null
    )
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
