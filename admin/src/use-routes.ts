import { useCallback, useEffect, useState } from 'react'
import { ROUTES_API_PATH, type RoutesResponse } from './types'

export type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: RoutesResponse }
  | { kind: 'error'; message: string }

/** 拉取 `/api/routes`。鉴权在边缘（Cloudflare Access）；路由数据本身不含敏感信息。 */
export function useRoutes() {
  const [state, setState] = useState<LoadState>({ kind: 'loading' })

  const load = useCallback(async () => {
    setState({ kind: 'loading' })
    try {
      const res = await fetch(ROUTES_API_PATH)
      if (!res.ok) {
        setState({ kind: 'error', message: `请求失败：HTTP ${res.status}` })
        return
      }
      setState({ kind: 'ready', data: (await res.json()) as RoutesResponse })
    } catch (error) {
      setState({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return { state, reload: load }
}
