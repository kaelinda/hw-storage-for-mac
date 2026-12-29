// Only used by the window test. Keep all network and filesystem writes on this Mac.
const { clipboard, shell } = require('electron')
const childProcess = require('node:child_process')
const assert = require('node:assert/strict')
const net = require('node:net')
const { EventEmitter } = require('node:events')
const { generateKeyPairSync } = require('node:crypto')
const { SignJWT } = require('jose')

module.exports = function fixtures(share) {
  const fixture = { adapter: 'en0', host: '192.168.50.8', login: null, probes: 0, visible: false }
  clipboard.writeText = text => { fixture.copied = text }
  const exec = childProcess.execFile
  childProcess.execFile = (file, args, ...rest) => {
    const cb = rest.at(-1)
    if (file === '/usr/bin/osascript') {
      assert.equal(args[0],'-l','SMB mount forbidden during window test')
      const volumes = [{path: share, host: fixture.host, share: '家庭共享'}]
      return cb(null, JSON.stringify(fixture.visible ? volumes : []))
    }
    if (file === '/sbin/route') {
      assert.equal(args.at(-1),fixture.host)
      return cb(null, '  interface: ' + fixture.adapter + '\n')
    }
    return exec(file,args,...rest)
  }
  const connect = net.createConnection
  net.createConnection = (options, ...rest) => {
    if (options?.port !== 445) return connect(options, ...rest)
    assert.equal(options.host,fixture.host)
    fixture.probes++
    const socket = new EventEmitter()
    socket.destroy = socket.setTimeout = () => {}
    queueMicrotask(() => socket.emit('connect'))
    return socket
  }
  const service = 'https://oauth-login.cloud.huawei.com/oauth2/v3/'
  const { publicKey, privateKey } = generateKeyPairSync('rsa',{modulusLength:2048})
  const originalFetch = globalThis.fetch
  shell.openExternal = async link => {
    assert.ok(link.startsWith(service + 'authorize?'))
    fixture.login = new URL(link).searchParams
  }
  fixture.authorize = async () => {
    const target = fixture.login.get('redirect_uri')
    assert.equal(new URL(target).hostname,'127.0.0.1')
    const r = await originalFetch(target + '?state=' + fixture.login.get('state') + '&code=local-test')
    assert.equal(r.status,200)
    await r.text()
  }
  globalThis.fetch = async (url, opts) => {
    assert.ok(url.startsWith(service))
    if (url === service + 'certs') {
      return Response.json({ keys:[{...publicKey.export({format:'jwk'}),kid:'mock',alg:'RS256'}] })
    }
    assert.equal(url,service+'token')
    assert.equal(opts.body.get('code'), 'local-test')
    const id_token = await new SignJWT({ nonce: fixture.login.get('nonce'), display_name:'测试用户' })
      .setProtectedHeader({alg:'RS256',kid:'mock'}).setIssuer('https://accounts.huawei.com')
      .setAudience(fixture.login.get('client_id')).setSubject('local-only')
      .setIssuedAt().setExpirationTime('5m').sign(privateKey)
    return Response.json({ id_token })
  }
  fixture.redirect = async () => {
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    await new Promise(resolve => server.close(resolve))
    return 'http://127.0.0.1:' + port + '/oauth/huawei'
  }
  return fixture
}
