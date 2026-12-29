import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer, type AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose'
import { defaultRedirect, HuaweiLogin, loginConfig } from '../electron/huawei.ts'

const clientId = '123456789'
const realFetch = globalThis.fetch
const provider = 'https://oauth-login.cloud.huawei.com/oauth2/v3'
const issuer = 'https://accounts.huawei.com'
const signing = generateKeyPair('RS256')

async function availablePort() {
  const server = createServer()
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  await new Promise<void>(resolve => server.close(() => resolve()))
  return 'http://127.0.0.1:' + port + '/oauth/huawei'
}

async function pending(t: TestContext) {
  const redirectUri = await availablePort()
  const config = { clientId, redirectUri }
  const browser = Promise.withResolvers<URL>()
  const login = new HuaweiLogin(async url => browser.resolve(new URL(url)))
  t.after(() => login.signOut())
  const identity = login.signIn(config)
  const url = await browser.promise
  const params = url.searchParams
  const callback = (query: string) => realFetch(redirectUri + '?' + query)
  const authorize = () => callback('code=single%2Buse%26code&state=' + params.get('state'))
  return { identity, login, url, params, config, callback, authorize }
}

async function providerMock(t: TestContext, nonce: string, overrides: JWTPayload = {}, wrongKey = false) {
  const key = await signing
  const publicKey = await exportJWK(key.publicKey)
  const now = Math.floor(Date.now()/1000)
  const token = await new SignJWT({
    iss: issuer, sub: 'private-subject', aud: clientId, exp: now + 3600, iat: now,
    nonce, display_name: '李小明', ...overrides,
  }).setProtectedHeader({ alg: 'RS256', kid: 'local' })
    .sign(wrongKey ? (await generateKeyPair('RS256')).privateKey : key.privateKey)
  const calls: [string, RequestInit][] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push([url, init])
    if (url === provider + '/token') return Response.json({id_token: token, access_token:'private-access-token'})
    if (url === provider + '/certs') return Response.json({ keys: [{...publicKey, alg:'RS256', use: 'sig', kid:'local'}] })
    throw new Error('Unexpected provider call')
  })
  return { calls, expiresAt: (now + 3600) * 1000 }
}

test('只允许数字 Client ID 和固定在 127.0.0.1 的合法回调，无凭据和额外参数', () => {
  assert.deepEqual(loginConfig({clientId:' 123 ',redirectUri:defaultRedirect}), {clientId:'123',redirectUri:defaultRedirect})
  assert.throws(()=>loginConfig({clientId:'secret:hello',redirectUri:defaultRedirect}), /Client ID/)
  for (const address of [
    'https://example.com/cb','http://0.0.0.0:47816/cb','http://127.0.0.1.example.org:2156/cb',
    'http://127.0.0.1:99999/cb','http://127.0.0.1:80/cb','http://127.0.0.1:2000/a/../cb',
    defaultRedirect + '?secret=abc',defaultRedirect + '#abc',defaultRedirect + '/', defaultRedirect + '\nnext'
  ]) assert.throws(()=>loginConfig({clientId, redirectUri:address}),/回调/)
})

test('真实回环监听与 S256 授权，核验签名后只提供有效期和昵称，退出后清空', async t => {
  const flow = await pending(t)
  assert.equal(flow.url.origin + flow.url.pathname, provider + '/authorize')
  const params = flow.params
  assert.equal(params.get('client_id'),clientId)
  assert.equal(params.get('redirect_uri'),flow.config.redirectUri)
  assert.equal(params.get('response_type'),'code')
  assert.equal(params.get('scope'),'openid profile')
  assert.equal(params.get('code_challenge_method'),'S256')
  assert.match(params.get('state')!,/^[0-9a-zA-Z]{32,100}$/)
  assert.ok(params.get('nonce') && params.get('nonce') !== params.get('state'))
  assert.ok(!params.has('client_secret') && !params.has('code_verifier'))
  const { calls, expiresAt } = await providerMock(t,params.get('nonce')!)
  assert.equal((await flow.callback('state=other&code=wrong')).status,400)
  assert.equal((await flow.callback('state=' + params.get('state') + '&state=x&code=y')).status,400)
  assert.equal((await flow.callback('state=' + params.get('state') + '&code=a&code=b')).status,400)
  assert.equal((await realFetch(flow.config.redirectUri + '/wrong?code=x')).status,404)
  assert.equal((await realFetch(flow.config.redirectUri,{method:'POST'})).status,404)
  assert.equal(calls.length,0)
  assert.equal(flow.login.identity,null)
  const response = await flow.authorize()
  assert.equal(response.status,200)
  assert.equal(response.headers.get('cache-control'),'no-store')
  assert.ok(!(await response.text()).includes('single'))
  assert.deepEqual(await flow.identity, {name:'李小明',expiresAt})
  assert.deepEqual(flow.login.identity,{name:'李小明',expiresAt})
  await assert.rejects(flow.authorize())
  assert.deepEqual(calls.map(([url,o]) => [url,o.method,o.redirect]),[[provider+'/token','POST','error'],[provider+'/certs','GET','error']])
  const body = calls[0][1].body as URLSearchParams
  const verifier = body.get('code_verifier')!
  assert.equal(createHash('sha256').update(verifier).digest('base64url'),params.get('code_challenge'))
  assert.match(verifier,/^[A-Za-z0-9_-]{43,128}$/)
  assert.deepEqual(Object.fromEntries(body), {
    grant_type:'authorization_code',code:'single+use&code',client_id:clientId,code_verifier:verifier,redirect_uri:flow.config.redirectUri
  })
  flow.login.signOut()
  assert.equal(flow.login.identity,null)
})

