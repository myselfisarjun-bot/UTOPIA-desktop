import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@logos': path.resolve(__dirname, '../build'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined

          if (id.includes('react-icons')) return 'vendor-icons'
          if (id.includes('framer-motion')) return 'vendor-motion'
          if (id.includes('axios') || id.includes('zustand') || id.includes('uuid') || id.includes('dompurify')) {
            return 'vendor-core'
          }

          return 'vendor'
        },
      },
    },
  },
  server: {
    port: 3002,
    strictPort: true,
    // Allow serving files from parent build directory for logos
    fs: {
      allow: ['..'],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path,
        // Add timeout for long-running streaming requests
        timeout: 120000, // 2 minutes
        // Configure proxy for streaming
        configure: (proxy, options) => {
          proxy.on('proxyReq', (proxyReq, req, res) => {
            // Remove timeout for streaming endpoints
            if (req.url.includes('/mp3') || req.url.includes('/audio')) {
              res.setTimeout(300000); // 5 minutes for audio streaming
            }
          });
        }
      },
    },
  },
})
