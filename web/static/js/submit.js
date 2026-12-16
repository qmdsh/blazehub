/* 提交插件：填写 GitHub 仓库地址即可收录到本站 */
(function () {
  let busy = false;

  function ensureModal() {
    let mask = $('#submitMask');
    if (mask) return mask;
    mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.id = 'submitMask';
    mask.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-label="提交插件">
        <div class="modal-head">
          <div>
            <h3>提交插件</h3>
            <p>填写 GitHub 仓库地址，同步到本站并自动镜像制品。</p>
          </div>
          <button type="button" class="modal-close" id="submitClose" aria-label="关闭">×</button>
        </div>
        <form id="submitForm" autocomplete="off">
          <label class="modal-label" for="submitUrl">GitHub 仓库地址</label>
          <div class="modal-input-wrap">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 00-1.3-3.2 4.2 4.2 0 00-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 00-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 00-.1 3.2A4.6 4.6 0 004 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/></svg>
            <input id="submitUrl" name="url" type="text" placeholder="https://github.com/owner/repo" spellcheck="false" autocomplete="off">
          </div>
          <div class="modal-err" id="submitErr"></div>
          <div class="modal-actions">
            <button type="button" class="btn btn-ghost" id="submitCancel">取消</button>
            <button type="submit" class="btn btn-primary" id="submitGo">提交</button>
          </div>
        </form>
        <div class="modal-tip">支持粘贴完整链接，也可以直接填 <code>owner/repo</code>。同一仓库重复提交不会产生重复数据。</div>
      </div>`;
    document.body.appendChild(mask);

    mask.addEventListener('click', e => { if (e.target === mask) closeModal(); });
    $('#submitClose').onclick = closeModal;
    $('#submitCancel').onclick = closeModal;
    $('#submitForm').onsubmit = onSubmit;
    $('#submitUrl').oninput = () => { $('#submitErr').textContent = ''; };
    return mask;
  }

  function openModal() {
    const mask = ensureModal();
    requestAnimationFrame(() => mask.classList.add('show'));
    setTimeout(() => $('#submitUrl').focus(), 80);
  }

  function closeModal() {
    const mask = $('#submitMask');
    if (!mask || busy) return;
    mask.classList.remove('show');
  }

  async function onSubmit(e) {
    e.preventDefault();
    if (busy) return;
    const input = $('#submitUrl');
    const errEl = $('#submitErr');
    const go = $('#submitGo');
    const raw = input.value.trim();
    errEl.textContent = '';
    if (!raw) {
      errEl.textContent = '请填写 GitHub 仓库地址';
      input.focus();
      return;
    }
    busy = true;
    go.disabled = true;
    go.textContent = '提交中…';
    try {
      const r = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: raw })
      });
      let data = {};
      try { data = await r.json(); } catch (err) {}
      if (!r.ok) throw new Error(data.error || ('提交失败（HTTP ' + r.status + '）'));
      if (!data.key) throw new Error('提交成功但未返回插件标识');

      const q = new URLSearchParams({ key: data.key });
      if (data.existing) q.set('existing', '1');
      else q.set('submitted', '1');
      busy = false;
      go.disabled = false;
      go.textContent = '提交';
      location.href = '/detail.html?' + q.toString();
    } catch (err) {
      errEl.textContent = err.message || '提交失败，请稍后重试';
      busy = false;
      go.disabled = false;
      go.textContent = '提交';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const btn = $('#submitBtn');
    if (btn) btn.onclick = openModal;
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('#submitMask')) closeModal();
  });

  window.openSubmit = openModal;
})();
