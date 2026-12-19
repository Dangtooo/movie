import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '..', '');
  return {
  plugins: [react()],
  build: { target: 'chrome85', cssTarget: 'chrome85', rolldownOptions: { input: ['index.html','tv.html'] } },
  server: { proxy: { '/api': { target: 'http://127.0.0.1:' + (env.BACKEND_PORT || '8000'), changeOrigin: false, ws: true } } },
  test: { environment: 'jsdom', restoreMocks: true },
  };
});
