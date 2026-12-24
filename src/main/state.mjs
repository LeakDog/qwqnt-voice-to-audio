import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const defaults = { directory: '', sampleRate: 24000 };
const historyLimit = 50;
export const sampleRates = [16000, 24000, 48000];

function validEntry(entry) {
  return typeof entry?.id === 'string' && typeof entry.filePath === 'string' &&
    path.isAbsolute(entry.filePath) && path.extname(entry.filePath).toLowerCase() === '.wav' &&
    typeof entry.savedAt === 'string' && Number.isFinite(Date.parse(entry.savedAt));
}

export function createStateStore(directory) {
  const file = path.join(directory, 'state.json');
  let queue = Promise.resolve();

  async function load() {
    let raw;
    try {
      raw = await readFile(file, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { config: { ...defaults }, history: [] };
    }
    let state;
    try {
      state = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (!state || typeof state !== 'object' || Array.isArray(state)) throw new SyntaxError('Invalid state');
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return { config: { ...defaults }, history: [], damaged: raw,
        warning: '配置文件已损坏，暂用默认设置；下次保存设置或导出时会备份原件。' };
    }
    const config = state.config;
    const entries = Array.isArray(state.history) ? state.history : [];
    const history = entries.filter(validEntry);
    return {
      config: {
        directory: typeof config?.directory === 'string' && path.isAbsolute(config.directory) ? config.directory : '',
        sampleRate: sampleRates.includes(config?.sampleRate) ? config.sampleRate : defaults.sampleRate,
      },
      history: history.slice(0, historyLimit),
      ...(entries.length !== history.length && { warning: '已忽略无法识别的导出记录。' }),
    };
  }

  return {
    read: () => queue.then(async () => {
      const { config, history, warning } = await load();
      return { config, history, warning };
    }),
    update(change) {
      const next = queue.then(async () => {
        const { damaged, config, history } = await load();
        const state = { config, history };
        change(state);
        await mkdir(directory, { recursive: true });
        if (damaged !== undefined) {
          await writeFile(path.join(directory, `state-damaged-${randomUUID()}.json`), damaged, { flag: 'wx' });
        }
        const temp = path.join(directory, `${randomUUID()}.tmp`);
        try {
          await writeFile(temp, JSON.stringify(state, null, 2), { flag: 'wx' });
          await rename(temp, file);
        } finally {
          await rm(temp, { force: true });
        }
        return state;
      });
      queue = next.catch(() => {});
      return next;
    },
    addExport(filePath) {
      return this.update((state) => {
        state.history = state.history.filter(entry => entry.filePath !== filePath);
        state.history.unshift({ id: randomUUID(), filePath, savedAt: new Date().toISOString() });
        state.history.length = Math.min(state.history.length, historyLimit);
      });
    },
  };
}
