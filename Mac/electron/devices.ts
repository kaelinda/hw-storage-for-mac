import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { location, within, type Location } from './files'
import { Preference } from './preferences'
import { checkRemote, mountRemote, remoteAddress, verifyRemote, type RemoteMount } from './remote'
import { connect, shares, smbAddress } from './shareConnection'
import { contains } from './transfers'

export type Device = {
  id: string
  name: string
  mode: 'local' | 'lan' | 'vpn'
  address: string
  parts: string[]
}
export type Root = { device: Device; info: Location; mount?: string; remote?: RemoteMount }
export type Recent = { devices: Device[]; automatic?: string }
export type Ref = { device: Device; parts: string[] } | { path: string }
type Share = Awaited<ReturnType<typeof shares>>[number]

function make(mode: Device['mode'], address: string, parts: string[] = []): Device {
  if (mode === 'local') {
    if (!isAbsolute(address) || parts.length) throw new Error('本地文件夹路径无效。')
  } else {
    if (mode !== 'lan' && mode !== 'vpn') throw new Error('设备类型无效。')
    address = mode === 'vpn' ? remoteAddress(address) : smbAddress(address).url
    if (!smbAddress(address).name) throw new Error('请选择具体的共享文件夹。')
  }
  const id = createHash('sha256')
    .update(JSON.stringify([mode, address, parts]))
    .digest('hex')
  const name = parts.at(-1) || (mode === 'local' ? basename(address) : smbAddress(address).name) || 'Mac'
  return { id, name, mode, address, parts }
}

function match(share: Share, address: string) {
  const { host, name } = smbAddress(address)
  return (
    share.host.toLowerCase() === host && share.share.normalize().toLowerCase() === name.normalize().toLowerCase()
  )
}

function validate(value: Device) {
  const result = make(value.mode, value.address, value.parts)
  if (result.id !== value.id) throw new Error('设备记录已失效，请重新选择。')
  return result
}

export class Devices {
  private pref: Preference<Recent>
  constructor(dir: string) {
    this.pref = new Preference<Recent>(join(dir, 'devices.json'), (data) => {
      const devices = data.devices.map(validate)
      return { devices, automatic: devices.find((d) => d.id === data.automatic)?.id }
    })
  }
  async read(): Promise<Recent> {
    return (await this.pref.get()) ?? { devices: [] }
  }
  async remember(value: Device) {
    const data = await this.read()
    data.devices = [value, ...data.devices.filter((device) => device.id !== value.id)]
    await this.pref.set(data)
  }
  async find(id: string) {
    const device = (await this.read()).devices.find((device) => device.id === id)
    if (!device) throw new Error('请重新选择设备。')
    return device
  }
  async forget(id: string) {
    const data = await this.read()
    data.devices = data.devices.filter((device) => device.id !== id)
    return (await this.pref.set(data))!
  }
  async automatic(id: string | null) {
    const data = await this.read()
    data.automatic = id ?? undefined
    return (await this.pref.set(data))!
  }
}

function containingShare(path: string, mounts: Share[]) {
  return mounts.filter((m) => contains(m.path, path)).sort((a, b) => b.path.length - a.path.length)[0]
}

function mountAddress(mount: Share) {
  return 'smb://' + mount.host + '/' + encodeURIComponent(mount.share)
}

// Finder selections can live on a second network volume. Pin that volume as well.
export async function externalRefs(paths: string[], current?: Root): Promise<Ref[]> {
  const mounts = await shares()
  return Promise.all(
    paths.map(async (item): Promise<Ref> => {
      if (!item || !isAbsolute(item) || (await lstat(item)).isSymbolicLink()) {
        throw new Error('请直接选择原文件或文件夹。')
      }
      const path = await realpath(item)
      const mount = containingShare(path, mounts)
      if (!mount) return { path }
      const mode = current?.remote && current.mount === mount.path ? 'vpn' : 'lan'
      const rest = relative(mount.path, path)
      return { device: make(mode, mountAddress(mount)), parts: rest ? rest.split(sep) : [] }
    })
  )
}

export async function identify(path: string, network = false, remote?: RemoteMount): Promise<Root> {
  const info = await location(path, network)
  const mount = containingShare(info.path, await shares())
  if (!mount) {
    if (network || remote) throw new Error('共享盘已断开，请重新连接。')
    const device = make('local', info.path)
    return { info: { ...info, id: device.id }, device }
  }
  if (remote && (!match(mount, remote.address) || remote.path !== mount.path))
    throw new Error('远程共享盘已变化。')
  const address = mountAddress(mount)
  const rest = relative(mount.path, info.path)
  const device = make(remote ? 'vpn' : 'lan', address, rest ? rest.split(sep) : [])
  return { device, mount: mount.path, remote, info: { ...info, network: true, remote: !!remote, id: device.id } }
}

export async function checked(root: Root) {
  if (root.remote) await verifyRemote(root.remote)
  else if (root.mount && !(await shares()).some((m) => m.path === root.mount && match(m, root.device.address))) {
    throw new Error('已断开或挂载位置已被其他共享盘使用，请重新连接。')
  }
  if (!(await lstat(root.info.path)).isDirectory() || (await realpath(root.info.path)) !== root.info.path) {
    throw new Error('文件夹位置已变化，请重新连接。')
  }
  return root.info.path
}

// Automatic recovery first reuses the exact same share. VPN bookmarks never fall back to a direct connection.
export async function openDevice(value: Device, allowMount: boolean): Promise<Root> {
  const device = validate(value)
  let path = device.address
  let remote: RemoteMount | undefined
  if (device.mode !== 'local') {
    const mounted = (await shares()).find((m) => match(m, device.address))
    if (!mounted && !allowMount) throw new Error('共享盘已断开，请重新连接。')
    if (device.mode === 'vpn') {
      const status = await checkRemote(device.address)
      if (status.state !== 'ready') throw new Error(status.message)
      remote = mounted
        ? { path: mounted.path, address: device.address, adapter: status.adapter }
        : await mountRemote(device.address, status.adapter)
      await verifyRemote(remote)
      path = remote.path
    } else path = mounted?.path ?? (await connect(device.address))
    path = await within(path, device.parts)
  }
  const root = await identify(path, device.mode !== 'local', remote)
  if (root.device.id !== device.id) throw new Error('设备与保存的连接不一致，请重新选择。')
  return root
}

export function refAt(root: Root, parts: string[]): Ref {
  return { device: root.device, parts }
}

export async function resolveRef(ref: Ref, current?: Root): Promise<string> {
  if ('path' in ref) {
    if (
      !isAbsolute(ref.path) ||
      (await lstat(ref.path)).isSymbolicLink() ||
      (await realpath(ref.path)) !== ref.path
    ) {
      throw new Error('文件路径已变化，请重新选择。')
    }
    return ref.path
  }
  const root = current?.device.id === ref.device.id ? current : await openDevice(ref.device, false)
  return within(await checked(root), ref.parts)
}
