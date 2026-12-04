import { useEffect, useMemo, useRef, useState } from 'react'
import { BILI_USER_API_PATH, type BiliUserLookup, type RouteInfo } from './types'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const PARAM_RE = /:([A-Za-z_][A-Za-z0-9_]*)/g

/** 从路径模板里取出参数名：`/bilibili/user/video/:uid` → ['uid'] */
export function paramNames(template: string): string[] {
  return [...new Set(Array.from(template.matchAll(PARAM_RE), (match) => match[1]!))]
}

/** 模板 + 参数 → 完整订阅 URL（参数做 URL 编码，避免特殊字符破坏路径） */
export function buildSubscribeUrl(template: string, values: Record<string, string>): string {
  const path = template.replace(PARAM_RE, (_match, name: string) => encodeURIComponent(values[name] ?? ''))
  return `${window.location.origin}${path}`
}

/** 能从剪贴板内容里识别的参数名（bilibili 空间链接 / 纯数字 → mid） */
const UID_PARAMS = new Set(['uid', 'mid'])

/** 校验结果状态机：idle → loading → ok / error */
type UidCheck =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; name: string; follower?: number }
  | { kind: 'error'; message: string }

function formatFollower(count: number | undefined): string | null {
  if (count === undefined) return null
  return count >= 10000 ? `${(count / 10000).toFixed(1)} 万粉丝` : `${count} 粉丝`
}

/**
 * 从剪贴板文本里提取 bilibili 用户 id。
 * 支持三种输入：空间链接（带不带 spm 都行）、`bilibili.com/space/<mid>`、纯数字。
 */
export function extractUid(text: string): string | null {
  const trimmed = text.trim()
  const matched = /space\.bilibili\.com\/(\d+)/i.exec(trimmed) ?? /bilibili\.com\/space\/(\d+)/i.exec(trimmed)
  if (matched?.[1] !== undefined) return matched[1]
  if (/^\d{3,}$/.test(trimmed)) return trimmed
  return null
}

/** 读剪贴板；无权限/不支持/用户拒绝时静默返回 null（不打断主流程） */
async function readClipboardText(): Promise<string | null> {
  try {
    if (navigator.clipboard?.readText === undefined) return null
    return await navigator.clipboard.readText()
  } catch {
    return null
  }
}

/**
 * 写剪贴板。`navigator.clipboard` 只在安全上下文可用，
 * 本地 http 预览或老浏览器回退到 textarea + execCommand。
 */
async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText !== undefined) {
    await navigator.clipboard.writeText(text)
    return
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  if (!ok) throw new Error('浏览器拒绝了剪贴板写入')
}

/**
 * 一键复制订阅链接：路径里没有参数直接复制；
 * 有 `:param` 时弹窗收集参数，填全后才能复制。
 */
