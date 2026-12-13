import react from '@vitejs/plugin-react';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Two builds from one code base:
//  - default: the installable PWA that talks to the API (VITE_API_URL)
//  - demo:    one self-contained HTML file that runs the same business code in the
//             browser on mock data, for review without a server
/**
 * The server-connected build must know where the API is: without it every call would go to the website itself, which
 * answers with the app page instead of data. Only http://localhost is allowed besides HTTPS.
 */
function checkApiUrl(command: string, mode: string): void {
  if (command !== 'build' || mode === 'demo') return;
  const url = process.env.VITE_API_URL ?? '';
  if (!url && process.env.VITE_ALLOW_SAME_ORIGIN_API === 'true') return;
  // Agentic Office: the API on the same site under its own path (e.g. /api/prima), no host.
  if (/^\/[a-z0-9_-]+(\/[a-z0-9_-]+)*$/i.test(url) && process.env.VITE_ALLOW_SAME_ORIGIN_API === 'true') return;
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url) && !/^http:\/\/localhost(:\d+)?$/.test(url))
    throw new Error(
      'Set VITE_API_URL to the API address (https://..., no trailing slash) for a server build, or build the test version with --mode demo.',
    );
}

/**
 * Receipts are read on the phone (Fauzan, 2 Nov 2026: "Read on the phone, free"). The text reader (Tesseract, Apache-2.0)
 * and its English model are served from this website, not a third-party CDN, and are fetched only when someone scans a
 * receipt. The photo never leaves the phone for reading. Not in the single-file test build, which reads file names.
 */
function receiptReaderFiles(): Plugin {
  const req = createRequire(import.meta.url);
  const pkg = (name: string) => dirname(req.resolve(`${name}/package.json`));
  const files: [string, string][] = [
    ['ocr/worker.min.js', join(pkg('tesseract.js'), 'dist/worker.min.js')],
    ['ocr/tesseract-core-simd-lstm.wasm.js', join(pkg('tesseract.js-core'), 'tesseract-core-simd-lstm.wasm.js')],
    ['ocr/tesseract-core-lstm.wasm.js', join(pkg('tesseract.js-core'), 'tesseract-core-lstm.wasm.js')],
    ['ocr/lang/eng.traineddata.gz', join(pkg('@tesseract.js-data/eng'), '4.0.0_best_int/eng.traineddata.gz')],
  ];
  // The PDF reader (pdf.js, Apache-2.0) for the key-in helper: its worker, and the decoders scanned PDFs need.
  files.push(['pdf/pdf.worker.min.mjs', join(pkg('pdfjs-dist'), 'build/pdf.worker.min.mjs')]);
  for (const f of ['jbig2.wasm', 'jbig2_nowasm_fallback.js', 'openjpeg.wasm', 'openjpeg_nowasm_fallback.js', 'qcms_bg.wasm'])
    files.push([`pdf/wasm/${f}`, join(pkg('pdfjs-dist'), 'wasm', f)]);
  // The face engine's WebAssembly runtime (TensorFlow.js, Apache-2.0), next to the face models (9 Dec 2026): on phones it
  // gives the first face check without the seconds of graphics warm-up, and the same numbers as the server's engine.
  for (const f of ['tfjs-backend-wasm.wasm', 'tfjs-backend-wasm-simd.wasm'])
    files.push([`face-models/${f}`, join(pkg('@tensorflow/tfjs-backend-wasm'), 'dist', f)]);
  return {
    name: 'prima-receipt-reader-files',
    apply: 'build',
    generateBundle() {
      for (const [fileName, from] of files) this.emitFile({ type: 'asset', fileName, source: readFileSync(from) });
    },
  };
}

/**
 * P85: the camera barcode reader for phones and PCs without a built-in one (iPhone, Windows, Firefox). ZXing-C++ as
 * WebAssembly (zxing-wasm, MIT) is served from this website as zxing/zxing_reader.wasm, never from a CDN, and is
 * fetched only the first time a camera scan needs it. Not in the single-file test build (typed entry or the
 * browser's own reader there).
 */
function barcodeReaderFiles(): Plugin {
  const req = createRequire(import.meta.url);
  return {
    name: 'prima-barcode-reader-files',
    apply: 'build',
    generateBundle() {
      // The package exports the .wasm file itself; it is copied as it is, byte for byte.
      this.emitFile({
        type: 'asset',
        fileName: 'zxing/zxing_reader.wasm',
        source: readFileSync(req.resolve('zxing-wasm/reader/zxing_reader.wasm')),
      });
    },
  };
}

