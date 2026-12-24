import { open, realpath } from 'node:fs/promises';
import path from 'node:path';

const maxSourceBytes = 4 * 1024 * 1024;
const unavailable = '未找到语音缓存，请先在 QQ 中播放这条语音，再重新导出。';
const unsupportedPath = '语音缓存路径不受支持，请在 QQ 中重新播放后重试。';
const incomplete = '语音缓存尚未写入完成，请在 QQ 中完整播放后重试。';

function isVoiceCache(filePath) {
  return typeof filePath === 'string' && path.isAbsolute(filePath)
    && (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(filePath))
    && /[\\/]nt_qq[\\/]nt_data[\\/]ptt[\\/]/i.test(path.normalize(filePath));
}

function hasCompleteWaveData(source, align) {
  let hasAudio = false;
  for (let offset = 12; offset < source.length;) {
    if (offset + 8 > source.length) return false;
    const size = source.readUInt32LE(offset + 4);
    const next = offset + 8 + size + (size % 2);
    if (next > source.length) return false;
    if (source.toString('ascii', offset, offset + 4) === 'data') {
      if (!size || size % align) return false;
      hasAudio = true;
    }
    offset = next;
  }
  return hasAudio;
}

export async function readVoiceCache(filePath) {
  if (!filePath) throw new Error(unavailable);
  if (!isVoiceCache(filePath)) throw new Error(unsupportedPath);
  try {
    const resolved = await realpath(filePath);
    if (!isVoiceCache(resolved)) throw new Error(unsupportedPath);

    const handle = await open(resolved, 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new Error(unsupportedPath);
      if (stat.size === 0) throw new Error(incomplete);
      const { size } = stat;
      if (size > maxSourceBytes) throw new Error('语音缓存过大，无法导出。');
      const bytes = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
        if (bytesRead === 0) throw new Error(incomplete);
        offset += bytesRead;
      }
      const current = await handle.stat();
      if (current.size !== size || current.mtimeMs !== stat.mtimeMs) throw new Error(incomplete);
      return bytes;
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) throw new Error(unavailable);
    throw error;
  }
}

export async function convertToWav(source, decoder, sampleRate = 24000, expectedBytes) {
  if (decoder.isWav(source)) {
    const wav = decoder.getWavFileInfo(source);
    const { fmt } = wav;
    const align = Math.ceil(fmt.bitsPerSample / 8) * fmt.numberOfChannels;
    if (source.readUInt32LE(4) + 8 !== source.length || !fmt.sampleRate || !align ||
        fmt.bytesPerFrame !== align || fmt.bytesPerSec !== fmt.sampleRate * align ||
        !hasCompleteWaveData(source, align)) {
      throw new Error('WAV 文件头或音频长度无效。');
    }
    return source;
  }
  const headerOffset = source[0] === 2 ? 1 : 0;
  if (source.toString('ascii', headerOffset, headerOffset + 9) !== '#!SILK_V3') {
    throw new Error('当前仅支持 SILK 和 WAV 格式的语音缓存。');
  }
  if (Number.isSafeInteger(expectedBytes) && expectedBytes > source.length) throw new Error(incomplete);

  let packets = 0;
  for (let offset = headerOffset + 9; offset < source.length;) {
    if (source.length - offset < 2) throw new Error('无法解码：SILK 音频包不完整。');
    const length = source.readInt16LE(offset);
    offset += 2;
    if (length === -1 && offset === source.length) break;
    if (length <= 0 || offset + length > source.length) throw new Error('无法解码：SILK 音频包不完整。');
    packets++;
    offset += length;
  }
  if (!packets) throw new Error('语音没有有效的 SILK 音频包。');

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
