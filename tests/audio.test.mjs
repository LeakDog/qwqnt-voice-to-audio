import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { decode, encode, getWavFileInfo, isWav } from 'silk-wasm';
import { convertToWav, readVoiceCache } from '../src/main/audio.mjs';
import { findVoiceMessage } from '../src/renderer/message.mjs';

const decoder = { decode, getWavFileInfo, isWav };

test('converts Tencent SILK to playable 24 kHz mono PCM WAV and preserves an existing WAV', async () => {
  const pcm = Buffer.alloc(24000 * 2 / 5);
  for (let offset = 0; offset < pcm.length; offset += 2) {
    pcm.writeInt16LE(Math.round(10000 * Math.sin(Math.PI * 440 * offset / 24000)), offset);
  }
  const silk = await encode(pcm, 24000);
  assert.equal(silk.data[0], 2);

  const wav = await convertToWav(Buffer.from(silk.data), decoder);
  const { fmt, chunkInfo } = getWavFileInfo(wav);
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  assert.equal(fmt.formatCode, 1);
  assert.equal(fmt.sampleRate, 24000);
  assert.equal(fmt.numberOfChannels, 1);
  assert.equal(fmt.bitsPerSample, 16);
  assert.equal(chunkInfo.find(({ chunkId }) => chunkId === 'data').dataLength, pcm.length);
  assert.ok(wav.subarray(44).some((byte) => byte !== 0));
  assert.equal(await convertToWav(wav, decoder), wav);
  await assert.rejects(convertToWav(Buffer.from(silk.data.subarray(0, -1)), decoder), /音频包不完整/);
  const complete = Buffer.from(silk.data);
  let lastPacket = 10;
  for (let offset = 10; offset < complete.length; offset += 2 + complete.readInt16LE(offset)) lastPacket = offset;
  await assert.rejects(convertToWav(complete.subarray(0, lastPacket), decoder, 24000, complete.length), /缓存尚未写入完成/);
  assert.equal((await convertToWav(complete, decoder, 24000, complete.length)).length, wav.length);
  assert.equal(await convertToWav(wav, decoder, 24000, complete.length), wav);
  const invalidWav = Buffer.from(wav);
  invalidWav.writeUInt32LE(0, 24);
  await assert.rejects(convertToWav(invalidWav, decoder), /WAV 文件头或音频长度无效/);
});

test('reports unsupported audio, failed decoding and paths outside the QQ voice cache', async () => {
  await assert.rejects(convertToWav(Buffer.from('#!AMR\n'), decoder), /仅支持/);
  await assert.rejects(convertToWav(Buffer.from('\x02#!SILK_V3', 'ascii'), decoder), /没有有效的 SILK 音频包/);
  await assert.rejects(convertToWav(Buffer.from('#!SILK_V3\xff', 'ascii'), decoder), /无法解码|没有有效/);
  await assert.rejects(readVoiceCache(new URL(import.meta.url).pathname), /路径不受支持/);
  await assert.rejects(readVoiceCache(''), /未找到语音缓存/);
});

test('finds actual voice records including an uncached voice, and ignores other messages', () => {
  const parent = { __VUE__: [{ parent: { props: { msgRecord: { elements: [] } } } }] };
  const target = { closest: () => parent, parentElement: parent };
  const elements = parent.__VUE__[0].parent.props.msgRecord.elements;

  elements.push({ textElement: { content: '消息' } });
  assert.equal(findVoiceMessage(target), null);
  elements.push({ pttElement: {} });
  assert.equal(findVoiceMessage(target).cachePath, '');
  elements[1].pttElement.filePath = 'cached.amr';
  elements[1].pttElement.fileSize = '1024';
  assert.equal(findVoiceMessage(target).cachePath, 'cached.amr');
  assert.equal(findVoiceMessage(target).expectedBytes, 1024);
  assert.equal(findVoiceMessage(target).element, elements[1]);
  assert.equal(findVoiceMessage({ ...target, closest: () => null }), null);
  parent.__VUE__[0].parent.props.msgRecord.recallTime = '123';
  assert.equal(findVoiceMessage(target), null);
});
