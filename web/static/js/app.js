/* 首页：列表 / 搜索 / 分类 / 数据源标签联动 / 分页 */
let state = { q: '', category: '', source: '', sort: 'stars', page: 1, size: 24, total: 0, facets: null };
let facetSeq = 0, listSeq = 0;

document.addEventListener('DOMContentLoaded', async () => {
  // 支持从详情页标签跳转 ?source=xxx
  const initSource = new URLSearchParams(location.search).get('source') || '';
  state.source = initSource;
  bindSearch();
  await Promise.all([loadStats(), loadFacets()]);
  updateTitle();
  await loadPlugins(1);
});

function syncURL() {
  const u = new URL(location.href);
  if (state.source) u.searchParams.set('source', state.source); else u.searchParams.delete('source');
  history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
}

// 拉取并渲染数据源 / 分类标签的实时计数（随搜索词、来源、分类联动）
async function loadFacets() {
  const seq = ++facetSeq;
  const p = new URLSearchParams({ q: state.q, source: state.source, category: state.category });
  try {
    const f = await api('/api/facets?' + p);
    if (seq !== facetSeq) return; // 已有更新的请求，丢弃旧响应
    state.facets = f;
    renderSources(f);
    renderCategories(f);
  } catch (e) { console.warn(e); }
}

function renderSources(f) {
  const box = $('#sourceTabs');
  if (!box) return;
  const filtered = state.q !== '' || state.category !== '';
  const list = (f.sources || []).filter(s => !filtered || s.count > 0 || s.name === state.source);
  let html = `<div class="source-tab${state.source ? '' : ' active'}" data-src="">全部来源 <span class="n">${fmtNum(f.source_all || 0)}</span></div>`;
  list.forEach(s => {
    html += `<div class="source-tab${state.source === s.name ? ' active' : ''}" data-src="${esc(s.name)}" title="${esc(s.name)}">${esc(shortSource(s.name))} <span class="n">${fmtNum(s.count)}</span></div>`;
  });
  box.innerHTML = html;
  $$('.source-tab', box).forEach(t => t.onclick = () => {
    if (state.source === t.dataset.src) return;
    state.source = t.dataset.src;
    // 切换数据源后重置分类，分类标签按新数据源重新聚合
    state.category = '';
    syncURL();
    updateTitle();
    Promise.all([loadFacets(), loadPlugins(1)]);
  });
}

function renderCategories(f) {
  const box = $('#cats');
  if (!box) return;
  const counts = f.categories || {};
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  // 搜索时只展示有命中的分类；无搜索时保持原来只展示前 20 个
  let shown = state.q !== '' ? entries : entries.slice(0, 20);
  // 当前选中的分类即使命中为 0 也保留在标签里，方便取消选择
  if (state.category && !shown.some(([code]) => code === state.category)) {
    shown = [[state.category, counts[state.category] || 0], ...shown];
  }
  let html = `<div class="chip${state.category ? '' : ' active'}" data-cat="">全部 <span style="opacity:.5">${f.category_all || 0}</span></div>`;
  shown.forEach(([code, n]) => {
    html += `<div class="chip${state.category === code ? ' active' : ''}" data-cat="${esc(code)}">${esc(catName(code))} <span style="opacity:.5">${n}</span></div>`;
  });
  box.innerHTML = html;
  $$('.chip', box).forEach(c => c.onclick = () => {
    if (state.category === c.dataset.cat) return;
    state.category = c.dataset.cat;
    updateTitle();
    Promise.all([loadFacets(), loadPlugins(1)]);
  });
}

function updateTitle() {
  const el = $('#listTitle');
  if (!el) return;
  let label = '全部插件';
  if (state.source) label = shortSource(state.source);
  else if (state.category) label = catName(state.category);
  el.firstChild.textContent = label;
}

function bindSearch() {
  const hero = $('#heroSearch'), top = $('#topSearch');
  let timer;
  const onInput = v => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const q = v.trim();
      if (q === state.q) return;
      state.q = q;
      if (top && top.value !== v) top.value = v;
      if (hero && hero.value !== v) hero.value = v;
      Promise.all([loadFacets(), loadPlugins(1)]);
    }, 240);
  };
  if (hero) hero.oninput = () => onInput(hero.value);
  if (top) top.oninput = () => onInput(top.value);
  $('#sortSel').onchange = e => { state.sort = e.target.value; loadPlugins(1); };
  $('#loadMore').onclick = () => loadPlugins(state.page + 1);
}

async function loadStats() {
  try {
    const s = await api('/api/stats');
    $('#s-plugins').textContent = fmtNum(s.plugins);
    $('#s-versions').textContent = fmtNum(s.versions);
    $('#s-artifacts').textContent = fmtNum(s.artifacts);
    $('#s-sources').textContent = fmtNum(s.sources);
    $('#s-installs').textContent = fmtNum(s.installs);
  } catch (e) { console.warn(e); }
}

async function loadPlugins(page) {
  const grid = $('#grid'), loading = $('#loading'), more = $('#loadMore');
  const seq = ++listSeq;
  if (page === 1) { grid.innerHTML = ''; state.page = 1; }
  loading.style.display = 'block';
  const p = new URLSearchParams({ q: state.q, category: state.category, source: state.source, sort: state.sort, page, size: state.size });
  try {
    const d = await api('/api/plugins?' + p);
    if (seq !== listSeq) return; // 丢弃过期响应（已切换筛选条件）
    state.total = d.total;
    state.page = page;
    $('#listCount').textContent = `共 ${fmtNum(d.total)} 个`;
    if (d.items.length === 0 && page === 1) {
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><div class="big">⌕</div><div>没有找到匹配的插件</div></div>`;
    } else {
      grid.innerHTML += d.items.map(cardHTML).join('');
    }
    more.style.display = (page * state.size < d.total) ? 'block' : 'none';
  } catch (e) {
    if (seq !== listSeq) return;
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><div>加载失败：${esc(e.message)}</div></div>`;
  } finally {
    if (seq === listSeq) loading.style.display = 'none';
  }
}

function cardHTML(p) {
  const badge = p.featured
    ? `<span class="card-badge badge-featured">精选</span>`
    : (p.has_artifact ? `<span class="card-badge badge-local">本地制品</span>` : '');
  const desc = p.description || p.description_en || p.title_en || '暂无描述';
  const cat = p.category ? `<span class="cat">${esc(catName(p.category))}</span>` : '';
  return `<div class="card" onclick="location.href='/detail.html?key='+encodeURIComponent('${esc(p.key)}')">
    ${badge}
    <div class="card-top">
      ${iconHTML(p)}
      <div style="min-width:0">
        <div class="card-title" title="${esc(p.title)}">${esc(p.title || p.name)}</div>
        <div class="card-owner">${esc(p.owner || p.npm || 'unknown')}</div>
      </div>
    </div>
    <div class="card-desc">${esc(desc)}</div>
    <div class="card-foot">
      <span class="star"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l3 6 6 1-4.5 4.5 1 6.5-5.5-3-5.5 3 1-6.5L3 9l6-1z"/></svg>${fmtNum(p.stars)}</span>
      ${cat}
      <span class="grow"></span>
      <span class="card-cta">详情 →</span>
    </div>
  </div>`;
}
