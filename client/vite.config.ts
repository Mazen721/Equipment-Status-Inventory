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
});
