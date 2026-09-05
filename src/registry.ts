import type { RouteConfig, RoutePlugin, RuntimeEnv } from '@tiny-feedhub/core'

export interface Mount {
  plugin: RoutePlugin
  cfg: RouteConfig
}

export interface RouteMatch {
  mount: Mount
  params: Record<string, string>
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

export class Registry {
  readonly #mounts: Mount[] = []

  /** 手动装配：显式注册插件及其配置 */
  use(plugin: RoutePlugin, cfg: RouteConfig = {}): this {
    this.#mounts.push({ plugin, cfg })
    return this
  }

  list(): readonly Mount[] {
    return this.#mounts
  }

  match(pathname: string): RouteMatch | null {
    const pathSegments = pathname.split('/').filter(Boolean).map(safeDecode)
    for (const mount of this.#mounts) {
      const pluginSegments = mount.plugin.path.split('/').filter(Boolean)
      if (pluginSegments.length !== pathSegments.length) continue
      const params: Record<string, string> = {}
      let matched = true
      for (let i = 0; i < pluginSegments.length; i++) {
        const segment = pluginSegments[i]
        if (segment.startsWith(':')) {
          params[segment.slice(1)] = pathSegments[i]
        } else if (segment !== pathSegments[i]) {
          matched = false
          break
        }
      }
      if (matched) return { mount, params }
    }
    return null
  }

  /** 全量插件声明的、当前环境缺失的 Secrets */
  missingSecrets(env: RuntimeEnv): string[] {
    const declared = [...new Set(this.#mounts.flatMap((mount) => mount.plugin.needSecrets ?? []))]
    return declared.filter((name) => !env.secrets[name])
  }
}

export function createRegistry(): Registry {
  return new Registry()
}
