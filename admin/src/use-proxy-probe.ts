import { useCallback, useState } from 'react'
import { PROXY_PROBE_PATH, type ProxyProbeResult } from './types'

export type ProbeState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'done'; result: ProxyProbeResult }

/** 点击按钮才探活：避免每次打开管理页都打一次外网。 */
export function useProxyProbe() {
  const [state, setState] = useState<ProbeState>({ kind: 'idle' })

  const probe = useCallback(async () => {
    setState({ kind: 'running' })
    try {
      const res = await fetch(PROXY_PROBE_PATH)
      if (!res.ok) {
        setState({
          kind: 'done',
          result: { configured: true, ok: false, error: `请求失败：HTTP ${res.status}` },
        })
        return
      }
      setState({ kind: 'done', result: (await res.json()) as ProxyProbeResult })
    } catch (error) {
      setState({
        kind: 'done',
        result: {
          configured: true,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
      })
    }
  }, [])

  return { state, probe }
}
