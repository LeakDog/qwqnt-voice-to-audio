import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const defaults = { directory: '', sampleRate: 24000 };
const historyLimit = 50;
export const sampleRates = [16000, 24000, 48000];

export function createStateStore(directory) {
  const file = path.join(directory, 'state.json');
  let queue = Promise.resolve();

  async function load() {
    try {
      const state = JSON.parse(await readFile(file, 'utf8'));
      const config = state?.config;
      return {
        config: {
          directory: typeof config?.directory === 'string' && path.isAbsolute(config.directory) ? config.directory : '',
          sampleRate: sampleRates.includes(config?.sampleRate) ? config.sampleRate : defaults.sampleRate,
        },
        history: Array.isArray(state?.history) ? state.history.slice(0, historyLimit) : [],
      };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { config: { ...defaults }, history: [] };
    }
  }

  return {
    read: () => queue.then(load),
    update(change) {
      const next = queue.then(async () => {
        const state = await load();
        change(state);
        await mkdir(directory, { recursive: true });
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
        state.history.unshift({ id: randomUUID(), filePath, savedAt: new Date().toISOString() });
        state.history.length = Math.min(state.history.length, historyLimit);
      });
    },
  };
}
