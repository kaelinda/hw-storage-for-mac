import childProcess from 'node:child_process'
import net from 'node:net'
import { connect, shares, smbAddress } from './shareConnection'

export type RemoteCheck = {
  state: 'direct' | 'offline' | 'unreachable' | 'ready'
  adapter: string
  message: string
}
export type RemoteMount = { address: string; adapter: string; path: string }

function privateHost(host: string) {
  if (net.isIPv4(host)) {
    const [a,b] = host.split('.').map(Number)
    return a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31 ||
      a === 100 && b >= 64 && b <= 127
  }
  return net.isIPv6(host) && /^f[cd][\da-f]{2}:/i.test(host) && !host.includes('%')
}

export function remoteAddress(input: string) {
  const { host, name } = smbAddress(input)
  if (!privateHost(host)) throw new Error('外网访问请填写家庭存储的内网 IP 或组网 IP，不能用公网地址或主机名。')
  const server = net.isIPv6(host) ? new URL('smb://[' + host + ']').hostname : host
  // Keep names readable while preserving round trips for literal %, # and ?.
  return 'smb://' + server + (name ? '/' + name.replace(/[%?#\s]/g, encodeURIComponent) : '')
}

export async function remoteSuggestions() {
  const addresses = new Set<string>()
  for (const item of await shares()) {
    try {
      if (!item.share) continue
      addresses.add(remoteAddress('smb://' + item.host + '/' + encodeURIComponent(item.share)))
    } catch { /* A hostname or a public IP isn't a remote connection preset. */ }
  }
  return [...addresses]
}

async function routeAdapter(host: string): Promise<string> {
  return new Promise(resolve => {
    const family = net.isIPv4(host) ? '-inet' : '-inet6'
    childProcess.execFile('/sbin/route', ['-n', 'get', family, host], { timeout: 3500 }, (err, output) => {
      if (err || /\b(REJECT|BLACKHOLE)\b/.test(output)) return resolve('')
      resolve(/^[ \t]*interface:[ \t]+([\w.-]+)\s*$/m.exec(output)?.[1] ?? '')
    })
  })
}

const tunnel = /^(?:utun|tun|tap|ipsec|ppp|wg)\d+$/

async function requireRoute(host: string, adapter: string) {
  if (!tunnel.test(adapter) || await routeAdapter(host) !== adapter) {
    throw new Error('回家网络已断开或发生变化，请在「外网访问」中重新连接。')
  }
}

// Only on an explicit check/connect, and only for the selected IP on a routed tunnel.
// No SMB commands, credentials, or file data are sent during this check.
function reachable(host: string) {
  return new Promise<boolean>(resolve => {
    const socket = net.createConnection({ host, port: 445 })
    const finish = (ok: boolean) => { socket.destroy(); resolve(ok) }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(5000, () => finish(false))
  })
}

export async function checkRemote(address: string, expectedAdapter?: string): Promise<RemoteCheck> {
  const { host } = smbAddress(remoteAddress(address))
  const adapter = await routeAdapter(host)
  if (!adapter) return { adapter, state: 'offline', message: '找不到通往设备的网络路径，请检查网络和家庭 VPN。' }
  if (!tunnel.test(adapter)) {
    return { adapter, state: 'direct', message: '该地址没有经过 VPN。在家时可直接用「连接设备」，在外请先接入家庭 VPN 或检查子网路由。' }
  }
  if (expectedAdapter !== undefined && expectedAdapter !== adapter) throw new Error('VPN 连接已改变，请重新检查。')
  const online = await reachable(host)
  await requireRoute(host, adapter)
  if (!online) return { adapter, state: 'unreachable', message: '流量已走隧道，但连不上 SMB 服务。请检查网关、设备 IP 和「网络邻居」共享设置。' }
  return { adapter, state: 'ready', message: '可以连接 SMB 服务。请确认当前 VPN 通往家中网络，再登录共享盘。' }
}

// Verify the same mount is still present. A disconnected /Volumes path may be reused.
export async function verifyRemote(mount: RemoteMount) {
  const { host, name } = smbAddress(mount.address)
  await requireRoute(host, mount.adapter)
  const found = (await shares()).find(item => item.path === mount.path)
  if (!found || remoteAddress('smb://' + found.host) !== remoteAddress('smb://' + host) ||
      (name && name.normalize().toLowerCase() !== found.share.normalize().toLowerCase())) {
    throw new Error('远程共享盘已断开或发生变化，请重新连接。')
  }
  return found
}

export async function mountRemote(input: string, expectedAdapter: string): Promise<RemoteMount> {
  const address = remoteAddress(input)
  const { host } = smbAddress(address)
  if (!expectedAdapter) throw new Error('请先检查 VPN 连接。')
  const status = await checkRemote(address, expectedAdapter)
  if (status.state !== 'ready') throw new Error(status.message)
  const path = await connect(address, () => requireRoute(host, status.adapter))
  const mount = { path, address, adapter: status.adapter }
  const actual = await verifyRemote(mount)
  // When the system share picker was used, pin its selection as well.
  mount.address = remoteAddress('smb://' + actual.host + '/' + encodeURIComponent(actual.share))
  return mount
}
