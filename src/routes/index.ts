import { createRegistry } from '../registry'
import { userVideo } from '@tiny-feedhub/plugin-bilibili'
import { best } from '@tiny-feedhub/plugin-hackernews'

// ★ 手动装配入口：加路由 = 新插件包 + 这里显式 import + registry.use
// 未 import 的插件包不进构建产物（tree-shaking）。
export const registry = createRegistry()

registry.use(userVideo, { ttl: 3600 })
registry.use(best)