test('拒绝错误签名、签发方、应用、随机数及过期身份', async t => {
  for (const change of [{iss:'https://invalid.example'}, {aud:'another'}, {nonce:'wrong'}, {azp:'wrong'},
    {sub:''}, {exp: 1000}, {iat: Math.floor(Date.now()/1000) + 3600}, {aud:[clientId,'another']}, {}]) {
    await t.test(Object.keys(change)[0] || '其他签名密钥', async child => {
      const flow = await pending(child)
      await providerMock(child,flow.params.get('nonce')!,change,!Object.keys(change).length)
      const result = assert.rejects(flow.identity, /凭证验证失败/)
      await flow.authorize()
      await result
      assert.equal(flow.login.identity,null)
    })
  }
})

test('同一时间只允许一次登录，主动取消后旧回调失效', async t => {
  const f = await pending(t)
  await assert.rejects(f.login.signIn(f.config), /已有登录/)
  f.login.signOut()
  assert.equal(await f.identity,null)
  await assert.rejects(f.authorize())
  const next = await pending(t)
  assert.notEqual(next.params.get('state'),f.params.get('state'))
  assert.notEqual(next.params.get('code_challenge'),f.params.get('code_challenge'))
  const result = assert.rejects(next.identity,/取消华为帐号授权/)
  assert.equal((await next.callback('error=1107&state=' + next.params.get('state'))).status,200)
  await result
})

test('登录超时、浏览器启动失败及端口占用均可重试，不请求令牌', async t => {
  const f = await pending(t)
  const failure = new HuaweiLogin(async () => { throw new Error('browser error') })
  await assert.rejects(failure.signIn(f.config), /端口不可用/)
  f.login.signOut()
  await f.identity
  await assert.rejects(failure.signIn(f.config), /默认浏览器/)
  const timeout = new HuaweiLogin(async () => {}, 50)
  await assert.rejects(timeout.signIn(f.config), /超时/)
  await assert.rejects(f.authorize())
})

test('换取凭证期间取消，不接受迟到的结果', async t => {
  const f = await pending(t)
  const tokenFetch = Promise.withResolvers<void>()
  t.mock.method(globalThis, 'fetch', (_url: string, opts: RequestInit) => new Promise((_resolve, reject) => {
    opts.signal!.addEventListener('abort', () => reject(new Error('aborted')))
    tokenFetch.resolve()
  }))
  await f.authorize()
  await tokenFetch.promise
  f.login.signOut()
  assert.equal(await f.identity,null)
  assert.equal(f.login.identity,null)
})

test('错误响应不向界面回显授权码、令牌或服务端原文', async t => {
  const f = await pending(t)
  t.mock.method(globalThis,'fetch', async ()=> new Response('private-token', {status:400}))
  const rejected = assert.rejects(f.identity, (err: Error) => /未接受授权码/.test(err.message) && !err.message.includes('private-token'))
  await f.authorize()
  await rejected
})

test('身份到期后需重新登录', async t => {
  const f = await pending(t)
  const { expiresAt } = await providerMock(t,f.params.get('nonce')!)
  await f.authorize()
  await f.identity
  assert.ok(f.login.identity)
  t.mock.method(Date,'now',()=>expiresAt)
  assert.equal(f.login.identity,null)
})

test('在浏览器打开前立即取消，端口会释放', async () => {
  const config = {clientId, redirectUri:await availablePort()}
  let opened = false
  const login = new HuaweiLogin(async () => { opened = true })
  const result = login.signIn(config)
  login.signOut()
  assert.equal(await result,null)
  await new Promise(resolve=>setImmediate(resolve))
  await assert.rejects(realFetch(config.redirectUri))
  assert.equal(opened,false)
})
