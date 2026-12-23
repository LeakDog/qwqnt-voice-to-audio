import { open, realpath } from 'node:fs/promises';
import path from 'node:path';

const maxSourceBytes = 4 * 1024 * 1024;
const unavailable = '未找到语音缓存，请先在 QQ 中播放这条语音，再重新导出。';

function isVoiceCache(filePath) {
  return typeof filePath === 'string' && path.isAbsolute(filePath)
    && (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(filePath))
    && /[\\/]nt_qq[\\/]nt_data[\\/]ptt[\\/]/i.test(path.normalize(filePath));
}

export async function readVoiceCache(filePath) {
  if (!isVoiceCache(filePath)) throw new Error(unavailable);
  try {
    const resolved = await realpath(filePath);
    if (!isVoiceCache(resolved)) throw new Error(unavailable);

    const handle = await open(resolved, 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size === 0) throw new Error(unavailable);
      const { size } = stat;
      if (size > maxSourceBytes) throw new Error('语音缓存过大，无法导出。');
      const bytes = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
        if (bytesRead === 0) throw new Error(unavailable);
        offset += bytesRead;
      }
      return bytes;
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) throw new Error(unavailable);
    throw error;
  }
}

export async function convertToWav(source, decoder, sampleRate = 24000) {
  if (decoder.isWav(source)) {
    const wav = decoder.getWavFileInfo(source);
    if (!wav.chunkInfo.some((chunk) => chunk.chunkId === 'data' && chunk.dataLength > 0)) {
      throw new Error('WAV 缓存没有音频数据。');
    }
    return source;
  }
  const headerOffset = source[0] === 2 ? 1 : 0;
  if (source.toString('ascii', headerOffset, headerOffset + 9) !== '#!SILK_V3') {
    throw new Error('当前仅支持 SILK 和 WAV 格式的语音缓存。');
  }

  let pcm;
  try {
    ({ data: pcm } = await decoder.decode(source, sampleRate));
  } catch {
    throw new Error('无法解码这条语音，请确认它能在 QQ 中完整播放。');
  }
  if (!pcm.byteLength || pcm.byteLength % 2 !== 0) throw new Error('语音没有有效的音频数据。');

  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, pcm]);
}
