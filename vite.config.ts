import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const CUSTOM_PACK_DIR = path.resolve(__dirname, '.krunked-kartz-assets');

const MIME_TYPES: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.bin': 'application/octet-stream',
};

function customPackMiddlewarePlugin(): Plugin {
  return {
    name: 'krunked-custom-pack-middleware',
    configureServer(server) {
      server.middlewares.use('/__custom_pack__', (req, res, next) => {
        const rawUrl = (req.url || '/').split('?')[0];
        if (rawUrl === '/status') {
          const manifestPath = path.join(CUSTOM_PACK_DIR, 'manifest.json');
          const available = fs.existsSync(manifestPath);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify({ available, manifestUrl: '/__custom_pack__/manifest.json' }));
          return;
        }

        const relPath = decodeURIComponent(rawUrl).replace(/^\/+/, '');
        const resolved = path.resolve(CUSTOM_PACK_DIR, relPath);
        if (!resolved.startsWith(CUSTOM_PACK_DIR + path.sep) && resolved !== CUSTOM_PACK_DIR) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }

        if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
          res.statusCode = 404;
          res.end('Not Found');
          return;
        }

        const ext = path.extname(resolved).toLowerCase();
        res.statusCode = 200;
        res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-cache');
        fs.createReadStream(resolved).pipe(res);
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  base: './',
  define: {
    __KRUNKED_DEV_MIDDLEWARE__: command === 'serve',
  },
  plugins: [customPackMiddlewarePlugin()],
  resolve: {
    alias: {
      '@contracts': path.resolve(__dirname, 'src/contracts'),
      '@sim': path.resolve(__dirname, 'src/sim'),
      '@data': path.resolve(__dirname, 'src/data'),
      '@render': path.resolve(__dirname, 'src/render'),
      '@assets': path.resolve(__dirname, 'src/assets'),
      '@audio': path.resolve(__dirname, 'src/audio'),
      '@input': path.resolve(__dirname, 'src/input'),
      '@ui': path.resolve(__dirname, 'src/ui'),
      '@app': path.resolve(__dirname, 'src/app'),
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 4173,
    host: '127.0.0.1',
  },
}));
