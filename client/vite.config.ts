import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// The API lives on a different origin (Railway) in production; without a
// preconnect the first API call pays DNS+TCP+TLS after JS parse. The origin
// comes from VITE_API_URL at build time — never hardcoded.
function apiPreconnectPlugin(apiUrl: string | undefined): Plugin {
  return {
    name: 'api-preconnect',
    transformIndexHtml(html) {
      if (apiUrl == null || !/^https?:\/\//.test(apiUrl)) return html;
      const origin = new URL(apiUrl).origin;
      return html.replace(
        '</head>',
        `    <link rel="preconnect" href="${origin}" crossorigin />\n  </head>`,
      );
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    apiPreconnectPlugin(loadEnv(mode, process.cwd(), '').VITE_API_URL),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'منصة أنظمة التيار الخفيف والتحول الرقمي',
        short_name: 'التيار الخفيف',
        description:
          'منصة توثيق ومتابعة استلام أنظمة التيار الخفيف والتحول الرقمي — جامعة المنصورة الأهلية',
        lang: 'ar',
        dir: 'rtl',
        theme_color: '#04143b',
        background_color: '#f4f7fa',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/mnu-emblem-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/mnu-emblem-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        ],
      },
      workbox: {
        // mjs included so the pdf.js worker is precached for offline plans;
        // the 512 PWA icon is install-time only, not precached. The emblem
        // derivatives replaced a 1.5 MB 1254px original shown at 64px.
        globPatterns: ['**/*.{js,css,html,png,svg,woff2,mjs}'],
        globIgnores: ['**/mnu-emblem-512.png'],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:4000',
    },
  },
  build: {
    rollupOptions: {
      output: {
        // BUG-022: keep the entry shell lean. Heavy libraries land in their
        // own long-lived chunks so visiting a report or a floor plan never
        // re-downloads the React runtime, and route-level `React.lazy` pages
        // split the remaining screen code per route.
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('pdfjs-dist')) return 'vendor-pdf';
          // Lazy-route-only / shell-queue libraries get their own chunks so
          // the login page never downloads them (second-pass audit).
          if (id.includes('react-zoom-pan-pinch')) return 'vendor-zoom';
          if (id.includes('/dexie/')) return 'vendor-dexie';
          if (
            id.includes('/recharts/') ||
            id.includes('victory-vendor') ||
            id.includes('/d3-') ||
            id.includes('react-smooth')
          ) {
            return 'vendor-charts';
          }
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/scheduler/') ||
            id.includes('/react-router/')
          ) {
            return 'vendor-react';
          }
          return 'vendor';
        },
      },
    },
  },
}));
