import { cloudflareDevProxyVitePlugin as remixCloudflareDevProxy, vitePlugin as remixVitePlugin } from '@remix-run/dev';
import UnoCSS from 'unocss/vite';
import { defineConfig, type ViteDevServer } from 'vite';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import { optimizeCssModules } from 'vite-plugin-optimize-css-modules';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig((config) => {
  return {
    build: {
      target: 'esnext',
    },
    optimizeDeps: {
      // Pre-bundle the robotics simulator engines so the browser dynamic import of
      // the Wokwi custom elements resolves without an on-the-fly re-optimize.
      // Pre-bundle the AI SDK client packages too so navigating to the chat route
      // doesn't trigger a lazy re-optimize + full reload that aborts an in-flight build.
      // The markdown/shiki stack and three.js (+ its loaders/exporters) are included
      // for the same reason: the robotics workspace renders markdown on the first
      // assistant reply and loads three.js when the 3D Model tab opens — discovering
      // these mid-session would force a full page reload that wipes the live
      // conversation (e.g. unanswered question cards held only in memory).
      include: [
        '@wokwi/elements',
        'avr8js',
        'mermaid',
        'ai',
        '@ai-sdk/react',
        'react-markdown',
        'rehype-raw',
        'rehype-sanitize',
        'remark-gfm',
        'unist-util-visit',
        'shiki',
        'three',
        'three/examples/jsm/controls/OrbitControls.js',
        'three/examples/jsm/environments/RoomEnvironment.js',
        'three/examples/jsm/exporters/STLExporter.js',
        'three/examples/jsm/exporters/GLTFExporter.js',
      ],
      // The OpenCASCADE WASM glue (replicad-opencascadejs) must NOT be pre-bundled — it
      // ships a .wasm that is loaded at runtime via `?url`; pre-bundling breaks that path.
      exclude: ['replicad', 'replicad-opencascadejs', 'replicad-threejs-helper'],
    },
    worker: {
      format: 'es',
    },
    ssr: {
      // Bundle istextorbinary inline for the SSR build so vite-plugin-node-polyfills
      // can resolve its internal 'path' import — otherwise wrangler Pages re-bundles
      // it from node_modules and fails because 'path' is unresolvable in that context.
      // Only do this for the production build: in dev serve, keep it external so its
      // 'path' import resolves to the runtime's native node:path. Bundling it in dev
      // forces the CJS path-browserify polyfill, which the workerd SSR runner cannot
      // evaluate ("module is not defined").
      noExternal: config.command === 'build' ? ['istextorbinary'] : [],
    },
    server: {
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'credentialless',
      },
    },
    css: {
      preprocessorOptions: {
        scss: {
          silenceDeprecations: ['legacy-js-api', 'import'],
        },
      },
    },
    plugins: [
      nodePolyfills({
        include: ['path', 'buffer'],
      }),
      config.mode !== 'test' && remixCloudflareDevProxy(),
      remixVitePlugin({
        future: {
          v3_fetcherPersist: true,
          v3_relativeSplatPath: true,
          v3_throwAbortReason: true,
        },
      }),
      UnoCSS(),
      tsconfigPaths(),
      chrome129IssuePlugin(),
      config.mode === 'production' && optimizeCssModules({ apply: 'build' }),
    ],
  };
});

function chrome129IssuePlugin() {
  return {
    name: 'chrome129IssuePlugin',
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        const raw = req.headers['user-agent']?.match(/Chrom(e|ium)\/([0-9]+)\./);

        if (raw) {
          const version = parseInt(raw[2], 10);

          if (version === 129) {
            res.setHeader('content-type', 'text/html');
            res.end(
              '<body><h1>Please use Chrome Canary for testing.</h1><p>Chrome 129 has an issue with JavaScript modules & Vite local development.</p><p><b>Note:</b> This only impacts <u>local development</u>. `pnpm run build` and `pnpm run start` will work fine in this browser.</p></body>',
            );

            return;
          }
        }

        next();
      });
    },
  };
}
