import { useEffect, useMemo, useRef, useState } from 'react'
import type { RouteInfo } from './types'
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

  const onClick = async () => {
    if (params.length === 0) {
      await copy(buildSubscribeUrl(route.subscribePath, {}))
      return
    }
    setError(null)
    setOpen(true)
  }

  const ready = params.every((name) => (values[name] ?? '').trim() !== '')

  return (
    <div className="flex flex-col items-start gap-1">
      <Button size="sm" variant="outline" onClick={() => void onClick()}>
        {copied ? '已复制' : '复制链接'}
      </Button>
      {error !== null && <span className="text-xs text-destructive">{error}</span>}

      <Dialog open={open} onOpenChange={setOpen}>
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
              return (
                <div key={name} className="grid gap-1.5">
                  <Label htmlFor={id}>{name}</Label>
                  <Input
                    id={id}
                    value={values[name] ?? ''}
                    placeholder={`例如 ${name === 'uid' ? '206214' : name}`}
                    onChange={(event) => setValues((prev) => ({ ...prev, [name]: event.target.value }))}
                  />
                </div>
              )
            })}
            <p className="break-all text-xs text-muted-foreground">
              将复制：{ready ? buildSubscribeUrl(route.subscribePath, values) : '（填写完整后显示）'}
            </p>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button
              disabled={!ready}
              onClick={async () => {
                if (await copy(buildSubscribeUrl(route.subscribePath, values))) setOpen(false)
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
