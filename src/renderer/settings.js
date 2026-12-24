const manifest = { name: 'qwqnt-voice-to-audio', qwqnt: { name: '语音转音频' } };

function buildPanel(view) {
  const host = document.createElement('div');
  view.replaceChildren(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host { display:block; color:var(--text_primary, #262626); font:14px/1.5 system-ui,sans-serif; }
      :host { color-scheme:light dark; }
      section { box-sizing:border-box; padding:16px; color:var(--text_primary, CanvasText); }
      h2, h3 { margin:0 0 8px; } p { margin:6px 0; overflow-wrap:anywhere; }
      .card { background:var(--fill_standard_secondary, #8882); border-radius:8px; padding:12px; margin-top:12px; }
      .actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:8px; }
      button, select { font:inherit; color:inherit; background:var(--bg_bottom_standard, Canvas); border:1px solid #8887;
        border-radius:6px; padding:4px 9px; }
      button { cursor:pointer; } button:disabled { cursor:default; opacity:.55; }
      ul { list-style:none; padding:0; margin:8px 0 0; }
      li { display:flex; align-items:center; gap:8px; justify-content:space-between; border-top:1px solid #8884; padding:8px 0; }
      li span { min-width:0; overflow-wrap:anywhere; } li button { flex:none; }
      small { display:block; opacity:.75; } [role=status] { min-height:1.5em; } .error { color:var(--text_error, #d43947); }
    </style>
    <section aria-label="语音导出管理">
      <h2>语音导出管理</h2>
      <p>语音转音频 v${__PLUGIN_VERSION__} · 右键语音可导出 WAV</p>
      <div class="card">
        <h3>保存目录</h3>
        <p id="directory"></p>
        <div class="actions"><button id="choose">选择目录</button><button id="reset">恢复每次询问</button></div>
      </div>
      <div class="card">
        <label for="rate">SILK 解码采样率</label>
        <select id="rate"><option value="16000">16 kHz</option><option value="24000">24 kHz（默认）</option><option value="48000">48 kHz</option></select>
        <small>仅影响新导出的 SILK 语音；已有 WAV 缓存保持原编码。</small>
      </div>
      <div class="card">
        <h3>最近导出</h3>
        <p>最多保留 50 条。清空记录不会删除音频文件。</p>
        <div class="actions"><button id="refresh">刷新记录</button><button id="clear">清空记录</button></div>
        <ul id="history"></ul>
      </div>
      <p role="status"></p>
    </section>`;

  const api = window.qwqntVoiceToAudio;
  const get = (id) => root.getElementById(id);
  const status = root.querySelector('[role=status]');
  const historyList = get('history');
  let state;
  let busy = false;

  function updateControls() {
    for (const control of root.querySelectorAll('button, select')) control.disabled = busy || !state;
    get('refresh').disabled = busy;
    get('reset').disabled ||= !state?.config.directory;
    get('clear').disabled ||= !state?.history.length;
  }

  async function run(operation, success = '') {
    if (busy) return;
    busy = true;
    status.textContent = '';
    status.classList.remove('error');
    updateControls();
    try {
      const result = await operation();
      if (result.error) throw new Error(result.error);
      if (result.config) {
        state = result;
        renderState();
      }
      if (!result.cancelled) status.textContent = result.warning || success;
    } catch (error) {
      status.textContent = error.message;
      status.classList.add('error');
    } finally {
      busy = false;
      updateControls();
    }
  }

  function renderState() {
    get('directory').textContent = state.config.directory || '每次询问保存位置';
    get('rate').value = String(state.config.sampleRate);
    historyList.replaceChildren();
    if (!state.history.length) {
      const empty = document.createElement('li');
      empty.textContent = '暂时没有导出记录。';
      historyList.append(empty);
    }
    for (const entry of state.history) {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = entry.filePath;
      const time = document.createElement('small');
      time.textContent = new Date(entry.savedAt).toLocaleString();
      label.append(time);
      const reveal = document.createElement('button');
      reveal.textContent = '定位文件';
      reveal.addEventListener('click', () => run(() => api.reveal(entry.id)));
      item.append(label, reveal);
      historyList.append(item);
    }
  }

  get('choose').onclick = () => run(() => api.chooseDirectory(), '保存目录已更新。');
  get('reset').onclick = () => run(() => api.resetDirectory(), '已恢复每次询问。');
  get('rate').onchange = (event) => run(() => api.setSampleRate(Number(event.target.value)), '采样率已保存。');
  get('refresh').onclick = () => run(() => api.read());
  get('clear').onclick = () => {
    if (window.confirm('清空最近导出记录？已导出的文件会保留。')) {
      void run(() => api.clearHistory(), '已清空导出记录。');
    }
  };
  void run(() => api.read());
}

export function registerSettingsPage() {
  window.RendererEvents?.onSettingsWindowCreated?.(async () => {
    try {
      const view = await window.PluginSettings?.renderer?.registerPluginSettings?.(manifest);
      if (view) buildPanel(view);
    } catch (error) {
      console.error('[语音转音频] 设置页无法加载', error);
    }
  });
}

let management;
export function openManagement() {
  if (management?.open) return;
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', '语音导出管理');
  dialog.style.cssText = 'box-sizing:border-box;width:min(560px,90vw);max-height:85vh;padding:8px;border:1px solid #8886;border-radius:12px;background:var(--bg_bottom_standard,Canvas);color:var(--text_primary,CanvasText);color-scheme:light dark';
  const close = document.createElement('button');
  close.textContent = '关闭';
  close.style.cssText = 'float:right;margin:8px;padding:4px 8px;font:inherit';
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  const view = document.createElement('div');
  dialog.append(close, view);
  document.body.append(dialog);
  management = dialog;
  buildPanel(view);
  dialog.showModal();
}
