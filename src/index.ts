import { createApp } from './app'
import { cloudflareRuntimeEnv, type CloudflareBindings } from './platform/cloudflare'
import { registry } from './routes'

/**
 * Cloudflare Workers 入口：导出 fetch handler。
 *
 * 每个请求重新构造 RuntimeEnv（Cache API 是无状态的，代理与渲染器按 env 惰性构造），
 * 代价可忽略，换来无需模块级可变状态。
 */
const app = createApp(
  (c) => cloudflareRuntimeEnv(c.env as CloudflareBindings, c.executionCtx),
  registry,
)

export default app
