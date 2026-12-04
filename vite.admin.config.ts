import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import { join } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import type { Plugin } from 'vite'

/**
 * 把 vite-plugin-singlefile 产出的**单个自包含 HTML** 包装成 TS 模块：
 *   export const ADMIN_HTML = `...`
 *
 * 为什么需要：Worker 里没有静态资源服务，管理页必须以字符串内嵌，
 * 由 `adminHtml()` 直接返回。
 *
 * 用 writeBundle 而非 generateBundle：vite-plugin-singlefile 也在 generateBundle
 * 阶段内联资源，同阶段执行顺序不可控，等文件落盘后再读最稳。
 */
function htmlAsTsModule(outDir: string, outFile: string): Plugin {
  return {
    name: 'html-as-ts-module',
    enforce: 'post',
    writeBundle(options) {
      const dir = options.dir ?? outDir
      const htmlPath = join(dir, 'index.html')
      const html = readFileSync(htmlPath, 'utf8')

      // 反引号 / 反斜杠 / ${ 需转义，否则破坏模板字符串
      const escaped = html.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')

      writeFileSync(
        join(dir, outFile),
        `// 自动生成，勿手改。源码在 admin/，构建命令：pnpm build:admin\nexport const ADMIN_HTML = \`${escaped}\`\n`,
      )
      unlinkSync(htmlPath)
    },
  }
}

export default defineConfig({
  root: 'admin',
  plugins: [react(), tailwindcss(), viteSingleFile(), htmlAsTsModule('src/admin', 'generated.ts')],
  resolve: {
    // shadcn/ui 约定：组件内 import '@/lib/utils' 这类别名
    alias: { '@': fileURLToPath(new URL('./admin/src', import.meta.url)) },
  },
  build: {
    outDir: '../src/admin',
    emptyOutDir: false,
    target: 'es2022',
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
  },
})
