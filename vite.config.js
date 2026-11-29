import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { '/api': 'http://localhost:3001' },
    allowedHosts: ['.app.github.dev', '3000-idhxogjonynh76lj3vv9z-6625704e.sg2.manus.computer'],
  },
});
