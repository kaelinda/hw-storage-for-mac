import { basename, join, normalize, relative, sep } from 'node:path'
import { lstat, mkdir, readdir, realpath, statfs } from 'node:fs/promises'

export type Entry = { name: string; folder: boolean; size: number; modified: number }
export type Location = { id?: string; name: string; path: string; network: boolean; remote?: boolean }
export type Listing = { entries: Entry[]; omitted: number; free: number | null }

export function filename(value: string) {
  if (!value?.trim() || value.startsWith('.') || /[/:\x00-\x1f]/.test(value)) {
    throw new Error('名称不能为空、以点开头或含有斜杠和冒号。')
  }
  return value
}

export async function location(path: string, network: boolean): Promise<Location> {
  const canonical = await realpath(path)
  if (!(await lstat(canonical)).isDirectory()) throw new Error('请选取文件夹。')
  return { name: basename(canonical) || 'Mac', path: canonical, network }
}

export async function within(root: string, parts: string[]) {
  let current = root
  for (const part of parts) {
    if (!part || part.startsWith('.') || part.includes('/') || part.includes('\0')) throw new Error('无效的文件路径。')
    current = join(current, part)
    const info = await lstat(current)
    if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) throw new Error('请在访达中查看特殊文件。')
  }
  const resolved = await realpath(current)
  const rel = relative(normalize(root), resolved)
  if (rel === '..' || rel.startsWith('..' + sep)) throw new Error('路径已超出当前共享目录。')
  return resolved
}

export async function list(root: string, parts: string[]): Promise<Listing> {
  const path = await within(root, parts)
  const names = (await readdir(path)).filter(name => !name.startsWith('.'))
  const entries: Entry[] = []
  let index = 0
  async function next() {
    while (index < names.length) {
      const name = names[index++]
      const s = await lstat(join(path, name)).catch(() => null)
      if (s && (s.isDirectory() || s.isFile())) {
        entries.push({ name, folder: s.isDirectory(), size: s.isFile() ? s.size : 0, modified: s.mtimeMs })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(12, names.length) }, next))
  const free = await statfs(path).then(s => s.bavail * s.bsize, () => null)
  return { entries, omitted: names.length - entries.length, free }
}

export async function createFolder(root: string, parts: string[], name: string) {
  const dir = await within(root, parts)
  await mkdir(join(dir, filename(name)))
}
