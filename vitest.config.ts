import { fileURLToPath, URL } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  resolve: {
    // 管理页组件用 shadcn 约定的 @/ 别名（与 vite.admin.config.ts 保持一致）
    alias: { '@': fileURLToPath(new URL('./admin/src', import.meta.url)) },
  },
  test: {
    include: [
      'src/**/*.test.ts',
      'admin/src/**/*.test.tsx',
      'test/**/*.test.ts',
      'packages/*/test/**/*.test.ts',
    ],
    // 管理页组件需要 DOM；其余测试显式标注 node 环境
    environmentMatchGlobs: [['admin/**', 'jsdom']],
    environment: 'node',
    // 从 .env 补齐 process.env（命令行显式传值优先）
    setupFiles: ['./test/setup-env.ts'],
  },
})
