import { createHash, randomBytes } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import { createLocalJWKSet, jwtVerify } from 'jose'

export type LoginConfig = { clientId: string; redirectUri: string }
export type Identity = { name: string; expiresAt: number }
export const defaultRedirect = 'http://127.0.0.1:47816/oauth/huawei'

// The renderer cannot choose the provider or receive authorization codes or tokens.
const provider = 'https://oauth-login.cloud.huawei.com/oauth2/v3'
const issuer = 'https://accounts.huawei.com'

export function loginConfig(input: LoginConfig): LoginConfig {
  const clientId = typeof input?.clientId === 'string' ? input.clientId.trim() : ''
  if (!/^[0-9]{1,32}$/.test(clientId)) throw new Error('请填写此应用的数字 Client ID。')
  return { clientId, redirectUri: callbackAddress(input.redirectUri) }
}

export function callbackAddress(value: string): string {
  const redirectUri = typeof value === 'string' ? value.trim() : ''
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})(\/[A-Za-z0-9_\-./]+)$/.exec(redirectUri)
  if (!match || +match[1] < 1024 || +match[1] > 65535 || redirectUri.length > 255 ||
      match[2].split('/').slice(1).some(p => !p || p === '.' || p === '..')) {
    throw new Error('请使用本机回调地址，如 ' + defaultRedirect + '，并在华为后台登记相同的地址。')
  }
  return redirectUri
}

function reply(res: ServerResponse, status: number, title: string) {
  const nonce = randomBytes(16).toString('hex')
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', Connection: 'close',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'"
  })
  // Some Huawei authorization errors arrive in the fragment, which HTTP never sends.
  res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>HWStorage</title>
    <style nonce="${nonce}">body{font:16px/1.7 system-ui;color:#34445c;text-align:center;margin:20vh auto}b{color:#1269dc}</style>
    <b>HWStorage</b><p>${title}</p><script nonce="${nonce}">
    const p = new URLSearchParams(location.hash.slice(1))
    history.replaceState(null, '', location.pathname)
    if (p.has('error') && p.has('state')) {
      location.replace(location.pathname + '?' + new URLSearchParams({error:p.get('error'),state:p.get('state')}))
    } else if (p.has('error')) document.querySelector('p').textContent = '授权未完成，请回到 HWStorage 取消本次登录。'
    </script></html>`)
}

function browserCode(url: URL, state: string, open: () => Promise<void>, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
      if (req.method !== 'GET' || req.headers.host !== url.host || req.url?.split('?')[0] !== url.pathname) {
        return reply(res, 404, '请从 HWStorage 发起登录。')
      }
      const params = new URLSearchParams(req.url.slice(url.pathname.length))
      if (done || params.getAll('state').length !== 1 || params.get('state') !== state) {
        return reply(res, 400, '未匹配到这次登录。请回到 HWStorage 检查或重新登录。')
      }
      if (params.has('error')) {
        const denied = ['access_denied', '1107'].includes(params.get('error')!)
        reply(res, 200, '授权未完成。可以关闭此页面，返回 HWStorage。')
        return finish(new Error(denied ? '已取消华为帐号授权。' : '华为未完成授权，请检查 Client ID 和回调地址。'))
      }
      const code = params.get('code')
      if (!code || params.getAll('code').length !== 1) return reply(res, 400, '授权码无效，请回到 HWStorage 重试。')
      reply(res, 200, '已收到授权码，请回到 HWStorage 查看登录结果。')
      finish(code)
    })
    let done = false
    const abort = () => finish(new Error('登录已取消。'))
    function finish(value: string | Error) {
      if (done) return
      done = true
      signal.removeEventListener('abort', abort)
      server.close()
      if (value instanceof Error) { server.closeAllConnections(); reject(value) }
      else resolve(value)
    }
    signal.addEventListener('abort', abort, { once: true })
    server.on('error', () => finish(new Error('本机回调端口不可用。请关闭占用端口的程序，或更换并重新登记回调地址。')))
    server.listen(+url.port, '127.0.0.1', () => {
      if (done) { server.close(); return }
      open().catch(() => finish(new Error('无法打开默认浏览器，请检查系统设置。')))
    })
  })
}

async function request(url: string, signal: AbortSignal, body?: URLSearchParams) {
  try {
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET', body, redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
    })
    if (response.ok) return await response.json()
  } catch {
    throw new Error('无法连接华为帐号服务，请检查网络后重试。')
  }
  throw new Error(body ? '华为未接受授权码，请检查应用配置并重新登录。' : '暂时无法获取华为登录验证信息。')
}

async function exchange(code: string, config: LoginConfig, verifier: string, nonce: string, signal: AbortSignal): Promise<Identity> {
  const tokens = await request(provider + '/token', signal, new URLSearchParams({
    grant_type: 'authorization_code', code, client_id: config.clientId, redirect_uri: config.redirectUri,
    code_verifier: verifier
  }))
  if (typeof tokens?.id_token !== 'string') throw new Error('未收到华为身份凭证，请检查应用的帐号服务配置。')
  const keys = await request(provider + '/certs', signal)
  try {
    const { payload } = await jwtVerify(tokens.id_token, createLocalJWKSet(keys), {
      issuer, audience: config.clientId, algorithms: ['RS256', 'PS256'],
      requiredClaims: ['sub', 'exp', 'iat', 'nonce']
    })
    if (payload.nonce !== nonce || !payload.sub || payload.iat! > Date.now() / 1000 + 60 ||
        (payload.azp != null && payload.azp !== config.clientId) ||
        (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== config.clientId)) throw new Error()
    const name = [payload.display_name, payload.name].find((s): s is string => typeof s === 'string' && !!s.trim())
    return { name: name?.trim() || '华为用户', expiresAt: payload.exp! * 1000 }
  } catch {
    throw new Error('华为身份凭证验证失败，请检查系统时间和应用配置后重试。')
  }
}

export class HuaweiLogin {
  private pending?: AbortController
  private user: Identity | null = null
  constructor(private openBrowser: (url: string) => Promise<void>, private timeoutMs = 5 * 60 * 1000) {}
  get identity() {
    if (this.user && this.user.expiresAt <= Date.now()) this.user = null
    return this.user
  }
  signOut() {
    this.pending?.abort()
    this.user = null
  }
  async signIn(input: LoginConfig) {
    if (this.pending) throw new Error('已有登录正在进行，请先完成或取消。')
    const config = loginConfig(input)
    const controller = this.pending = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(this.timeoutMs)])
    const verifier = randomBytes(32).toString('base64url')
    const state = randomBytes(32).toString('hex')
    const nonce = randomBytes(32).toString('hex')
    const params = new URLSearchParams({
      response_type: 'code', client_id: config.clientId, redirect_uri: config.redirectUri,
      scope: 'openid profile', state, nonce, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier, 'ascii').digest('base64url')
    })
    try {
      const code = await browserCode(new URL(config.redirectUri), state,
        () => this.openBrowser(provider + '/authorize?' + params), signal)
      signal.throwIfAborted()
      const identity = await exchange(code, config, verifier, nonce, signal)
      signal.throwIfAborted()
      return this.user = identity
    } catch (err) {
      if (controller.signal.aborted) return null
      if (signal.aborted) throw new Error('登录已超时，请重新登录。')
      throw err
    } finally {
      this.pending = undefined
    }
  }
}
