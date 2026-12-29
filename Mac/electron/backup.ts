import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { checked, type Device, type Root } from './devices'
import { filename, within } from './files'
import { Preference } from './preferences'
import { friendly, type Job, type Progress, type Queue } from './queue'
import { contains, copy, requireFree } from './transfers'

export type BackupPlan = {
  id: string
  source: string
  device: Device
  folder: string[]
  enabled: boolean
  minutes: number
  lastRun?: number
  result?: string
  error?: string
}
export type BackupView = BackupPlan & { job?: string }
export type BackupOptions = { parent: string[]; name: string; minutes: number; enabled: boolean }
export type BackupAction = 'enable' | 'disable' | 'forget' | 'run' | 'interval'
export const intervals = [15, 60, 360, 1440]
const marker = '.hwstorage-backup'

async function ensureDirectory(dir: string) {
  const stat = await lstat(dir).catch((e) => {
    if (e.code !== 'ENOENT') throw e
    return null
  })
  if (!stat) await mkdir(dir)
  else if (!stat.isDirectory()) throw new Error('目标目录已被文件或链接占用。')
}

async function checkSource(source: string, target: string) {
  if (!(await lstat(source)).isDirectory() || (await realpath(source)) !== source) {
    throw new Error('原文件夹位置已变化，请重新选择。')
  }
  if (contains(source, target) || contains(target, source)) throw new Error('备份位置和原文件夹不能相互包含。')
}

