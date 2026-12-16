/* 安装市场插件：在 DSH 里一键安装 BlazeHub 客户端插件（复制地址 / 下载安装包） */
(function () {
  const CLIENT_PATH = '/plugin/blazehub-client-latest.tgz';
  let probeCache = null;

  function clientURL() {
    return location.origin + CLIENT_PATH;
  }

  // 探测站点是否已经打好插件包，并读取版本号
  function probe() {
    if (!probeCache) {
      probeCache = (async () => {
        let version = '';
        try {
          const r = await fetch('/plugin/version.json', { cache: 'no-store' });
          if (r.ok) version = (await r.json()).version || '';
        } catch (e) {}
        let ok = false;
        try {
          const r = await fetch(CLIENT_PATH, { method: 'HEAD', cache: 'no-store' });
          ok = r.ok;
        } catch (e) {}
        return { ok, version };
      })();
    }
    return probeCache;
  }

  // http 非安全上下文下 navigator.clipboard 不可用，退回 execCommand
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function ensureModal() {
    let mask = $('#clientMask');
    if (mask) return mask;
    mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.id = 'clientMask';
    mask.innerHTML = `
      <div class="modal client-modal" role="dialog" aria-modal="true" aria-label="安装市场插件">
        <div class="modal-head">
          <div>
            <h3>安装市场插件</h3>
            <p>把 BlazeHub 装进 DSH：侧栏多一个「BlazeHub 市场」，自动绑定当前登录的 DeepSeek 账号，收藏换台机器也在。</p>
          </div>
          <button type="button" class="modal-close" id="clientClose" aria-label="关闭">×</button>
        </div>
        <div class="modal-label">插件包地址<span class="client-ver" id="clientVer"></span></div>
        <div class="code-block"><span class="copy" id="clientCopyInline" role="button" tabindex="0">复制</span><code id="clientUrl"></code></div>
        <div class="modal-err" id="clientErr"></div>
        <ol class="install-steps">
          <li>在 DSH 打开 <b>设置 → 插件 → 添加插件</b></li>
          <li>粘贴上面的地址，点<b>安装</b>，按提示重启 DSH</li>
          <li>侧栏出现 <b>「BlazeHub 市场」</b> 即完成，面板会自动绑定当前 DSH 登录账号</li>
        </ol>
        <div class="modal-actions">
          <a class="btn btn-ghost" id="clientDownload" href="#" download="blazehub-client-latest.tgz">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 3v12M7 11l5 5 5-5M4 20h16"/></svg>
            <span>下载安装包</span>
          </a>
          <button type="button" class="btn btn-primary" id="clientCopyBtn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 012-2h9"/></svg>
            <span>一键复制地址</span>
          </button>
        </div>
        <div class="modal-tip">命令行安装也可以：<code>dsh plugin --profile desktop add &lt;插件包地址&gt;</code>。<br>插件只读取 DSH 当前登录账号的凭据完成绑定，不保存密码。</div>
      </div>`;
    document.body.appendChild(mask);

    mask.addEventListener('click', e => { if (e.target === mask) closeModal(); });
    $('#clientClose').onclick = closeModal;

    const doCopy = async () => {
      const ok = await copyText(clientURL());
      if (ok) toast('插件包地址已复制，去 DSH 添加插件里粘贴安装');
      else toast('复制失败，请手动选中地址复制');
    };
    $('#clientCopyBtn').onclick = doCopy;
    $('#clientCopyInline').onclick = doCopy;
    $('#clientCopyInline').onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doCopy(); }
    };
    return mask;
  }

  async function openModal() {
    const mask = ensureModal();
    const url = clientURL();
    $('#clientUrl').textContent = url;
    const dl = $('#clientDownload');
    dl.href = CLIENT_PATH;
    $('#clientVer').textContent = '';
    $('#clientErr').textContent = '';
    requestAnimationFrame(() => mask.classList.add('show'));

    const info = await probe();
    if (info.version) $('#clientVer').textContent = 'v' + info.version;
    if (!info.ok) {
      $('#clientErr').textContent = '站点还没打包插件包，请先在服务器执行 scripts/pack-plugin.sh';
      dl.onclick = e => { e.preventDefault(); toast('插件包尚未生成'); };
    } else {
      dl.onclick = null;
    }
  }

  function closeModal() {
    const mask = $('#clientMask');
    if (mask) mask.classList.remove('show');
  }

  document.addEventListener('DOMContentLoaded', () => {
    const btn = $('#installClientBtn');
    if (btn) btn.onclick = openModal;
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('#clientMask')) closeModal();
  });

  window.openClientInstall = openModal;
})();
