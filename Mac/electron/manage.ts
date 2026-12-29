import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { filename, within } from './files'
import { contains, requireFree } from './transfers'

export async function selected(root: string, parent: string[], names: string[]) {
  if (!Array.isArray(names) || !names.length || new Set(names).size !== names.length) {
    throw new Error('请先选择文件或文件夹。')
  }
  const paths = []
  for (const name of names) paths.push(await within(root, [...parent, name]))
  return paths
}

// Reserve the destination before renaming, so an existing file is never silently replaced.
async function moveNew(source: string, target: string) {
  const stat = await lstat(source)
  if (!stat.isDirectory() && !stat.isFile()) throw new Error('不支持操作特殊文件。')
  await requireFree(target)
  if (stat.isDirectory()) await mkdir(target)
  else await (await open(target, 'wx')).close()
  const slot = await lstat(target)
  try {
    await rename(source, target)
  } catch (error) {
    const current = await lstat(target).catch(() => null)
    if (current?.dev === slot.dev && current.ino === slot.ino) {
      if (current.isDirectory()) await rmdir(target).catch(() => {})
      else if (current.size === 0) await unlink(target).catch(() => {})
    }
    throw error
  }
}

export async function renameItem(root: string, parent: string[], name: string, next: string) {
  const [source] = await selected(root, parent, [name])
  if (name !== filename(next)) await moveNew(source, join(await within(root, parent), next))
}

export async function moveItems(root: string, parent: string[], names: string[], destination: string[]) {
  const paths = await selected(root, parent, names)
  const target = await within(root, destination)
  if (!(await lstat(target)).isDirectory()) throw new Error('请选择目标文件夹。')
  for (const source of paths) {
    if (contains(source, target)) throw new Error('不能移到自己或子文件夹内。')
    await requireFree(join(target, basename(source)))
  }
  for (const source of paths) await moveNew(source, join(target, basename(source)))
}

export type Removed = { id: string; path: string[]; folder: boolean; at: number }

async function binPath(root: string, create = false) {
  const dir = join(root, '.hwstorage-trash')
  if (create)
    await mkdir(dir, { mode: 0o700 }).catch((e) => {
      if (e.code !== 'EEXIST') throw e
    })
  if (!(await lstat(dir)).isDirectory() || (await realpath(dir)) !== dir) throw new Error('废纸篓位置无效。')
  return dir
}

async function readRemoved(root: string, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('废纸篓记录无效。')
  const dir = join(await binPath(root), id)
  const meta = join(dir, 'info.json')
  const data = join(dir, 'item')
  if (!(await lstat(dir)).isDirectory() || !(await lstat(meta)).isFile()) throw new Error('废纸篓记录已变化。')
  const stat = await lstat(data)
  const { path, at } = JSON.parse(await readFile(meta, 'utf8'))
  if (
    (!stat.isDirectory() && !stat.isFile()) ||
    !Array.isArray(path) ||
    !path.length ||
    !path.every((p) => typeof p === 'string' && p && !p.startsWith('.') && !/[\/\0]/.test(p)) ||
    !Number.isFinite(at)
  )
    throw new Error('废纸篓记录已损坏。')
  const item: Removed = { id, path, at, folder: stat.isDirectory() }
  return { dir, meta, data, item }
}

export async function removed(root: string) {
  const result: Removed[] = []
  const bin = await binPath(root).catch((e) => {
    if (e.code !== 'ENOENT') throw e
    return null
  })
  if (bin)
    for (const id of await readdir(bin)) {
      const record = await readRemoved(root, id).catch(() => null)
      if (record) result.push(record.item)
    }
  return result.sort((a, b) => b.at - a.at)
}

export async function removeItems(root: string, parent: string[], names: string[]) {
  const paths = await selected(root, parent, names)
  const bin = await binPath(root, true)
  for (const source of paths) {
    const dir = join(bin, randomUUID())
    await mkdir(dir, { mode: 0o700 })
    const meta = join(dir, 'info.json')
    try {
      const path = [...parent, basename(source)]
      await writeFile(meta, JSON.stringify({ path, at: Date.now() }), { mode: 0o600, flag: 'wx' })
      await rename(source, join(dir, 'item'))
    } catch (error) {
      await unlink(meta).catch(() => {})
      await rmdir(dir).catch(() => {})
      throw error
    }
  }
}

export async function restoreItem(root: string, id: string) {
  const { dir, meta, data, item } = await readRemoved(root, id)
  const parent = await within(root, item.path.slice(0, -1))
  await moveNew(data, join(parent, item.path.at(-1)!))
  await unlink(meta)
  await rmdir(dir)
}

export async function purgeItem(root: string, id: string) {
  const { dir, meta, data } = await readRemoved(root, id)
  await rm(data, { recursive: true })
  await unlink(meta)
  await rmdir(dir)
}
