import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { constants } from 'node:fs';
import { copyFile, link, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createStateStore, sampleRates } from './state.mjs';

const pluginPath = typeof __self === 'undefined' ? path.resolve(__dirname, '../..') : __self.meta.path;
const workerPath = path.join(pluginPath, 'dist', 'main', 'decode-worker.mjs');
let exporting = false;
const configRoot = typeof qwqnt === 'undefined' ? app.getPath('userData') : qwqnt.framework.paths.configs;
const store = createStateStore(path.join(configRoot, 'qwqnt-voice-to-audio'));

function register(action, handler) {
  ipcMain.handle(`qwqnt.voice-to-audio.${action}`, async (event, ...values) => {
    try {
      return await handler(event, ...values);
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

async function decodeVoice(cachePath, sampleRate, expectedBytes, sender) {
  if (sender.isDestroyed()) return null;
  const worker = new Worker(workerPath, { workerData: { cachePath, sampleRate, expectedBytes } });
  let timeout;
  let cancel;
  try {
    return await new Promise((resolve, reject) => {
      cancel = () => resolve(null);
      sender.once('destroyed', cancel);
      timeout = setTimeout(() => reject(new Error('语音解码超时，请重试。')), 15000);
      worker.once('message', ({ bytes, error }) => error ? reject(new Error(error)) : resolve(Buffer.from(bytes)));
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('语音解码进程提前退出。')));
    });
  } finally {
    clearTimeout(timeout);
    sender.removeListener('destroyed', cancel);
    await worker.terminate();
  }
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

register('save', async (event, cachePath, expectedBytes) => {
  const sender = event.sender;
  if (exporting) return { error: '正在导出另一条语音。' };
  exporting = true;

  try {
    const { config } = await store.read();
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

    const existing = await stat(destination).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (existing) return { error: '目标文件已存在，请选择另一个文件名。' };
    const wav = await decodeVoice(cachePath, config.sampleRate, expectedBytes, sender);
    if (!wav || sender.isDestroyed()) return { cancelled: true };

    const tempDir = await mkdtemp(path.join(path.dirname(destination), '.qwqnt-voice-'));
    const tempFile = path.join(tempDir, 'voice.wav');
    try {
      await writeFile(tempFile, wav, { flag: 'wx' });
      if (sender.isDestroyed()) return { cancelled: true };
      try {
        await link(tempFile, destination);
      } catch (error) {
        if (!['ENOTSUP', 'ENOSYS', 'EXDEV', 'EINVAL', 'EPERM'].includes(error.code)) throw error;
        if (sender.isDestroyed()) return { cancelled: true };
        // Filesystems without hard links still need exclusive, no-overwrite publication.
        await copyFile(tempFile, destination, constants.COPYFILE_EXCL);
      }
    } catch (error) {
      if (error.code === 'EEXIST') return { error: '目标文件已存在，请选择另一个文件名。' };
      if (error.code === 'ENOSPC') return { error: '磁盘空间不足，未保存语音。' };
      throw error;
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch((error) => {
        console.warn('[语音转音频] 未能清理导出临时目录:', error.code);
      });
    }
    try {
      await store.addExport(destination);
    } catch (error) {
      console.error('[语音转音频] 无法记录导出历史', error.code || error.name);
      return { saved: true, filePath: destination, warning: `音频已保存，但无法写入导出记录：${destination}` };
    }
    return { saved: true, filePath: destination };
  } finally {
    exporting = false;
  }
});
