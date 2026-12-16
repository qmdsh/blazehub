/* 详情页 */
let detail = null;

document.addEventListener('DOMContentLoaded', async () => {
  const params = new URLSearchParams(location.search);
  const key = params.get('key');
  const justSubmitted = params.get('submitted') === '1';
  const wasExisting = params.get('existing') === '1';
  if (!key) { $('#detailHead').innerHTML = '<div class="empty">缺少插件参数</div>'; return; }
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
    $('#detailHead').innerHTML = `<div class="empty">插件不存在：${esc(e.message)}</div>`;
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

function render() {
  const p = detail.plugin, versions = detail.versions || [], sourceTags = detail.source_tags || [];
  $('#crumbKey').textContent = p.key;
  document.title = `${p.title || p.name} · BlazeHub`;

  const hasArtifact = versions.some(v => v.artifact_ok);
  $('#detailHead').innerHTML = `
    ${iconHTML(p, 'detail-icon')}
    <div class="detail-info" style="flex:1">
      <h1>${esc(p.title || p.name)}</h1>
      <div class="detail-meta">
        <span>👤 ${esc(p.owner || 'unknown')}</span>
        <span>★ ${fmtNum(p.stars)} stars</span>
        ${p.category ? `<span>🏷 ${esc(catName(p.category))}</span>` : ''}
        ${p.npm ? `<span>📦 ${esc(p.npm)}</span>` : ''}
        ${hasArtifact ? `<span style="color:var(--green)">✓ 本地制品已镜像</span>` : ''}
      </div>
      <div class="detail-desc">${esc(p.description || p.description_en || '暂无描述')}</div>
      <div class="detail-actions">
        ${hasArtifact ? `<button class="btn btn-primary" onclick="document.getElementById('installCmd').scrollIntoView({behavior:'smooth'})">一键安装</button>` : ''}
        ${p.repo_url ? `<a class="btn btn-ghost" href="${esc(p.repo_url)}" target="_blank" rel="noopener">源仓库 ↗</a>` : ''}
      </div>
    </div>`;

  // 截图
  let shots = [];
  try { shots = JSON.parse(p.screenshots || '[]'); } catch (e) {}
  if (shots.length) {
    $('#screensPanel').style.display = 'block';
    $('#screens').innerHTML = shots.slice(0, 8).map(u => `<img src="${mediaURL(u)}" onclick="window.open(this.src,'_blank')" loading="lazy">`).join('');
  }

  // 版本
  $('#versions').innerHTML = versions.length ? versions.map(v => `
    <div class="kv">
      <span class="k">v${esc(v.version)} ${v.is_pre ? '<span class="tag">预发布</span>' : ''}</span>
      <span class="v">
        ${v.artifact_ok
          ? `<span class="badge badge-ok">已镜像</span> <a href="/api/artifacts/${v.id}/download" style="color:var(--accent)">下载</a>`
          : `<span class="badge badge-off">待镜像</span>`}
      </span>
    </div>`).join('') : '<div class="hint">暂无版本信息</div>';

  // 信息
  const info = [];
  if (p.homepage) info.push(['主页', p.homepage]);
  if (p.page_url) info.push(['源站详情（仅记录）', p.page_url]);
  if (p.npm) info.push(['npm 包', p.npm]);
  info.push(['插件 Key', p.key]);
  info.push(['最近同步', p.synced_at ? new Date(p.synced_at).toLocaleString('zh-CN') : '—']);
  $('#info').innerHTML = info.map(([k, v]) => `<div class="kv"><span class="k">${esc(k)}</span><span class="v" title="${esc(v)}">${esc(v)}</span></div>`).join('');

  // 能力
  let caps = [];
  try { caps = JSON.parse(p.capabilities || '[]'); } catch (e) {}
  if (caps.length) {
    $('#capsPanel').style.display = 'block';
    $('#caps').innerHTML = caps.map(c => `<span class="cap-dot">${esc(c)}</span>`).join('');
  }

  // 来源
  $('#sources').innerHTML = sourceTags.length
    ? sourceTags.map(s => `<a class="tag" style="display:inline-block;margin:3px" href="/?source=${encodeURIComponent(s)}">${esc(shortSource(s))}</a>`).join('') + `<div class="hint">该插件由 ${sourceTags.length} 个数据源收录，点击标签查看该来源的插件</div>`
    : '<div class="hint">来源信息不可用</div>';

  renderInstall();
}

function renderInstall() {
  if (!detail) return;
  const key = detail.plugin.key;
  const profile = $('#profileSel')?.value || 'web';
  $('#installCode').textContent = `curl -fsSL "${location.origin}/api/install/${encodeURIComponent(key)}?profile=${profile}" | sh`;
}

async function copyInstall() {
  const text = $('#installCode').textContent;
  try { await navigator.clipboard.writeText(text); toast('安装命令已复制'); }
  catch (e) { toast('复制失败，请手动选择'); }
}
