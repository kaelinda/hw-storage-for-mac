import childProcess from 'node:child_process'
import { isIP } from 'node:net'

type Share = { path: string; host: string; share: string }

const listScript = `
ObjC.import('Foundation')
function run() {
  const key = $.NSURLVolumeURLForRemountingKey
  const volumes = $.NSFileManager.defaultManager.mountedVolumeURLsIncludingResourceValuesForKeysOptions(
    [key], $.NSVolumeEnumerationSkipHiddenVolumes
  )
  const result = []
  for (const local of ObjC.unwrap(volumes)) {
    const remote = Ref()
    if (!local.getResourceValueForKeyError(remote, key, null)) continue
    const source = remote[0]
    if (source && ObjC.unwrap(source.scheme) === 'smb') {
      result.push({ path: local.path.js, host: source.host.js, share: source.lastPathComponent.js })
    }
  }
  return JSON.stringify(result)
}`

const mountScript = `
on run argv
  try
    set mountedDisk to mount volume (item 1 of argv)
    return POSIX path of mountedDisk
  on error number errorCode
    return errorCode as text
  end try
end run`

function runScript(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    childProcess.execFile('/usr/bin/osascript', args, (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout.replace(/\r?\n$/, ''))
    })
  })
}

export async function shares(): Promise<Share[]> {
  try {
    return JSON.parse(await runScript(['-l', 'JavaScript', '-e', listScript]))
  } catch {
    throw new Error('无法读取已挂载的共享文件夹，请在访达中检查连接。')
  }
}

export async function mountedShares(): Promise<string[]> {
  return (await shares()).map(item => item.path)
}

export function smbAddress(address: string) {
  const invalid = new Error('请输入设备 IP、主机名或 smb://主机/共享名。')
  if (typeof address !== 'string') throw invalid
  const text = address.trim().replace(/^smb:\/\//i, '')
  const [server, share = '', ...rest] = text.split('/')
  if (server.includes('@')) throw new Error('请在系统登录窗口中输入账号和密码，不要写进地址。')
  if (rest.length > 1 || (rest.length && (!share || rest[0]))) throw invalid
  const host = server.replace(/^\[(.+)\]$/, '$1').toLowerCase()
  const ip = isIP(host)
  if (host !== server.toLowerCase() && ip !== 6) throw invalid
  const dnsLabel = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/
  if (!ip && (/^[\d.]+$/.test(host) || !host.split('.').every(label => dnsLabel.test(label)))) throw invalid
  let name: string
  try {
    name = decodeURIComponent(share)
  } catch {
    throw invalid
  }
  if (/[?#]/.test(share) || /[\x00-\x1f/\\]/.test(name) || name === '.' || name === '..') throw invalid
  const url = 'smb://' + (ip === 6 ? '[' + host + ']' : host) + (name ? '/' + encodeURIComponent(name) : '')
  return { host, name, url }
}

export async function connect(address: string, beforeMount?: () => Promise<void>): Promise<string> {
  const { host, name, url } = smbAddress(address)
  // A server alone must leave the choice of share to macOS.
  if (name) {
    const existing = (await shares()).find(item =>
      item.host.toLowerCase() === host && item.share.normalize().toLowerCase() === name.normalize().toLowerCase(),
    )
    if (existing) return existing.path
  }

  await beforeMount?.()
  let result: string
  try {
    result = await runScript(['-e', mountScript, url])
  } catch {
    throw new Error('无法打开系统登录窗口，请在访达中连接后重试。')
  }
  if (result.startsWith('/') && result.length > 1) return result.replace(/\/$/, '')
  if (result === '-128' || result === '89') throw new Error('已取消连接。')
  if (result === '-5998' || result === '-6003') throw new Error('请在家庭存储的「网络邻居」中开启文件夹共享。')
  throw new Error('连接失败，请检查网络、设备地址和共享账号。')
}
