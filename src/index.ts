import { createApp } from './app'
import { cloudflareRuntimeEnv, type CloudflareBindings } from './platform/cloudflare'
import { registry } from './routes'

const app = createApp((c) => cloudflareRuntimeEnv(c.env as CloudflareBindings, c.executionCtx), registry)

export default app