export function SubscribeButton({ route }: { route: RouteInfo }) {
  const params = useMemo(() => paramNames(route.path), [route.path])
  const [open, setOpen] = useState(false)
  const [values, setValues] = useState<Record<string, string>>({})
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 本次弹窗里从剪贴板自动填入的参数名（用于给个提示） */
  const [autofilled, setAutofilled] = useState<string | null>(null)
  const [check, setCheck] = useState<UidCheck>({ kind: 'idle' })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current)
  }, [])

  const flashCopied = () => {
    setCopied(true)
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1500)
  }

  const copy = async (url: string): Promise<boolean> => {
    try {
      await copyText(url)
      setError(null)
      flashCopied()
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    }
  }

  /**
   * 关闭弹窗时清空输入：参数里可能含 uid 这类标识，没有留着的必要，
   * 也避免下次打开看到上一次的旧值误以为剪贴板已识别。
   */
  const closeDialog = () => {
    setOpen(false)
    setValues({})
    setAutofilled(null)
    setError(null)
    setCheck({ kind: 'idle' })
  }

  /** 按 uid 查用户名：确认 ID 填对、也确实存在 */
  const checkUid = async (param: string) => {
    const uid = (values[param] ?? '').trim()
    if (uid === '') return
    setCheck({ kind: 'loading' })
    try {
      const response = await fetch(`${BILI_USER_API_PATH}?uid=${encodeURIComponent(uid)}`)
      const data = (await response.json()) as BiliUserLookup
      // 等待期间用户可能又改了 uid，结果对不上就不采用
      if ((values[param] ?? '').trim() !== uid) return
      if (data.ok) {
        setCheck({ kind: 'ok', name: data.name, ...(data.follower === undefined ? {} : { follower: data.follower }) })
      } else {
        setCheck({ kind: 'error', message: data.error })
      }
    } catch (cause) {
      setCheck({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) })
    }
  }

  const onClick = async () => {
    if (params.length === 0) {
      await copy(buildSubscribeUrl(route.subscribePath, {}))
      return
    }
    setError(null)
    setAutofilled(null)
    setOpen(true)

    // 常见姿势：从 bilibili 复制空间链接，直接粘贴的话还得手删 spm 参数，
    // 这里读一次剪贴板把 uid 抠出来（仅在字段为空时填，不覆盖用户输入）。
    const target = params.find((name) => UID_PARAMS.has(name))
    if (target === undefined || (values[target] ?? '').trim() !== '') return

    const text = await readClipboardText()
    const uid = text === null ? null : extractUid(text)
    if (uid === null) return
    setValues((prev) => ({ ...prev, [target]: uid }))
    setAutofilled(target)
  }

  const ready = params.every((name) => (values[name] ?? '').trim() !== '')

  return (
    <div className="flex flex-col items-start gap-1">
      <Button size="sm" variant="outline" onClick={() => void onClick()}>
        {copied ? '已复制' : '复制链接'}
      </Button>
      {error !== null && <span className="text-xs text-destructive">{error}</span>}

      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : closeDialog())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>填写路径参数</DialogTitle>
            <DialogDescription>
              <code className="font-mono">{route.name}</code> 的订阅链接需要这些参数。
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3">
            {params.map((name) => {
              const id = `subscribe-param-${route.name}-${name}`
              const checkable = UID_PARAMS.has(name)
              const follower = check.kind === 'ok' ? formatFollower(check.follower) : null
              return (
                <div key={name} className="grid gap-1.5">
                  <Label htmlFor={id}>{name}</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id={id}
                      className="flex-1"
                      value={values[name] ?? ''}
                      placeholder={`例如 ${name === 'uid' ? '206214' : name}`}
                      onChange={(event) => {
                        if (autofilled === name) setAutofilled(null)
                        if (check.kind !== 'idle') setCheck({ kind: 'idle' })
                        setValues((prev) => ({ ...prev, [name]: event.target.value }))
                      }}
                    />
                    {checkable && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={check.kind === 'loading' || (values[name] ?? '').trim() === ''}
                        onClick={() => void checkUid(name)}
                      >
                        {check.kind === 'loading' ? '校验中…' : '校验 ID'}
                      </Button>
                    )}
                  </div>
                  {autofilled === name && <p className="text-xs text-muted-foreground">已从剪贴板识别</p>}
                  {check.kind === 'ok' && (
                    <p className="text-xs text-primary">
                      ✓ {check.name}
                      {follower !== null && <span className="text-muted-foreground"> · {follower}</span>}
                    </p>
                  )}
                  {check.kind === 'error' && <p className="text-xs text-destructive">{check.message}</p>}
                </div>
              )
            })}
            <p className="break-all text-xs text-muted-foreground">
              将复制：{ready ? buildSubscribeUrl(route.subscribePath, values) : '（填写完整后显示）'}
            </p>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={closeDialog}>
              取消
            </Button>
            <Button
              disabled={!ready}
              onClick={async () => {
                if (await copy(buildSubscribeUrl(route.subscribePath, values))) closeDialog()
              }}
            >
              复制
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
