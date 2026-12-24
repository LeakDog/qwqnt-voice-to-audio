import { createRequire } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';
import { convertToWav, readVoiceCache } from './audio.mjs';

try {
  const decoder = createRequire(import.meta.url)('./silk.cjs');
  const source = await readVoiceCache(workerData.cachePath);
  const wav = await convertToWav(source, decoder, workerData.sampleRate, workerData.expectedBytes);
  if (wav.byteLength > 48 * 1024 * 1024) throw new Error('导出的 WAV 超过 48 MB。');
  const bytes = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
  parentPort.postMessage({ bytes }, [bytes]);
} catch (error) {
  parentPort.postMessage({ error: error.code ? '无法读取语音缓存，请检查文件是否仍存在。' : error.message });
}
