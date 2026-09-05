/** 所有可映射到 HTTP 状态的业务错误基类 */
export class FeedhubError extends Error {
  readonly status: number
  readonly code: string
  readonly extra?: Record<string, unknown>

  constructor(message: string, status: number, code: string, extra?: Record<string, unknown>) {
    super(message)
    this.name = new.target.name
    this.status = status
    this.code = code
    this.extra = extra
  }
}

export class AuthError extends FeedhubError {
  constructor() {
    // 不区分 key 缺失与不匹配，避免探测
    super('unauthorized', 403, 'auth')
  }
}

export class RouteNotFound extends FeedhubError {
  constructor(pathname: string) {
    super(`no route matches ${pathname}`, 404, 'route_not_found')
  }
}

export class UpstreamError extends FeedhubError {
  constructor(message: string) {
    super(message, 502, 'upstream_error')
  }
}

export class UpstreamRateLimited extends FeedhubError {
  constructor(message: string) {
    super(message, 429, 'upstream_rate_limited')
  }
}

export class CredentialError extends FeedhubError {
  constructor(message: string, reason: 'expired' | 'missing') {
    super(message, 503, 'credential_error', { [`cred_${reason}`]: true })
  }
}

export class RenderUnavailable extends FeedhubError {
  constructor() {
    super(
      'route requires a render backend, but none is configured (set RENDERER_ENDPOINT or bind Browser Rendering)',
      503,
      'render_unavailable',
    )
  }
}
