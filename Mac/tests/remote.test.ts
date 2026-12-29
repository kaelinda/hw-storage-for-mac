import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFile, stat, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import net from 'node:net'
import { checkRemote, mountRemote, remoteAddress, remoteSuggestions, verifyRemote } from '../electron/remote.ts'
import { Preference } from '../electron/preferences.ts'
import { defaultRedirect, loginConfig } from '../electron/huawei.ts'

const host = '192.168.10.16'
const address = 'smb://' + host + '/家庭共享'
const share = { path: '/Volumes/家庭共享', host, share: '家庭共享' }
function mockMac(t: TestContext) {
  const system = {
    route: 'utun6', event: 'connect', mounts: [] as (typeof share)[], mountCalls: 0,
    routes: [] as string[], checks: [] as { host:string; port:number }[], onProbe: () => {},
  }
  t.mock.method(childProcess,'execFile',(file: string,args: string[],...rest: any[]) => {
    const callback = rest.at(-1)
    if (file === '/sbin/route') {
      assert.deepEqual(args.slice(0,3),['-n','get', net.isIPv4(args[3]) ? '-inet' : '-inet6'])
      system.routes.push(args[3])
      return callback(null, '  route to: ip\n  interface: ' + system.route + '\n    flags: <UP,GATEWAY>\n')
    }
    assert.equal(file,'/usr/bin/osascript')
    if (args[0] === '-l') return callback(null, JSON.stringify(system.mounts))
    assert.equal(args[0],'-e')
    system.mountCalls++
    system.mounts.push({...share})
    callback(null,share.path + '/')
  })
  t.mock.method(net, 'createConnection', (opts: {host: string; port:number}) => {
    system.checks.push(opts)
    const socket = new EventEmitter() as net.Socket
    socket.setTimeout = (ms, cb) => {
      assert.equal(ms, 5000)
      if (cb) socket.once('timeout', cb)
      return socket
    }
    socket.destroy = () => socket
    queueMicrotask(() => { system.onProbe(); socket.emit(system.event) })
    return socket
  })
  return system
}

test('外网地址接受私网、组网地址和本地 IPv6，安全保留共享名', () => {
  for (const value of ['192.168.1.3','172.16.0.5','172.31.1.2','10.1.2.3','100.64.0.1','100.127.255.254']) {
    assert.equal(remoteAddress(value), 'smb://' + value)
  }
  assert.equal(remoteAddress('FD00:0:0:0:0:0:0:2'),'smb://[fd00::2]')
  assert.equal(remoteAddress('smb://[fc04::1]/共享盘'), 'smb://[fc04::1]/共享盘')
  const canonical = 'smb://' + host + '/全家%20相片%23%3F%25'
  assert.equal(remoteAddress(canonical), canonical)
  assert.equal(remoteAddress('SMB://' + host + '/全家 相片%23%3F%25/'), canonical)
})

test('拒绝公网、域名、凭据、回环、无效共享名，不访问系统和网络', async t => {
  const sys = mockMac(t)
  for (const value of [
    '', '127.0.0.1', '169.254.1.1','::1','[::ffff:8.8.8.8]','[fe80::1]','[fd00::1%en0]',
    'example.org', 'nas.local','172.32.1.1', '172.15.255.254', '192.169.1.1', '100.63.254.1',
    '100.128.0.1','203.0.113.5', 'smb://user:pw@' + host + '/share','smb://' + host + ':445',
    address + '?password=abc', address + '/..', host + '/%2f', '0x7f000001'
  ]) await assert.rejects(mountRemote(value,sys.route))
  assert.deepEqual(sys.routes,[])
  assert.deepEqual(sys.checks,[])
  assert.equal(sys.mountCalls,0)
})

test('导入已挂载共享过滤不适合外网的地址和重复项，不保留本地路径', async t => {
  const sys = mockMac(t)
  sys.mounts.push(share,share,{...share,share:'家庭 100%'},{...share,host:'example.com'},{...share,host:'8.8.8.8'})
  assert.deepEqual(await remoteSuggestions(), [address, 'smb://' + host + '/家庭%20100%25'])
  assert.equal(sys.routes.length,0)
})

