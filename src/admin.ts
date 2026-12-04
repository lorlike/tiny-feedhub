import { ADMIN_HTML } from './admin/generated'

/**
 * 内置管理页：React 单文件构建产物，内联全部 JS/CSS。
 *
 * 源码在 `admin/`，构建命令 `pnpm build:admin`，产物 `src/admin/generated.ts`。
 * 数据来自 `GET /api/routes`（ACCESS_KEY 鉴权）。
 */
export function adminHtml(): string {
  return ADMIN_HTML
}
