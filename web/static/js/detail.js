/* 详情页 */
let detail = null;
let installProfile = 'web';

const IC = {
  bolt: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h6l-1 8 9-12h-6z"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9z"/></svg>',
  tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 13l-7 7-9-9V4h7z"/><circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none"/></svg>',
  pkg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M4 12.5l5 5L20 6.5"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 3v12M7 11l5 5 5-5M4 20h16"/></svg>',
  ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 01-1 1H6a1 1 0 01-1-1V8a1 1 0 011-1h5"/></svg>',
  db: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>',
};

document.addEventListener('DOMContentLoaded', async () => {
  const params = new URLSearchParams(location.search);
  const key = params.get('key');
  const justSubmitted = params.get('submitted') === '1';
  const wasExisting = params.get('existing') === '1';
  if (!key) {
    $('#detailHero').innerHTML = '<div class="detail-hero"><div class="empty">缺少插件参数</div></div>';
    return;
  }
  if (justSubmitted || wasExisting) {
    // 清掉一次性参数，刷新页面不再提示
    history.replaceState(null, '', location.pathname + '?key=' + encodeURIComponent(key));
    setTimeout(() => toast(wasExisting ? '该插件已收录，无需重复提交' : '提交成功，已收录，正在后台镜像制品'), 250);
  }
  try {
    detail = await api('/api/plugins/' + encodeURIComponent(key));
    render();
    if (justSubmitted && !(detail.versions || []).some(v => v.artifact_ok)) pollArtifact(key);
  } catch (e) {
    $('#detailHero').innerHTML = `<div class="detail-hero"><div class="empty">插件不存在：${esc(e.message)}</div></div>`;
  }
});

// 新提交的插件在后台镜像制品，轮询等待完成后自动刷新出「一键安装」
function pollArtifact(key) {
  let tries = 0;
  const timer = setInterval(async () => {
    tries++;
    try {
      const d = await api('/api/plugins/' + encodeURIComponent(key));
      if ((d.versions || []).some(v => v.artifact_ok)) {
        clearInterval(timer);
        detail = d;
        render();
        toast('制品镜像完成，可以一键安装了');
        return;
      }
    } catch (e) {}
    if (tries >= 18) clearInterval(timer);
  }, 5000);
}

function fmtDate(s) {
  return s ? String(s).slice(0, 10) : '';
}

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
  return n + ' B';
}

function render() {
  const p = detail.plugin, versions = detail.versions || [], sourceTags = detail.source_tags || [];
  $('#crumbKey').textContent = p.key;
  document.title = `${p.title || p.name} · BlazeHub`;

  const hasArtifact = versions.some(v => v.artifact_ok);
  const meta = [];
  if (p.owner) meta.push(`<span class="meta-chip">${IC.user}${esc(p.owner)}</span>`);
  if (p.stars != null) meta.push(`<span class="meta-chip meta-star">${IC.star}${fmtNum(p.stars)} stars</span>`);
  if (p.npm) meta.push(`<span class="meta-chip">${IC.pkg}${esc(p.npm)}</span>`);
  if (hasArtifact) meta.push(`<span class="meta-chip meta-ok">${IC.check}本地制品已镜像</span>`);

  const stats = [
    ['Stars', fmtNum(p.stars || 0)],
    ['下载', p.downloads ? fmtNum(p.downloads) : '—'],
    ['版本', versions.length],
    ['数据源', sourceTags.length],
  ].map(([label, val]) => `<div class="dstat"><b>${esc(String(val))}</b><span>${label}</span></div>`).join('');

  $('#detailHero').innerHTML = `
    <section class="detail-hero">
      <div class="detail-head">
        ${iconHTML(p, 'detail-icon')}
        <div class="detail-info">
          <div class="detail-kicker">${IC.bolt}DSH 插件${p.category ? ' · ' + esc(catName(p.category)) : ''}</div>
          <h1>${esc(p.title || p.name)}</h1>
          <div class="detail-meta">${meta.join('')}</div>
          <div class="detail-desc">${esc(p.description || p.description_en || '暂无描述')}</div>
          <div class="detail-actions">
            <button class="btn btn-primary" type="button" onclick="document.getElementById('installPanel').scrollIntoView({behavior:'smooth',block:'center'})">${IC.download}一键安装</button>
            ${p.repo_url ? `<a class="btn btn-ghost" href="${esc(p.repo_url)}" target="_blank" rel="noopener">源仓库 ${IC.ext}</a>` : ''}
          </div>
        </div>
      </div>
      <div class="detail-stats">${stats}</div>
    </section>`;

  // 关于
  const descZh = p.description || '';
  const descEn = p.description_en || '';
  if (descZh || descEn) {
    $('#aboutPanel').style.display = '';
    $('#about').innerHTML = `
      ${descZh ? `<p class="about-text">${esc(descZh)}</p>` : ''}
      ${descEn && descEn !== descZh ? `<div class="about-en"><span class="about-label">ENGLISH</span><p>${esc(descEn)}</p></div>` : ''}`;
  }

  // 截图
  let shots = [];
  try { shots = JSON.parse(p.screenshots || '[]'); } catch (e) {}
  if (shots.length) {
    $('#screensPanel').style.display = '';
    $('#screens').innerHTML = shots.slice(0, 8).map((u, i) => `<img src="${mediaURL(u)}" alt="插件截图 ${i + 1}" onclick="openImagePreview(this.src, this.alt)" loading="lazy">`).join('');
  }

  // 版本
  $('#verCount').textContent = versions.length ? `共 ${versions.length} 个版本` : '';
  $('#versions').innerHTML = versions.length ? versions.map(v => `
    <div class="ver-row">
      <div class="ver-main">
        <span class="ver-tag">v${esc(v.version)}</span>
        ${v.is_pre ? '<span class="tag tag-pre">预发布</span>' : ''}
        ${v.released_at ? `<span class="ver-date">${esc(fmtDate(v.released_at))}</span>` : ''}
        ${v.size > 0 ? `<span class="ver-size">${esc(fmtBytes(v.size))}</span>` : ''}
      </div>
      <div class="ver-side">
        ${v.artifact_ok
          ? `<span class="badge badge-ok">${IC.check} 已镜像</span><a class="ver-dl" href="/api/artifacts/${v.id}/download">下载 ${IC.download}</a>`
          : `<span class="badge badge-off">待镜像</span>`}
      </div>
    </div>`).join('') + (hasArtifact ? '' : '<div class="panel-note">该插件尚未完成本地镜像，后台会自动补齐；镜像完成后即可一键安装。</div>')
    : '<div class="hint">暂无版本信息</div>';

  // 信息
  const info = [];
  if (p.homepage) info.push(['主页', p.homepage, 'link']);
  if (p.page_url) info.push(['源站详情', p.page_url, 'link']);
  if (p.npm) info.push(['npm 包', p.npm, 'text']);
  info.push(['插件 Key', p.key, 'key']);
  info.push(['最近同步', p.synced_at ? new Date(p.synced_at).toLocaleString('zh-CN') : '—', 'text']);
  $('#info').innerHTML = info.map(([k, v, kind]) => `
    <div class="kv"><span class="k">${esc(k)}</span><span class="v${kind === 'key' ? ' v-key' : ''}">${
      kind === 'link'
        ? `<a class="info-link" href="${esc(v)}" target="_blank" rel="noopener" title="${esc(v)}">${esc(v)}</a>`
        : `<span title="${esc(v)}">${esc(v)}</span>`
    }</span></div>`).join('');

  // 能力
  let caps = [];
  try { caps = JSON.parse(p.capabilities || '[]'); } catch (e) {}
  if (caps.length) {
    $('#capsPanel').style.display = '';
    $('#caps').innerHTML = caps.map(c => `<span class="cap-dot">${esc(c)}</span>`).join('');
  }

  // 来源
  $('#sources').innerHTML = sourceTags.length
    ? `<div class="source-list">${sourceTags.map(s => `<a class="source-pill" href="/?source=${encodeURIComponent(s)}">${IC.db}${esc(shortSource(s))}</a>`).join('')}</div><div class="hint">该插件由 ${sourceTags.length} 个数据源收录，点击标签查看该来源的插件</div>`
    : '<div class="hint">来源信息不可用</div>';

  $('#detailGrid').style.display = '';
  renderInstall();
}

