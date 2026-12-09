import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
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
          { src: '/mnu-emblem.png', sizes: '1254x1254', type: 'image/png', purpose: 'any' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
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
});
