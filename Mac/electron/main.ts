import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, powerMonitor } from 'electron'
import { mkdir, realpath } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { connect, mountedShares } from './shareConnection'
import { createFolder, list, within } from './files'
import { Queue, friendly } from './queue'
import { contains } from './transfers'
import { OfflineStore } from './offline'
import { callbackAddress, defaultRedirect, HuaweiLogin, loginConfig, type LoginConfig } from './huawei'
import { checkRemote, mountRemote, remoteAddress, remoteSuggestions } from './remote'
import { Preference } from './preferences'

import { Devices, checked, externalRefs, identify, refAt, type Root } from './devices'
import { TransferBook } from './transferBook'
import { moveItems, purgeItem, removed, removeItems, renameItem, restoreItem, selected } from './manage'
import { Backups, type BackupAction, type BackupOptions } from './backup'
import { Desktop, loginSettings, setLogin } from './desktop'
import { Session } from './session'

let win: BrowserWindow
let session: Session
let book: TransferBook
let backups: Backups
let desktop: Desktop
let quitting = false
let startupError = ''

function send(channel: string, ...args: unknown[]) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}
const queue = new Queue((job) => {
  book.observe(job)
  backups.observe(job)
  desktop?.update()
  send('job', job)
})

function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame)
      throw new Error('无效的请求。')
    try {
      return { value: await fn(...(args as A)) }
    } catch (error) {
      return { error: friendly(error) }
    }
  })
}

function current() {
  return session.current()
}
async function activePath() {
  return checked(current())
}

