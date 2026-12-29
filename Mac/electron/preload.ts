import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Listing, Location } from './files'
import type { Job } from './queue'
import type { OfflineItem } from './offline'
import type { LoginConfig, Identity } from './huawei'
import type { RemoteCheck } from './remote'
import type { Page } from './main'
import type { Recent } from './devices'
import type { SessionState } from './session'
import type { BackupAction, BackupOptions, BackupView } from './backup'
import type { Removed } from './manage'
import type { Destination, loginSettings } from './desktop'

const invoke = async <T>(channel: string, ...args: unknown[]): Promise<T> => {
  const result = await ipcRenderer.invoke(channel, ...args)
  if (result.error) throw new Error(result.error)
  return result.value
}

function listen<T>(channel: string, fn: (value: T) => void) {
  const listener = (_e: Electron.IpcRendererEvent, value: T) => fn(value)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const storage = {
  devices: () => invoke<Recent>('devices'),
  session: () => invoke<SessionState & { warning: string }>('session'),
  reopen: (id: string) => invoke<Location>('reopen', id),
  forget: (id: string) => invoke<Recent>('forget', id),
  automatic: (id: string | null) => invoke<Recent>('automatic', id),
  loginSettings: () => invoke<ReturnType<typeof loginSettings>>('loginSettings'),
  setLogin: (enabled: boolean) => invoke<ReturnType<typeof loginSettings>>('setLogin', enabled),
  page: (page: Page) => invoke<void>('page', page),
  account: () =>
    invoke<{ config: LoginConfig | null; defaultRedirect: string; identity: Identity | null; warning: string }>(
      'account'
    ),
  copyCallback: (redirectUri: string) => invoke<void>('copyCallback', redirectUri),
  configure: (config: LoginConfig | null) => invoke<LoginConfig | null>('configure', config),
  signIn: () => invoke<Identity | null>('signIn'),
  signOut: () => invoke<void>('signOut'),
  remote: () => invoke<{ address: string | null; tailscale: boolean }>('remote'),
  suggestions: () => invoke<string[]>('suggestions'),
  saveRemote: (address: string | null) => invoke<string | null>('saveRemote', address),
  checkRemote: (address: string) => invoke<RemoteCheck>('checkRemote', address),
  connectRemote: (address: string, adapter: string) => invoke<Location>('connectRemote', address, adapter),
  mounts: () => invoke<string[]>('mounts'),
  connect: (address: string) => invoke<Location>('connect', address),
  choose: (mount?: string) => invoke<Location | null>('choose', mount),
  list: (parts: string[]) => invoke<Listing>('list', parts),
  create: (parts: string[], name: string) => invoke<void>('create', parts, name),
  preview: (parts: string[]) => invoke<void>('preview', parts),
  reveal: (parts: string[]) => invoke<void>('reveal', parts),
  upload: (parts: string[]) => invoke<number>('upload', parts),
  drop: (parts: string[], files: File[]) =>
    invoke<number>(
      'drop',
      parts,
      files.map((file) => webUtils.getPathForFile(file))
    ),
  dragOut: (parts: string[], names: string[]) => invoke<void>('dragOut', parts, names),
  rename: (parts: string[], name: string, next: string) => invoke<void>('rename', parts, name, next),
  organize: (parts: string[], names: string[], dest: string[], action: 'copy' | 'move') =>
    invoke<void>('organize', parts, names, dest, action),
  remove: (parts: string[], names: string[]) => invoke<boolean>('remove', parts, names),
  removed: () => invoke<Removed[]>('removed'),
  restore: (id: string) => invoke<void>('restore', id),
  purge: (id: string) => invoke<boolean>('purge', id),
  download: (parts: string[], names: string[]) => invoke<boolean>('download', parts, names),
  save: (parts: string[], names: string[]) => invoke<boolean>('save', parts, names),
  offline: () => invoke<OfflineItem[]>('offline'),
  offlineFolder: (id: string, parts: string[]) => invoke<Listing>('offlineFolder', id, parts),
  viewCopy: (id: string, parts: string[] = []) => invoke<void>('viewCopy', id, parts),
  exportCopy: (id: string, parts: string[] = []) => invoke<boolean>('exportCopy', id, parts),
  release: (id: string) => invoke<boolean>('release', id),
  backupSource: () => invoke<string | null>('backupSource'),
  backups: () => invoke<BackupView[]>('backups'),
  addBackup: (source: string, device: string, options: BackupOptions) =>
    invoke<boolean>('addBackup', source, device, options),
  backupAction: (id: string, action: BackupAction, minutes?: number) =>
    invoke<void>('backupAction', id, action, minutes),
  jobs: () => invoke<Job[]>('jobs'),
  pause: (id: string) => invoke<void>('pause', id),
  resume: (id: string) => invoke<void>('resume', id),
  cancel: (id: string) => invoke<void>('cancel', id),
  clear: () => invoke<Job[]>('clear'),
  onJob: (fn: (job: Job) => void) => listen('job', fn),
  onSession: (fn: (state: SessionState) => void) => listen('session', fn),
  onNavigate: (fn: (view: Destination) => void) => listen('navigate', fn),
  onWarning: (fn: (message: string) => void) => listen('warning', fn),
  onBackups: (fn: (plans: BackupView[]) => void) => listen('backups', fn),
}
contextBridge.exposeInMainWorld('storage', storage)
export type Bridge = typeof storage
