import http from 'node:http'

/**
 * 固定 IP 转发服务（跑在你自己的服务器上，零依赖）。
 *
 * 协议（与 tiny-feedhub 的 src/proxy/upstream.ts 对应）：
 *   POST /fetch
 *   headers: { authorization: Bearer <PROXY_TOKEN>, content-type: application/json }
 *   body: { url, method?, headers?, body? }
 *   → 原样透传上游的 status / content-type / body
 *   GET /health → {"status":"ok"}
 *
 * 为什么不是 squid 等正向代理：Cloudflare Workers 的 fetch 不支持 CONNECT /
 * 自定义 dispatcher，走不了标准正向代理，故用「目标 URL 放 body」的形态。
 */

const PORT = Number(process.env.PORT ?? 8788)
const TOKEN = process.env.PROXY_TOKEN ?? ''
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 30_000)
const ALLOW_HOSTS = (process.env.ALLOW_HOSTS ?? '')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter((h) => h !== '')

const log = (msg, extra = {}) =>
  console.log(JSON.stringify({ level: 'info', time: new Date().toISOString(), msg, ...extra }))

const isAllowed = (url) =>
  ALLOW_HOSTS.length === 0 ||
  ALLOW_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)

  if (u.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        status: 'ok',
        auth: TOKEN !== '',
        allowHosts: ALLOW_HOSTS.length === 0 ? 'all' : ALLOW_HOSTS,
      }),
    )
    return
  }

  if (u.pathname !== '/fetch' || req.method !== 'POST') {
    res.writeHead(404).end('not found')
    return
  }

  if (TOKEN !== '' && req.headers.authorization !== `Bearer ${TOKEN}`) {
    log('unauthorized')
    res.writeHead(401).end('unauthorized')
    return
  }

  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 1024 * 1024) {
      res.writeHead(413).end('payload too large')
      req.destroy()
      return
    }
  }

  let payload
  try {
    payload = JSON.parse(raw)
  } catch {
    res.writeHead(400).end('invalid json')
    return
  }

  if (payload?.url === undefined) {
    res.writeHead(400).end('missing url')
    return
  }

  let target
  try {
    target = new URL(payload.url)
  } catch {
    res.writeHead(400).end('invalid url')
    return
  }

  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    res.writeHead(400).end('unsupported protocol')
    return
  }

  if (!isAllowed(target)) {
    log('host not allowed', { host: target.hostname })
    res.writeHead(403).end(`host not allowed: ${target.hostname}`)
    return
  }

  const startedAt = Date.now()
  try {
    const upstream = await fetch(target, {
      method: payload.method ?? 'GET',
      headers: payload.headers ?? {},
      ...(payload.body === undefined ? {} : { body: payload.body }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'follow',
    })

    const body = Buffer.from(await upstream.arrayBuffer())

    // 只透传内容相关头：不泄漏上游的 set-cookie / 缓存策略给调用方
    const passHeaders = {}
    const contentType = upstream.headers.get('content-type')
    if (contentType !== null) passHeaders['content-type'] = contentType
    const etag = upstream.headers.get('etag')
    if (etag !== null) passHeaders.etag = etag

    res.writeHead(upstream.status, passHeaders)
    res.end(body)
    log('fetch ok', { url: payload.url, status: upstream.status, ms: Date.now() - startedAt })
  } catch (error) {
    log('fetch failed', { url: payload.url, error: String(error), ms: Date.now() - startedAt })
    res.writeHead(502, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: `upstream failed: ${String(error)}` }))
  }
})

server.listen(PORT, () =>
  log('listening', { port: PORT, auth: TOKEN !== '', allowHosts: ALLOW_HOSTS.length === 0 ? 'all' : ALLOW_HOSTS }),
)
