import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { convertToWav, readVoiceCache } from './audio.mjs';
import { createStateStore, sampleRates } from './state.mjs';

const pluginPath = typeof __self === 'undefined' ? path.resolve(__dirname, '../..') : __self.meta.path;
const entryPath = path.join(pluginPath, 'dist', 'main', 'index.js');
const loadDecoder = createRequire(entryPath);
const activeExports = new Set();
const configRoot = typeof qwqnt === 'undefined' ? app.getPath('userData') : qwqnt.framework.paths.configs;
const store = createStateStore(path.join(configRoot, 'qwqnt-voice-to-audio'));

function register(action, handler) {
  ipcMain.handle(`qwqnt.voice-to-audio.${action}`, async (event, value) => {
    try {
      return await handler(event, value);
    } catch (error) {
      console.error('[语音转音频]', action, error.code || error.name);
      return { error: error.code ? '无法读取或写入文件，请检查目录是否存在及其权限。' : error.message };
    }
  });
}

function showDialog(sender, show, options) {
  const parent = BrowserWindow.fromWebContents(sender);
  return parent ? show(parent, options) : show(options);
}

register('read', () => store.read());
register('choose-directory', async (event) => {
  const { config } = await store.read();
  const result = await showDialog(event.sender, dialog.showOpenDialog, {
    title: '选择语音保存目录',
    defaultPath: config.directory || app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory'],
  });
  const selected = result.filePaths[0];
  if (result.canceled || !selected) return { cancelled: true };
  return store.update((state) => { state.config.directory = selected; });
});
register('reset-directory', () => store.update((state) => { state.config.directory = ''; }));
register('sample-rate', (_event, rate) => {
  if (!sampleRates.includes(rate)) return { error: '不支持此采样率。' };
  return store.update((state) => { state.config.sampleRate = rate; });
});
register('clear-history', () => store.update((state) => { state.history = []; }));
register('reveal', async (_event, id) => {
  const { history } = await store.read();
  const entry = history.find((item) => item?.id === id);
  if (!entry?.filePath || !(await stat(entry.filePath).catch(() => null))?.isFile()) {
    return { error: '文件已被移动或删除。' };
  }
  shell.showItemInFolder(entry.filePath);
  return { ok: true };
});

register('save', async (event, cachePath) => {
  const sender = event.sender;
  if (activeExports.has(sender.id)) return { error: '正在导出另一条语音。' };
  activeExports.add(sender.id);

  try {
    const { config } = await store.read();
    const source = await readVoiceCache(cachePath);
    const wav = await convertToWav(source, loadDecoder('./silk.cjs'), config.sampleRate);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const fileName = `QQ语音-${stamp}.wav`;
    let destination;
    if (config.directory) {
      const folder = await stat(config.directory).catch(() => null);
      if (!folder?.isDirectory()) return { error: '固定保存目录已失效，请在语音导出管理中重新选择。' };
      destination = path.join(config.directory, `QQ语音-${stamp}-${randomUUID()}.wav`);
    } else {
      const options = {
        title: '另存为音频',
        defaultPath: fileName,
        filters: [{ name: 'WAV 音频', extensions: ['wav'] }],
      };
      const result = await showDialog(sender, dialog.showSaveDialog, options);
      if (result.canceled || !result.filePath) return { cancelled: true };
      destination = result.filePath;
    }

    if (path.extname(destination).toLowerCase() !== '.wav') {
      return { error: '请选择以 .wav 结尾的文件名。' };
    }

    const tempDir = await mkdtemp(path.join(path.dirname(destination), '.qwqnt-voice-'));
    const tempFile = path.join(tempDir, 'voice.wav');
    try {
      await writeFile(tempFile, wav, { flag: 'wx' });
      await rename(tempFile, destination);
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch((error) => {
        console.warn('[语音转音频] 未能清理导出临时目录:', error.code);
      });
    }
    try {
      await store.addExport(destination);
    } catch (error) {
      console.error('[语音转音频] 无法记录导出历史', error.code || error.name);
      return { saved: true, warning: '音频已保存，但无法写入导出记录。' };
    }
    return { saved: true };
  } finally {
    activeExports.delete(sender.id);
  }
});
