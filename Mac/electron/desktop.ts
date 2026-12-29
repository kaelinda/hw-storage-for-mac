import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron'
import type { Queue } from './queue'
import type { Session } from './session'

export type Destination = 'connect' | 'files' | 'jobs' | 'backup' | 'settings'
export function loginSettings() {
  const state = app.getLoginItemSettings()
  return { enabled: state.openAtLogin, approval: state.status === 'requires-approval', packaged: app.isPackaged }
}

export function setLogin(enabled: boolean) {
  if (!app.isPackaged) throw new Error('请在打包后的 HWStorage 中设置登录启动。')
  if (typeof enabled !== 'boolean') throw new Error('启动设置无效。')
  app.setLoginItemSettings({ openAtLogin: enabled })
  return loginSettings()
}

// A monochrome 2x template lets macOS handle the menu bar color and contrast.
function glyph() {
  const pixels = Buffer.alloc(36 * 36 * 4)
  for (const top of [4, 19]) {
    for (let y = 0; y < 13; y++)
      for (let x = 0; x < 32; x++) {
        if ((y === 0 || y === 12) && (x < 2 || x > 29)) continue
        const edge = x < 3 || x >= 29 || y < 3 || y >= 10
        const dot = x >= 22 && x < 26 && y >= 5 && y < 9
        if (edge || dot) pixels[((y + top) * 36 + x + 2) * 4 + 3] = 255
      }
  }
  const image = nativeImage.createFromBitmap(pixels, { width: 36, height: 36, scaleFactor: 2 })
  image.setTemplateImage(true)
  return image
}
export class Desktop {
  private tray = new Tray(glyph())
  private shown = ''
  constructor(
    private win: BrowserWindow,
    private queue: Queue,
    private session: Session
  ) {
    this.tray.on('click', () => this.openMenu())
    this.tray.on('right-click', () => this.openMenu())
    this.update()
  }
  show(view?: Destination) {
    if (this.win.isMinimized()) this.win.restore()
    this.win.show()
    this.win.focus()
    if (view) this.win.webContents.send('navigate', view)
  }
  private get running() {
    return this.queue.jobs.filter((j) => j.status === '传输中' || j.status === '等待中')
  }
  update() {
    const status = this.session.state
    const label = status.issue ? '等待重新连接' : status.info?.name || '尚未连接'
    const jobs = this.running
    const percent = jobs.length
      ? Math.floor((jobs.reduce((sum, j) => sum + j.progress, 0) * 100) / jobs.length) + '%'
      : ''
    const title = label + (jobs.length ? ' · ' + jobs.length + ' 项传输 ' + percent : '')
    if (this.shown !== title) {
      this.shown = title
      this.tray.setToolTip('HWStorage · ' + title)
      this.tray.setTitle(percent, { fontType: 'monospacedDigit' })
    }
  }
  private openMenu() {
    const state = this.session.state
    const active = this.running
    const paused = this.queue.jobs.filter((j) => j.status === '已暂停')
    const current = state.info
    this.tray.popUpContextMenu(
      Menu.buildFromTemplate([
        { label: 'HWStorage · ' + app.getVersion(), enabled: false },
        { label: this.shown, enabled: false },
        { type: 'separator' },
        { label: '打开家庭存储', click: () => this.show(current && !state.issue ? 'files' : 'connect') },
        { label: '连接设备', click: () => this.show('connect') },
        { label: '自动备份', click: () => this.show('backup') },
        { label: '查看传输任务', click: () => this.show('jobs') },
        {
          label: '全部暂停',
          visible: active.length > 0,
          click: () => active.forEach((j) => this.queue.pause(j.id)),
        },
        {
          label: '继续已暂停的任务',
          visible: paused.length > 0,
          click: () => paused.forEach((j) => this.queue.resume(j.id)),
        },
        { type: 'separator' },
        { label: '设置…', click: () => this.show('settings') },
        { label: '退出 HWStorage', click: () => app.quit() },
      ])
    )
  }
}