async function confirm(message: string, detail: string, action: string) {
  const result = await dialog.showMessageBox(win, {
    message,
    detail,
    buttons: ['取消', action],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  return result.response === 1
}

async function folder(title: string) {
  const result = await dialog.showOpenDialog(win, {
    title,
    message: title,
    properties: ['openDirectory', 'createDirectory', 'noResolveAliases'],
  })
  return result.filePaths[0]
}

async function uploadFiles(root: Root, parts: string[], paths: string[]) {
  if (!paths.length) return 0
  await within(await checked(root), parts)
  const files = await externalRefs(paths, root)
  files.forEach((source, index) => book.add('上传', basename(paths[index]), source, refAt(root, parts)))
  return paths.length
}

const links = {
  huawei: 'https://developer.huawei.com/consumer/cn/doc/hmscore-guides/set-redirect-uri-0000001055126949/',
  console: 'https://developer.huawei.com/consumer/cn/service/josp/agc/index.html',
  vpn: 'x-apple.systempreferences:com.apple.NetworkExtensionSettingsUI.NESettingsUIExtension',
  guide: 'https://tailscale.com/docs/use-cases/personal-or-at-home-use/access-devices-without-tailscale?tab=macos',
  tailscale: 'https://tailscale.com/docs/install/mac',
}
export type Page = keyof typeof links
function tailscalePath() {
  return ['/Applications/Tailscale.app', join(app.getPath('home'), 'Applications/Tailscale.app')].find((path) =>
    existsSync(join(path, 'Contents/MacOS/Tailscale'))
  )
}

async function setup() {
  await mkdir(app.getPath('userData'), { recursive: true })
  const dir = await realpath(app.getPath('userData'))
  session = new Session(new Devices(dir), (connected) => {
    send('session', session.state)
    desktop?.update()
    if (connected) backups.tick(true)
  })
  book = new TransferBook(
    dir,
    queue,
    () => session.active,
    () => send('warning', '无法保存断点记录，请检查 Mac 剩余空间。')
  )
  backups = new Backups(
    dir,
    queue,
    () => session.active,
    () => send('backups', backups.items)
  )
  try {
    book.restore()
  } catch {
    startupError = '无法读取上一次的断点记录。'
  }
  try {
    await backups.load()
  } catch {
    startupError = '无法读取备份计划，请检查本机配置。'
  }
  const devices = session.devices
  const recover = async () => {
    if (quitting) return
    await session.poll()
    if (!quitting) backups.tick()
  }
  const timer = setInterval(() => void recover(), 30_000)
  powerMonitor.on('resume', recover)
  app.once('will-quit', () => clearInterval(timer))
  handle('devices', () => devices.read())
  handle('session', () => ({ ...session.state, warning: startupError }))
  handle('reopen', (id: string) => session.choose(id, backups.items.find((p) => p.device.id === id)?.device))
  handle('forget', (id: string) => session.forget(id))
  handle('automatic', (id: string | null) => session.auto(id))
  handle('loginSettings', loginSettings)
  handle('setLogin', setLogin)
  const offline = new OfflineStore(join(dir, 'offline'))
  const config = new Preference(join(dir, 'huawei.json'), loginConfig)
  let savedConfig: LoginConfig | null = null
  const remote = new Preference(join(dir, 'remote.json'), remoteAddress)
  const login = new HuaweiLogin((url) => shell.openExternal(url))
  app.on('will-quit', () => login.signOut())
  handle('page', async (page: Page) => {
    if (!Object.hasOwn(links, page)) throw new Error('无法打开此页面。')
    const path = page === 'tailscale' && tailscalePath()
    if (path) {
      if (await shell.openPath(path)) throw new Error('无法启动 Tailscale，请检查安装情况。')
    } else await shell.openExternal(links[page])
  })
  handle('account', async () => {
    let warning = ''
    savedConfig = await config.get().catch((err) => {
      warning = friendly(err)
      return null
    })
    return { config: savedConfig, defaultRedirect, identity: login.identity, warning }
  })
  handle('copyCallback', (redirectUri: string) => clipboard.writeText(callbackAddress(redirectUri)))
  handle('configure', async (value: LoginConfig | null) => {
    savedConfig = await config.set(value)
    login.signOut()
    return savedConfig
  })
  handle('signIn', () => {
    if (!savedConfig) throw new Error('请先保存华为帐号登录配置。')
    return login.signIn(savedConfig)
  })
  handle('signOut', () => login.signOut())
  handle('remote', async () => ({ address: await remote.get(), tailscale: !!tailscalePath() }))
  handle('suggestions', remoteSuggestions)
  handle('saveRemote', (value: string | null) => remote.set(value))
  handle('checkRemote', checkRemote)
  handle('connectRemote', async (value: string, adapter: string) => {
    const mount = await mountRemote(value, adapter)
    return session.use(await identify(mount.path, true, mount))
  })
  handle('mounts', mountedShares)
  handle('connect', async (address: string) => session.use(await identify(await connect(address), true)))
  handle('choose', async (mount?: string) => {
    if (mount) {
      if (!(await mountedShares()).includes(mount)) throw new Error('共享盘已断开，请重新连接。')
      return session.use(await identify(mount, true))
    }
    const path = await folder('选择已挂载的共享文件夹或本地文件夹')
    if (!path) return null
    return session.use(await identify(path))
  })
  handle('list', async (parts: string[]) => list(await activePath(), parts))
  handle('create', async (parts: string[], name: string) => createFolder(await activePath(), parts, name))
  handle('preview', async (parts: string[]) => win.previewFile(await within(await activePath(), parts)))
  handle('reveal', async (parts: string[]) => shell.showItemInFolder(await within(await activePath(), parts)))
  handle('dragOut', async (parts: string[], names: string[]) => {
    const paths = await selected(await activePath(), parts, names)
    const icon = await app.getFileIcon(paths[0], { size: 'normal' })
    win.webContents.startDrag({ file: paths[0], files: paths, icon })
  })
  handle('rename', async (parts: string[], name: string, next: string) =>
    renameItem(await activePath(), parts, name, next)
  )
  handle('organize', async (parts: string[], names: string[], dest: string[], action: 'copy' | 'move') => {
    const root = current()
    const path = await checked(root)
    if (action === 'move') return moveItems(path, parts, names, dest)
    if (action !== 'copy') throw new Error('请选择复制或移动。')
    await selected(path, parts, names)
    await within(path, dest)
    names.forEach((name) => book.add('复制', name, refAt(root, [...parts, name]), refAt(root, dest)))
  })
  handle('remove', async (parts: string[], names: string[]) => {
    const root = current()
    await selected(await checked(root), parts, names)
    const title = names.length === 1 ? '「' + names[0] + '」' : names.length + ' 项'
    if (
      !(await confirm(
        '将' + title + '移到废纸篓？',
        '其他成员将无法在原位置看到这些内容。可在此位置的 HWStorage 废纸篓中还原。',
        '移到废纸篓'
      ))
    )
      return false
    await removeItems(await checked(root), parts, names)
    return true
  })
  handle('removed', async () => removed(await activePath()))
  handle('restore', async (id: string) => restoreItem(await activePath(), id))
  handle('purge', async (id: string) => {
    const root = current()
    const item = (await removed(await checked(root))).find((it) => it.id === id)
    if (
      !item ||
      !(await confirm(
        '永久删除「' + item.path.at(-1) + '」？',
        '此操作无法撤销。文件夹中的所有内容也会被删除。',
        '永久删除'
      ))
    )
      return false
    await purgeItem(await checked(root), id)
    return true
  })
  handle('upload', async (parts: string[]) => {
    const root = current()
    const target = await within(await checked(root), parts)
    const { filePaths } = await dialog.showOpenDialog(win, {
      message: '添加到「' + basename(target) + '」',
      buttonLabel: '上传',
      properties: ['openFile', 'openDirectory', 'multiSelections', 'noResolveAliases'],
    })
    return uploadFiles(root, parts, filePaths)
  })
  handle('drop', (parts: string[], paths: string[]) => uploadFiles(current(), parts, paths))
  handle('download', async (parts: string[], names: string[]) => {
    const root = current()
    await selected(await checked(root), parts, names)
    const folderPath = await folder('选择下载位置')
    if (!folderPath) return false
    const [target] = await externalRefs([folderPath], root)
    names.forEach((name) => book.add('下载', name, refAt(root, [...parts, name]), target))
    return true
  })
  handle('save', async (parts: string[], names: string[]) => {
    const root = current()
    const files = await selected(await checked(root), parts, names)
    const existing = new Set((await offline.list()).map((item) => item.source))
    const count = files.filter((path) => existing.has(path)).length
    if (
      count &&
      !(await confirm('更新 ' + count + ' 项离线副本？', '将用设备上的最新内容替换本机旧副本。', '更新并保存'))
    )
      return false
    for (const source of files) {
      const name = basename(source)
      queue.add('离线保存', name, async (progress, signal) => {
        const path = await within(await checked(root), [...parts, name])
        return offline.save(path, progress, signal, existing.has(path))
      })
    }
    return true
  })
  handle('offline', () => offline.list())
  handle('offlineFolder', (id: string, parts: string[]) => offline.browse(id, parts))
  handle('viewCopy', async (id: string, parts: string[]) => win.previewFile(await offline.file(id, parts)))
  handle('exportCopy', async (id: string, parts: string[]) => {
    const source = await offline.file(id, parts)
    const path = await folder('选择导出位置')
    if (!path) return false
    const [target] = await externalRefs([path], session.active)
    book.add('导出', basename(source), { path: source }, target)
    return true
  })
  handle('release', async (id: string) => {
    const name = basename(await offline.file(id))
    const result = await dialog.showMessageBox(win, {
      message: '释放「' + name + '」的离线副本？',
      detail: '只会移除这台 Mac 上由 HWStorage 保存的副本，原文件保持不变。',
      buttons: ['取消', '释放空间'],
      defaultId: 0,
      cancelId: 0,
    })
    if (result.response !== 1) return false
    await offline.release(id)
    return true
  })
  let pendingSource: string | undefined
  handle('backupSource', async () => {
    const path = await folder('选择此 Mac 上需要备份的文件夹')
    if (!path) return null
    const source = await identify(path)
    if (source.info.network || contains(source.info.path, dir) || contains(dir, source.info.path)) {
      throw new Error('请选择 Mac 上的独立文件夹，如「文稿」或「桌面」。')
    }
    pendingSource = source.info.path
    return pendingSource
  })
  handle('backups', () => backups.items)
  handle('addBackup', async (source: string, device: string, options: BackupOptions) => {
    const root = current()
    if (!pendingSource || source !== pendingSource || device !== root.device.id)
      throw new Error('请重新选择原文件夹和备份位置。')
    const destination = await within(await checked(root), options.parent)
    if (
      !(await confirm(
        '开始单向备份？',
        source +
          ' → ' +
          join(destination, options.name) +
          '。' +
          (options.enabled ? '连接此设备时会按计划自动备份。' : '本次只运行一次。') +
          '旧版会保留，原文件删除不会联动。',
        '开始备份'
      ))
    )
      return false
    await backups.add(root, source, options)
    pendingSource = undefined
    return true
  })
  handle('backupAction', async (id: string, action: BackupAction, minutes?: number) => {
    if (
      action === 'forget' &&
      !(await confirm('移除此备份计划？', '已备份的文件和历史版本都会保留。', '移除计划'))
    )
      return
    await backups.edit(id, action, minutes)
  })
  handle('jobs', () => queue.jobs)
  handle('pause', (id: string) => queue.pause(id))
  handle('resume', (id: string) => queue.resume(id))
  handle('cancel', (id: string) => queue.cancel(id))
  handle('clear', () => queue.clear())
}

function createWindow() {
  win = new BrowserWindow({
    width: 1080,
    height: 714,
    minWidth: 860,
    minHeight: 590,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('will-attach-webview', (event) => event.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, done) => done(false))
  desktop = new Desktop(win, queue, session)
  win.once('ready-to-show', () => {
    if (!app.isPackaged || !app.getLoginItemSettings().wasOpenedAtLogin) win.show()
  })
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      win.hide()
    }
  })
  void win.loadFile(join(__dirname, 'renderer/index.html'))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => desktop?.show())
  app.on('activate', () => desktop?.show())
  let confirming = false
  app.on('before-quit', (event) => {
    if (quitting) return
    if (!queue.busy) {
      quitting = true
      return
    }
    event.preventDefault()
    if (confirming) return
    confirming = true
    desktop.show('jobs')
    void confirm(
      '暂停传输并退出 HWStorage？',
      '上传、下载、导出和复制可在下次打开后继续。离线保存需要重新添加，备份下次将重新检查。',
      '暂停并退出'
    )
      .then(async (ok) => {
        if (!ok) return
        quitting = true
        await queue.pauseAll()
        app.quit()
      })
      .finally(() => {
        confirming = false
      })
  })

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: 'HWStorage',
          submenu: [
            { role: 'about', label: '关于 HWStorage' },
            { type: 'separator' },
            { role: 'hide', label: '隐藏 HWStorage' },
            { role: 'quit', label: '退出 HWStorage' },
          ],
        },
        {
          label: '编辑',
          submenu: [
            { role: 'undo', label: '撤销' },
            { role: 'redo', label: '重做' },
            { type: 'separator' },
            { role: 'cut', label: '剪切' },
            { role: 'copy', label: '复制' },
            { role: 'paste', label: '粘贴' },
            { role: 'selectAll', label: '全选' },
          ],
        },
        {
          label: '窗口',
          submenu: [
            { role: 'minimize', label: '最小化' },
            { role: 'togglefullscreen', label: '切换全屏' },
            { role: 'close', label: '关闭窗口' },
          ],
        },
      ])
    )
    await setup()
    createWindow()
    session.start().catch((e) => {
      startupError = friendly(e)
      send('warning', startupError)
    })
  })
}