export async function prepareBackup(root: Root, source: string, options: BackupOptions): Promise<BackupPlan> {
  if (!intervals.includes(options.minutes) || typeof options.enabled !== 'boolean')
    throw new Error('请选择备份频率。')
  const name = filename(options.name)
  const parent = await within(await checked(root), options.parent)
  const target = join(parent, name)
  await checkSource(source, target)
  await requireFree(target)
  const id = randomUUID()
  await mkdir(target)
  try {
    await writeFile(join(target, marker), id, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    await rmdir(target).catch(() => {})
    throw error
  }
  return {
    id,
    source,
    device: root.device,
    folder: [...options.parent, name],
    minutes: options.minutes,
    enabled: options.enabled,
  }
}

export async function runBackup(plan: BackupPlan, root: Root, progress: Progress, signal: AbortSignal) {
  if (root.device.id !== plan.device.id) throw new Error('请连接此备份计划指定的设备。')
  const target = await within(await checked(root), plan.folder)
  await checkSource(plan.source, target)
  const verifyTarget = async () => {
    const identity = join(target, marker)
    if (!(await lstat(identity)).isFile() || (await readFile(identity, 'utf8')) !== plan.id) {
      throw new Error('备份目录标识已变化，已停止写入。')
    }
  }
  await verifyTarget()
  // Network volumes may round times differently. Compare each side with its own last snapshot.
  const indexPath = join(target, '.hwstorage-index')
  const indexFile = await lstat(indexPath).catch((e) => {
    if (e.code !== 'ENOENT') throw e
    return null
  })
  if (indexFile && !indexFile.isFile()) throw new Error('备份索引位置无效。')
  const previous = new Map<string, string>(indexFile ? JSON.parse(await readFile(indexPath, 'utf8')) : [])
  const entries: { path: string; size: number; stamp: string; dir: boolean }[] = []
  let dirty = false
  let skipped = 0
  let unchanged = 0
  let added = 0
  let updated = 0
  let bytes = 0
  async function scan(parent: string) {
    for (const name of await readdir(join(plan.source, parent))) {
      signal.throwIfAborted()
      if (name.startsWith('.')) {
        skipped++
        continue
      }
      const path = join(parent, name)
      const info = await lstat(join(plan.source, path))
      if (!info.isDirectory() && !info.isFile()) {
        skipped++
        continue
      }
      const size = info.isFile() ? info.size : 0
      entries.push({ path, size, stamp: [size, info.mtimeMs, info.ctimeMs].join('/'), dir: info.isDirectory() })
      bytes += size
      if (info.isDirectory()) await scan(path)
    }
  }
  progress(0)
  await scan('')
  signal.throwIfAborted()
  // Scanning a large library may outlast a mount or a network connection.
  await checked(root)
  await verifyTarget()
  signal.throwIfAborted()
  const latest = join(target, '最新')
  await ensureDirectory(latest)
  const session = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 6)
  let processed = 0
  try {
    for (const [index, item] of entries.entries()) {
      signal.throwIfAborted()
      const destination = join(latest, item.path)
      const parts = item.path.split('/')
      const source = await within(plan.source, parts)
      const parent = await within(latest, parts.slice(0, -1))
      const report = (amount: number) =>
        progress(bytes ? (processed + amount) / bytes : (index + 1) / entries.length, processed + amount, bytes)
      if (item.dir) {
        await ensureDirectory(destination)
        report(0)
        continue
      }
      const stat = await lstat(destination).catch((e) => {
        if (e.code !== 'ENOENT') throw e
        return null
      })
      const signature = (dest: { size: number; mtimeMs: number; ctimeMs: number }) =>
        [item.stamp, dest.size, dest.mtimeMs, dest.ctimeMs].join('/')
      if (!stat) {
        await copy(source, parent, (p) => report(p * item.size), signal)
        added++
      } else if (!stat.isFile()) {
        throw new Error('目标文件类型冲突，请检查「' + item.path + '」。')
      } else if (stat.size === item.size && previous.get(item.path) === signature(stat)) {
        unchanged++
      } else {
        // Stage the new file first, then archive the old one. No removal propagates from the Mac.
        const stage = await mkdtemp(join(parent, '.hwstorage-backup-'))
        try {
          const next = await copy(source, stage, (p) => report(p * item.size), signal)
          signal.throwIfAborted()
          let archive = target
          for (const segment of ['历史版本', session, ...parts.slice(0, -1)]) {
            archive = join(archive, segment)
            await ensureDirectory(archive)
          }
          const archived = join(archive, basename(destination))
          await requireFree(archived)
          const current = await lstat(destination)
          if (!current.isFile() || signature(current) !== signature(stat)) {
            throw new Error('备份期间目标文件已变化，请检查「' + item.path + '」后重试。')
          }
          signal.throwIfAborted()
          await rename(destination, archived)
          try {
            await requireFree(destination)
            await rename(next, destination)
          } catch (error) {
            await requireFree(destination)
              .then(() => rename(archived, destination))
              .catch(() => {})
            throw error
          }
          updated++
        } finally {
          await rm(stage, { recursive: true, force: true })
        }
      }
      if (!stat || previous.get(item.path) !== signature(stat)) {
        previous.set(item.path, signature(await lstat(destination)))
        dirty = true
      }
      report(item.size)
      processed += item.size
    }
  } finally {
    // Save just the committed items, including when the next copy was paused or cancelled.
    if (dirty) {
      await checked(root)
      await verifyTarget()
      const tmp = indexPath + '-' + randomUUID()
      try {
        await writeFile(tmp, JSON.stringify([...previous]), { flag: 'wx', mode: 0o600 })
        await rename(tmp, indexPath)
      } catch (error) {
        await unlink(tmp).catch(() => {})
        throw error
      }
    }
  }
  progress(1, bytes, bytes)
  return '新增 ' + added + ' · 更新 ' + updated + ' · 未变 ' + unchanged + (skipped ? ' · 跳过 ' + skipped : '')
}