/**
 * P122 (speed): the server-connected build never runs the in-browser test backend (api/demo.ts and, through it, the
 * whole of @prima/core's services), but a static import kept it all in the first file people download (7.6 MB). Outside
 * the demo build the import resolves to an empty stand-in, so the app loads only the small rule helpers it uses.
 */
const NO_DEMO = '\0prima-no-demo';
function noDemoBackend(): Plugin {
  return {
    name: 'prima:no-demo-backend',
    enforce: 'pre',
    resolveId(id, importer) {
      return id === './demo' && importer && /[\\/]src[\\/]api[\\/]index\.ts$/.test(importer) ? NO_DEMO : null;
    },
    load(id) {
      return id === NO_DEMO
        ? 'export class DemoApi { constructor() { throw new Error("The test backend is only in the demo build."); } }'
        : null;
    },
  };
}

/**
 * Security retest (6 Dec 2026): the website may call only its own API. The checked-in policy allows any Azure container
 * app (`https://*.azurecontainerapps.io`) so one file serves staging and production; a server build narrows it to the
 * exact API address it was built for (or to the website itself when the API is same-origin).
 */
export function pinApiInCsp(json: string, apiUrl: string): string {
  // P179 (office): the office serves Prima's API on its own site ("/api/prima"), a relative address with no origin of
  // its own; the page's own origin ('self') already covers it.
  const to = /^https?:\/\//i.test(apiUrl) ? new URL(apiUrl).origin : '';
  const out = json.replace(/ https:\/\/\*\.azurecontainerapps\.io/g, to ? ` ${to}` : '');
  if (out === json) throw new Error('staticwebapp.config.json no longer names the API wildcard: update pinApiInCsp.');
  return out;
}
function cspForThisApi(): Plugin {
  let outDir = '';
  return {
    name: 'prima-csp-pin-api',
    apply: 'build',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const file = join(outDir, 'staticwebapp.config.json');
      if (existsSync(file)) writeFileSync(file, pinApiInCsp(readFileSync(file, 'utf8'), process.env.VITE_API_URL ?? ''));
    },
  };
}

export default defineConfig(
  ({ command, mode }) => (
    checkApiUrl(command, mode),
    {
      // Agentic Office serves Prima under a sub-path (PRIMA_BASE=/prima/); the default is the site root.
      base: mode === 'demo' ? './' : process.env.PRIMA_BASE || '/',
      plugins: [
        react(),
        ...(mode === 'demo' ? [viteSingleFile()] : [noDemoBackend(), receiptReaderFiles(), barcodeReaderFiles(), cspForThisApi()]),
      ],
      resolve: {
        alias: { '@prima/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)) },
      },
      define: { __DEMO__: JSON.stringify(mode === 'demo') },
      // Keep class static fields as written (every current phone browser has them; iOS 14.1+). Rewritten, they read as
      // work done on loading, which made the bundler keep the whole server-side business code in the phone app although
      // the app never runs it (whole-app review: 9.6 MB down to 1.5 MB for the first download, 23 Nov 2026).
      esbuild: { supported: { 'class-static-field': true } },
      // The server build has two start pages: index.html (the office app) and guard.html (only the guard screens, opened
      // by the guard phone app; review action 5, 13 Dec 2026). The test version stays one file.
      // P122 (speed): React and the translations are their own files, so after an update a returning person downloads
      // only what changed.
      build: {
        outDir: mode === 'demo' ? 'dist-demo' : 'dist',
        chunkSizeWarningLimit: 2000,
        rollupOptions:
          mode === 'demo'
            ? {}
            : {
                input: {
                  main: fileURLToPath(new URL('index.html', import.meta.url)),
                  guard: fileURLToPath(new URL('guard.html', import.meta.url)),
                },
                output: {
                  manualChunks(id: string) {
                    const p = id.replace(/\\/g, '/');
                    if (/\/node_modules\/(react|react-dom|scheduler)\//.test(p)) return 'react';
                    if (p.endsWith('/src/i18n.ts')) return 'i18n';
                    return undefined;
                  },
                },
              },
      },
      server: { proxy: { '/api': 'http://localhost:3000' } },
    }
  ),
);
