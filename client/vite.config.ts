import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react()],
    optimizeDeps: {
      include: ['html2pdf.js']
    },
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('exceljs')) return 'vendor-exceljs';
              if (id.includes('xlsx')) return 'vendor-xlsx';
              if (id.includes('html2pdf') || id.includes('jspdf') || id.includes('html2canvas')) return 'vendor-pdf';
              if (id.includes('lucide-react') || id.includes('@heroicons')) return 'vendor-icons';
              if (
                id.includes('/react/') ||
                id.includes('\\react\\') ||
                id.includes('/react-dom/') ||
                id.includes('\\react-dom\\') ||
                id.includes('react-router') ||
                id.includes('axios') ||
                id.includes('react-select') ||
                id.includes('react-hot-toast')
              ) {
                return 'vendor-core';
              }
            }
          }
        }
      }
    },
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': {
          target: env.VITE_API_BASE_URL || 'http://127.0.0.1:5242',
          changeOrigin: true,
          secure: false
        },
        '/uploads': {
          target: env.VITE_API_BASE_URL || 'http://127.0.0.1:5242',
          changeOrigin: true,
          secure: false
        }
      }
    }
  };
});