export class Backups {
  private plans: BackupPlan[] = []
  private active = new Map<string, string>()
  private pref: Preference<BackupPlan[]>
  private writing = Promise.resolve()
  constructor(
    dir: string,
    private queue: Queue,
    private root: () => Root | undefined,
    private notify: () => void
  ) {
    this.pref = new Preference(join(dir, 'backups.json'), (data) => {
      if (
        !Array.isArray(data) ||
        !data.every(
          (plan) =>
            intervals.includes(plan.minutes) &&
            typeof plan.enabled === 'boolean' &&
            typeof plan.source === 'string' &&
            plan.device?.id &&
            plan.folder?.length
        )
      ) {
        throw new Error('请检查本机备份配置。')
      }
      return data
    })
  }
  async load() {
    this.plans = (await this.pref.get()) ?? []
  }
  get items(): BackupView[] {
    return this.plans.map((p) => ({ ...p, job: this.active.get(p.id) }))
  }
  private save() {
    this.writing = this.writing
      .catch(() => {})
      .then(async () => {
        await this.pref.set(this.plans)
        this.notify()
      })
    return this.writing
  }
  async add(root: Root, source: string, options: BackupOptions) {
    const plan = await prepareBackup(root, source, options)
    this.plans.unshift(plan)
    try {
      await this.save()
    } catch (error) {
      this.plans = this.plans.filter((p) => p.id !== plan.id)
      const target = await within(await checked(root), plan.folder)
      const identity = join(target, marker)
      if ((await lstat(identity)).isFile() && (await readFile(identity, 'utf8')) === plan.id) {
        await unlink(identity)
        await rmdir(target).catch(() => {})
      }
      throw error
    }
    this.run(plan.id)
  }
  private find(id: string) {
    const plan = this.plans.find((p) => p.id === id)
    if (!plan) throw new Error('该计划已移除。')
    return plan
  }
  async edit(id: string, action: BackupAction, minutes?: number) {
    const plan = this.find(id)
    if (action === 'run') return this.run(id)
    const snapshot = { ...plan }
    const index = this.plans.indexOf(plan)
    if (action === 'forget') {
      if (this.active.has(id)) throw new Error('请先在传输中取消此任务。')
      this.plans = this.plans.filter((p) => p.id !== id)
    } else if (action === 'interval') {
      if (!minutes || !intervals.includes(minutes)) throw new Error('请选择备份频率。')
      plan.minutes = minutes
    } else if (action === 'disable' || action === 'enable') plan.enabled = action === 'enable'
    else throw new Error('无法识别备份操作。')
    try {
      await this.save()
    } catch (error) {
      if (action === 'forget') this.plans.splice(index, 0, plan)
      plan.minutes = snapshot.minutes
      plan.enabled = snapshot.enabled
      this.notify()
      throw error
    }
  }
  tick(connected = false) {
    const root = this.root()
    if (!root) return
    for (const plan of this.plans) {
      if (plan.device.id !== root.device.id || !plan.enabled) continue
      const current = this.active.get(plan.id)
      if (current && this.queue.jobs.find((j) => j.id === current)?.status !== '失败') continue
      if (connected || !plan.lastRun || Date.now() - plan.lastRun >= plan.minutes * 60_000) this.run(plan.id)
    }
  }
  observe(job: Job) {
    if (job.operation !== '备份') return
    const plan = this.plans.find((p) => this.active.get(p.id) === job.id)
    if (plan && (job.status === '已完成' || job.status === '已取消')) {
      this.active.delete(plan.id)
      if (job.status === '已取消') {
        plan.lastRun = Date.now()
        plan.error = '本次备份已取消'
        void this.save().catch(() => this.notify())
      }
      this.notify()
    }
  }
  run(id: string) {
    const plan = this.find(id)
    if (this.active.has(id)) {
      const job = this.active.get(id)!
      this.queue.resume(job)
      return
    }
    if (this.root()?.device.id !== plan.device.id) throw new Error('请先连接计划指定的目标设备。')
    const job = randomUUID()
    this.active.set(id, job)
    this.queue.add(
      '备份',
      basename(plan.source),
      async (progress, signal) => {
        try {
          const root = this.root()
          if (!root) throw new Error('请连接备份设备。')
          plan.result = await runBackup(plan, root, progress, signal)
          plan.error = undefined
          return plan.result
        } catch (e) {
          if (!signal.aborted) plan.error = friendly(e)
          throw e
        } finally {
          if (!signal.aborted) {
            plan.lastRun = Date.now()
            await this.save()
          }
        }
      },
      { id: job }
    )
    this.notify()
  }
}
