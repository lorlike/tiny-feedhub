import { handle } from 'hono/vercel'
import { createApp } from '../src/app'
import { vercelRuntimeEnv } from '../src/platform/vercel'
import { registry } from '../src/routes'

// M4 前未实测；渲染/KV 能力在 Vercel 上按架构文档的降级表生效
export const config = { runtime: 'edge' }

const app = createApp(() => vercelRuntimeEnv(), registry)

export default handle(app)
