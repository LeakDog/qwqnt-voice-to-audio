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
});

test('reports unsupported audio, failed decoding and paths outside the QQ voice cache', async () => {
  await assert.rejects(convertToWav(Buffer.from('#!AMR\n'), decoder), /仅支持/);
  await assert.rejects(convertToWav(Buffer.from('#!SILK_V3\xff', 'ascii'), decoder), /无法解码|没有有效/);
  await assert.rejects(readVoiceCache(new URL(import.meta.url).pathname), /未找到语音缓存/);
});

test('finds actual voice records including an uncached voice, and ignores other messages', () => {
  const parent = { __VUE__: [{ parent: { props: { msgRecord: { elements: [] } } } }] };
  const target = { closest: () => parent, parentElement: parent };
  const elements = parent.__VUE__[0].parent.props.msgRecord.elements;

  elements.push({ textElement: { content: '消息' } });
  assert.equal(findVoiceMessage(target), null);
  elements.push({ pttElement: {} });
  assert.deepEqual(findVoiceMessage(target), { cachePath: '' });
  elements[1].pttElement.filePath = 'cached.amr';
  assert.deepEqual(findVoiceMessage(target), { cachePath: 'cached.amr' });
  assert.equal(findVoiceMessage({ ...target, closest: () => null }), null);
});
