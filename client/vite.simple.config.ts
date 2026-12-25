import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  // Racine absolue : obligatoire pour le routage SPA (/superadmin/*).
  // base: './' casse les assets sur les sous-chemins (./assets → /superadmin/assets → index.html).
  base: '/',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, '../shared')
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true,
        drop_debugger: true,
        passes: 2,
      },
      mangle: {
        toplevel: true,
      },
      format: {
        comments: false,
      },
    },
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name].[hash].js',
        chunkFileNames: 'assets/[name].[hash].js',
        assetFileNames: 'assets/[name].[hash].[ext]',
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          // Garder les helpers runtime Vite/Rollup et micro-utilitaires CSS hors des chunks paresseux (PDF/Charts)
          if (
            normalized.includes('vite/preload-helper') ||
            normalized.includes('commonjsHelpers') ||
            /\/node_modules\/(?:clsx|tailwind-merge|class-variance-authority)\//.test(normalized)
          ) {
            return 'vendor-runtime';
          }
          if (!normalized.includes('/node_modules/')) return;
          if (/\/node_modules\/(?:react|react-dom|scheduler)\//.test(normalized)) return 'vendor-react';
          if (/\/node_modules\/@tanstack\/react-query/.test(normalized)) return 'vendor-query';
          if (/\/node_modules\/framer-motion\//.test(normalized)) return 'vendor-motion';
          if (/\/node_modules\/(?:jspdf|html2canvas)\//.test(normalized)) return 'vendor-pdf';
          if (/\/node_modules\/(?:recharts|d3-[^/]+|victory-vendor)\//.test(normalized)) return 'vendor-charts';
          if (/\/node_modules\/(?:leaflet|maplibre-gl)\//.test(normalized)) return 'vendor-leaflet';
          if (/\/node_modules\/@radix-ui\//.test(normalized)) return 'vendor-radix';
          if (/\/node_modules\/lucide-react\//.test(normalized)) return 'vendor-icons';
        }
      }
    }
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  define: {
    'process.env': {}
  }
});
