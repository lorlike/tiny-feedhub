import { createRegistry } from '../registry'
import { HOUR } from '@tiny-feedhub/core'
import { userVideo } from '@tiny-feedhub/plugin-bilibili'
import { best } from '@tiny-feedhub/plugin-hackernews'

// ★ 手动装配入口：加路由 = 新插件包 + 这里显式 import + registry.use
// 未 import 的插件包不进构建产物（tree-shaking）。
export const registry = createRegistry()

// bilibili 风控严，回源成本高（wbi 签名 + 可能多轮重试），TTL 调大到 1 小时
registry.use(userVideo, { ttl: HOUR })
registry.use(best)
