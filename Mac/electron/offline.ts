import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { copy, contains } from './transfers'
import { within, list } from './files'
import type { Progress } from './queue'

export interface OfflineItem {
  id: string
  name: string
  source: string
  size: number
  savedAt: number
  folder: boolean
}

function sourceId(source: string) {
  return createHash('sha256').update(source).digest('hex')
}

const invalid = () => new Error('离线副本不存在或已损坏。')
const duplicate = () => new Error('此文件已有离线副本，请先释放再重新保存。')

export class OfflineStore {
  private readonly base: string

  constructor(base: string) {
    this.base = resolve(base)
  }

  private async ensureBase() {
    await mkdir(this.base, { recursive: true, mode: 0o700 })
    if (!(await lstat(this.base)).isDirectory()) throw new Error('离线存储目录不可用。')
  }

  private async read(id: string) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw invalid()
    const dir = join(this.base, id)
    const data = join(dir, 'data')
    const meta = join(dir, 'info.json')
    if (!(await lstat(dir)).isDirectory() || !(await lstat(data)).isDirectory() || !(await lstat(meta)).isFile())
      throw invalid()
    const { source, savedAt, size, folder = false } = JSON.parse(await readFile(meta, 'utf8'))
    if (
      typeof source !== 'string' ||
      !isAbsolute(source) ||
      resolve(source) !== source ||
      sourceId(source) !== id ||
      !Number.isFinite(savedAt)
    )
      throw invalid()
    const name = basename(source)
    const path = join(data, name)
    const stat = await lstat(path)
    if (folder ? !stat.isDirectory() || !Number.isFinite(size) : !stat.isFile()) throw invalid()
    return { dir, path, data, meta, item: { id, name, source, savedAt, folder, size: folder ? size : stat.size } }
  }

  async list(): Promise<OfflineItem[]> {
    await this.ensureBase()
    const items: OfflineItem[] = []
    for (const id of await readdir(this.base)) {
      if (!/^[a-f0-9]{64}$/.test(id)) continue
      const entry = await this.read(id).catch(() => null)
      if (entry) items.push(entry.item)
    }
    return items.sort((a, b) => b.savedAt - a.savedAt)
  }

  async save(source: string, progress: Progress, signal?: AbortSignal, replace = false): Promise<OfflineItem> {
    signal?.throwIfAborted()
    source = resolve(source)
    const info = await lstat(source)
    const folder = info.isDirectory()
    if (!folder && !info.isFile()) throw new Error('仅支持普通文件或文件夹。')
    if (contains(source, this.base) || contains(this.base, source))
      throw new Error('请选择离线缓存目录外的普通文件或文件夹。')
    await this.ensureBase()
    const id = sourceId(source)
    const dir = join(this.base, id)
    const exists = (await readdir(this.base)).includes(id)
    if (exists && !replace) throw duplicate()
    const staging = await mkdtemp(join(this.base, '.saving-'))
    try {
      const data = join(staging, 'data')
      await mkdir(data)
      let size = 0
      const path = await copy(
        source,
        data,
        (fraction, written, total) => {
          size = total ?? size
          if (fraction < 1) progress(fraction, written, total)
        },
        signal
      )
      const stat = await lstat(path)
      if (folder ? !stat.isDirectory() : !stat.isFile()) throw new Error('源文件已变化，请重新选择。')
      const savedAt = Date.now()
      await writeFile(join(staging, 'info.json'), JSON.stringify({ source, savedAt, size, folder }), {
        flag: 'wx',
      })
      signal?.throwIfAborted()
      if (exists) {
        await this.read(id)
        const old = staging + '-previous'
        await rename(dir, old)
        try {
          await rename(staging, dir)
        } catch (error) {
          await rename(old, dir)
          throw error
        }
        await rm(old, { recursive: true, force: true })
      } else await rename(staging, dir)
      progress(1, size, size)
      return { id, name: basename(source), source, size, folder, savedAt }
    } catch (error) {
      await rm(staging, { recursive: true, force: true })
      if (['ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')) throw duplicate()
      throw error
    }
  }

  async file(id: string, parts: string[] = []): Promise<string> {
    await this.ensureBase()
    const entry = await this.read(id).catch(() => {
      throw invalid()
    })
    return parts.length ? within(entry.path, parts) : entry.path
  }

  async browse(id: string, parts: string[]) {
    return list(await this.file(id), parts)
  }

  async release(id: string): Promise<void> {
    await this.ensureBase()
    const { dir, path, data, meta } = await this.read(id).catch(() => {
      throw invalid()
    })
    if ((await readdir(dir)).length !== 2 || (await readdir(data)).length !== 1) throw invalid()
    await rm(path, { recursive: true })
    await unlink(meta)
    await rmdir(data)
    await rmdir(dir)
  }
}
