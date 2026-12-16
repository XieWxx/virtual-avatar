import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 开发期把后端接口代理到本地 Node 服务（127.0.0.1:3001）
// changeOrigin: false 保留原始 Host，便于后端生成同源 Endpoint
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3001', changeOrigin: false, ws: false },
      '/mcp': { target: 'http://127.0.0.1:3001', changeOrigin: false, ws: false },
      '/sse': { target: 'http://127.0.0.1:3001', changeOrigin: false, ws: false },
      '/uploads': { target: 'http://127.0.0.1:3001', changeOrigin: false, ws: false },
    },
  },
})
