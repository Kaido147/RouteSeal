import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const parsedPaseoPort = Number(process.env.PASEO_PORT);
const devPort = Number.isInteger(parsedPaseoPort) && parsedPaseoPort > 0 ? parsedPaseoPort : 5173;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: devPort,
  },
});
