/* 公共工具 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

function toast(msg) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), 2600);
}

async function api(path, opts = {}) {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error((await r.text()).slice(0, 200));
  return r.json();
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(n);
}

// 图标 URL 走本站代理缓存，不直接接触源站
function mediaURL(u) {
  if (!u) return '';
  return '/api/media?u=' + encodeURIComponent(u);
}

function iconHTML(p, cls = 'card-icon') {
  const label = esc((p.title || p.name || '?').slice(0, 1).toUpperCase());
  const inner = p.icon_local
    ? `<img src="/static/${esc(p.icon_local)}" onerror="this.parentElement.innerHTML='<span class=ph>${label}</span>'">`
    : (p.icon_url
      ? `<img src="${mediaURL(p.icon_url)}" onerror="this.parentElement.innerHTML='<span class=ph>${label}</span>'">`
      : `<span class="ph">${label}</span>`);
  return `<div class="${cls}">${inner}</div>`;
}

function shortSource(name) {
  return String(name).replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim() || name;
}

function catName(code) {
  const names = {
    agi:'AGI 架构', ui:'UI 增强', usage:'用量计费', theme:'主题外观', model:'模型接入',
    identity:'身份通信', session:'会话消息', memory:'记忆', tools:'工具能力', wsl:'WSL/Windows',
    browser:'浏览器/Web', vision:'视觉多模态', voice:'语音音频', dev:'开发', docs:'文档',
    fun:'趣味', git:'Git', market:'插件市场', skill:'技能', security:'安全', channel:'渠道',
    workflow:'工作流', integration:'集成', infrastructure:'基础设施', experimental:'实验性',
    notify:'通知提醒', remote:'远程控制'
  };
  return names[code] || code || '未分类';
}

// 主题
(function initTheme() {
  let saved = localStorage.getItem('blazehub-theme');
  const qt = new URLSearchParams(location.search).get('theme');
  if (qt === 'light' || qt === 'dark') saved = qt;
  if (saved) document.documentElement.setAttribute('data-theme', saved);
})();

document.addEventListener('DOMContentLoaded', () => {
  const btn = $('#themeBtn');
  if (btn) btn.onclick = () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('blazehub-theme', next);
  };
});