function renderInstall() {
  if (!detail) return;
  const p = detail.plugin, versions = detail.versions || [];
  const hasArtifact = versions.some(v => v.artifact_ok);
  const panel = $('#installPanel');
  if (panel) panel.style.display = '';
  const hintHTML = p.install_hint ? `
    <div class="install-alt">
      <div class="install-alt-head">或用源站命令直接安装</div>
      <div class="code-wrap">
        <button class="copy" type="button" data-copy="installHintCode">复制</button>
        <div class="code-block alt-code"><code id="installHintCode">${esc(p.install_hint)}</code></div>
      </div>
    </div>` : '';

  if (!hasArtifact) {
    $('#installBody').innerHTML = `
      <div class="install-wait">
        <span class="badge badge-off">待镜像</span>
        <p>当前版本尚未完成本地镜像，<b>一键安装暂不可用</b>。后台会自动补齐制品，稍后刷新即可。</p>
      </div>${hintHTML}`;
  } else {
    $('#installBody').innerHTML = `
      <p class="install-lead">一键安装脚本由本站生成，插件包从本站下载，全程不访问源站。</p>
      <div class="code-wrap">
        <button class="copy" type="button" data-copy="installCode">复制</button>
        <div class="code-block nowrap"><code id="installCode"></code></div>
      </div>
      <div class="profile-row">
        <span class="profile-label">Profile</span>
        <div class="seg" role="group" aria-label="DSH Profile">
          ${['web', 'desktop', 'headless'].map(pr => `<button type="button" class="seg-btn${pr === installProfile ? ' active' : ''}" data-profile="${pr}">${pr}</button>`).join('')}
        </div>
      </div>${hintHTML}`;
    updateInstallCode();
  }
  bindInstallEvents();
}

function updateInstallCode() {
  if (!detail) return;
  const el = $('#installCode');
  if (el) el.textContent = `curl -fsSL "${location.origin}/api/install/${encodeURIComponent(detail.plugin.key)}?profile=${installProfile}" | sh`;
}

function bindInstallEvents() {
  $$('#installBody .seg-btn').forEach(btn => {
    btn.onclick = () => {
      installProfile = btn.dataset.profile || 'web';
      $$('#installBody .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
      updateInstallCode();
    };
  });
  $$('#installBody .copy').forEach(btn => {
    btn.onclick = () => {
      const code = document.getElementById(btn.dataset.copy);
      if (code) copyText(code.textContent);
    };
  });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) {}
    document.body.removeChild(ta);
    toast(ok ? '已复制' : '复制失败，请手动选择');
  }
}

// 兼容旧引用
function copyInstall() {
  const el = $('#installCode');
  if (el) copyText(el.textContent);
}
