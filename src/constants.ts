/**
 * host 层常量。
 *
 * 与 `@tiny-feedhub/core` 的 `constants.ts` 分工：
 * - core：跨包共享的通用值（时间单位、默认 TTL、上游超时…）
 * - 这里：host 自己知道、插件不该知道的东西（内部端点路径等）
 */

/** 管理页路径（根路由；外层由 Cloudflare Access 保护） */
export const ADMIN_PATH = '/'

/** 旧链接：302 到根路由 */
export const LEGACY_ADMIN_PATH = '/admin'

/** 路由元数据 JSON 端点（管理页消费） */
export const ROUTES_API_PATH = '/api/routes'

/** 代理连通性探活端点（管理页消费） */
export const PROXY_PROBE_PATH = '/api/proxy-check'

/** bilibili 用户名校验端点（管理页消费，按 uid 查） */
export const BILI_USER_API_PATH = '/api/bili/user'

/** 服务健康检查（容器编排 / 负载均衡使用），不鉴权 */
export const HEALTH_PATH = '/health'
