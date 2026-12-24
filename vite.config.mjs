import { isBuiltin, createRequire } from 'node:module';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const { version } = require('./package.json');

export default ({ mode }) => {
  const renderer = mode === 'renderer';
  const outDir = `dist/${mode}`;

  return {
    define: { __PLUGIN_VERSION__: JSON.stringify(version) },
    plugins: mode === 'main' ? [{
      name: 'bundle-silk-decoder',
      async closeBundle() {
        const decoder = require.resolve('silk-wasm');
        await mkdir(outDir, { recursive: true });
        await Promise.all([
          copyFile(decoder, join(outDir, 'silk.cjs')),
          copyFile(join(dirname(decoder), 'silk.wasm'), join(outDir, 'silk.wasm')),
          copyFile(join(dirname(decoder), '..', 'LICENSE'), 'dist/LICENSE-silk-wasm.txt'),
          copyFile('src/main/decode-worker.mjs', join(outDir, 'decode-worker.mjs')),
          copyFile('src/main/audio.mjs', join(outDir, 'audio.mjs')),
        ]);
      },
    }] : [],
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: `src/${mode}/index.js`,
        name: 'voiceToAudioPlugin',
        formats: [renderer ? 'iife' : 'cjs'],
        fileName: () => 'index.js',
      },
      rollupOptions: {
        external: (id) => id === 'electron' || isBuiltin(id),
      },
    },
  };
};
