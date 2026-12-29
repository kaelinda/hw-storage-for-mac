import { Devices, checked, openDevice, type Device, type Root } from './devices'
import type { Location } from './files'
import { friendly } from './queue'

export type SessionState = { info?: Location; issue: string; automatic?: string }

// A remount is always resolved by device address + share, never by a /Volumes name alone.
export class Session {
  private root?: Root
  private automatic?: string
  private issue = ''
  private connecting = false
  private attempted = false
  private checking = false
  constructor(
    readonly devices: Devices,
    private changed: (connected: boolean) => void
  ) {}
  get state(): SessionState {
    return { info: this.root?.info, issue: this.issue, automatic: this.automatic }
  }
  get active() {
    return this.issue ? undefined : this.root
  }
  current() {
    if (!this.active) throw new Error(this.issue || '请先连接设备或选择文件夹。')
    return this.active
  }
  async use(root: Root) {
    await this.devices.remember(root.device)
    this.setRoot(root)
    return root.info
  }
  private setRoot(root: Root) {
    this.root = root
    this.issue = ''
    this.attempted = false
    this.changed(true)
  }
  async choose(id: string, planTarget?: Device) {
    this.connecting = true
    try {
      const device = planTarget?.id === id ? planTarget : await this.devices.find(id)
      return await this.use(await openDevice(device, true))
    } finally {
      this.connecting = false
    }
  }
  async start() {
    this.automatic = (await this.devices.read()).automatic
    if (!this.automatic) return
    try {
      await this.choose(this.automatic)
    } catch (e) {
      this.issue = friendly(e)
      this.attempted = true
      this.changed(false)
    }
  }
  async forget(id: string) {
    const result = await this.devices.forget(id)
    if (this.automatic === id) this.automatic = undefined
    if (this.root?.device.id === id) this.root = undefined
    if (!this.root) this.issue = ''
    this.changed(false)
    return result
  }
  async auto(id: string | null) {
    const result = await this.devices.automatic(id)
    this.automatic = result.automatic
    this.attempted = false
    this.changed(false)
    return result
  }
  async poll() {
    if (this.checking || this.connecting) return
    const before = this.root
    if (!before && (!this.automatic || !this.issue)) return
    if (before && !before.info.network && !this.issue) return
    this.checking = true
    try {
      if (before && !this.issue) {
        try {
          await checked(before)
          return
        } catch (e) {
          if (before !== this.root) return
          this.issue = friendly(e)
          this.changed(false)
        }
      }
      const device = before?.device ?? (await this.devices.find(this.automatic!))
      const mount = this.automatic === device.id && !this.attempted
      this.attempted = true
      const next = await openDevice(device, mount)
      if (before === this.root && !this.connecting && (before || device.id === this.automatic)) this.setRoot(next)
    } catch {
      // Keep watching for an existing mount without repeatedly displaying system login dialogs.
    } finally {
      this.checking = false
    }
  }
}