test('即使共享已挂载，普通局域网也不能冒充 VPN，仅查本机路由', async t => {
  const sys = mockMac(t)
  sys.mounts.push(share)
  for (const adapter of ['en0', 'bridge0', 'lo0', 'utun', 'tun1fake']) {
    sys.route = adapter
    assert.equal((await checkRemote(address)).state,'direct')
    await assert.rejects(mountRemote(address,'utun6'),/没有经过 VPN/)
  }
  sys.route = ''
  assert.equal((await checkRemote(address)).state,'offline')
  assert.equal(sys.checks.length + sys.mountCalls,0)
})

test('只连用户指定设备的 SMB 服务，超时或拒绝均不会发起挂载', async t => {
  const sys = mockMac(t)
  for (const event of ['timeout','error']) {
    sys.event = event
    assert.equal((await checkRemote(address)).state,'unreachable')
    await assert.rejects(mountRemote(address,sys.route), /连不上 SMB/)
  }
  assert.ok(sys.checks.length === 4 && sys.checks.every(it => it.host === host && it.port === 445))
  assert.equal(sys.mountCalls,0)
})

test('隧道通畅后通过系统挂载并绑定选中的共享，后续复用已挂载卷', async t => {
  const sys = mockMac(t)
  const first = await mountRemote(host,sys.route)
  assert.deepEqual(first, { path:share.path, address, adapter:'utun6' })
  assert.equal(sys.mountCalls,1)
  assert.deepEqual(await mountRemote(address,sys.route),first)
  assert.equal(sys.mountCalls,1)
  await verifyRemote(first)
  sys.mounts[0].share = '其他共享'
  await assert.rejects(verifyRemote(first),/共享盘已断开/)
  sys.mounts[0] = {...share, host:'192.168.10.17'}
  await assert.rejects(verifyRemote(first),/共享盘已断开/)
  sys.mounts.length = 0
  await assert.rejects(verifyRemote(first),/共享盘已断开/)
  assert.ok(sys.routes.every(ip => ip === host))
})

test('连接过程中或连接后路由发生改变，停止访问', async t => {
  const sys = mockMac(t)
  assert.equal((await checkRemote(address)).state,'ready')
  sys.onProbe = () => { sys.route = 'en0' }
  await assert.rejects(mountRemote(address,sys.route),/发生变化/)
  assert.equal(sys.mountCalls,0)
  sys.onProbe = () => {}
  sys.route = 'ipsec0'
  const bound = await mountRemote(address,sys.route)
  sys.route = 'utun1'
  await assert.rejects(verifyRemote(bound),/发生变化/)
})

test('从检查到登录之间 VPN 接口改变时，阻止新的连接尝试', async t => {
  const sys = mockMac(t)
  const check = await checkRemote(address)
  assert.equal(check.state,'ready')
  sys.route = 'utun7'
  await assert.rejects(mountRemote(address,check.adapter), /已改变/)
  assert.equal(sys.checks.length,1)
  assert.equal(sys.mountCalls,0)
})

test('本地配置只保存公开字段，支持读取、替换与清除，错误输入不覆盖原配置', async t => {
  const work = await mkdtemp(join(tmpdir(),'hwstorage-settings-'))
  t.after(()=>rm(work,{recursive:true,force:true}))
  const configPath = join(work,'huawei.json')
  const saved = new Preference(configPath,loginConfig)
  assert.equal(await saved.get(),null)
  const config = {clientId:'1234567',redirectUri:defaultRedirect}
  const data = {...config, secret:'ignore', token:'ignore'}
  await saved.set(data)
  assert.equal((await stat(configPath)).mode & 0o777,0o600)
  assert.deepEqual(JSON.parse(await readFile(configPath,'utf8')),config)
  await saved.set(null)
  assert.equal(await saved.get(),null)
  const remote = new Preference(join(work,'remote.json'), remoteAddress)
  await remote.set(address)
  await assert.rejects(remote.set('smb://user:secret@' + host))
  assert.equal(await remote.get(),address)
  await remote.set(host)
  assert.equal(await remote.get(),'smb://' + host)
  await writeFile(configPath,'not valid')
  await assert.rejects(saved.get(),/重新填写/)
  await saved.set(config)
  assert.deepEqual(await saved.get(),config)
})
