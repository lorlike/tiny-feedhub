import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'dotenv'

/**
 * Vitest 环境加载（setupFiles）。
 *
 * 只读仓库根的 `.env`，与 `pnpm dev` 保持单一来源。
 * 规则：**已存在的 process.env 优先**，命令行显式传的值不会被文件覆盖；
 * 只补缺失的 key，且跳过空值。
 */
const ENV_FILE = resolve(import.meta.dirname, '..', '.env')

if (existsSync(ENV_FILE)) {
  for (const [key, value] of Object.entries(parse(readFileSync(ENV_FILE)))) {
    if (process.env[key] === undefined && value !== '') {
      process.env[key] = value
    }
  }
}
