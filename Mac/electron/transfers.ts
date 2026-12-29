import { constants, promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { basename, join, relative, resolve, sep } from 'node:path'
import type { Progress } from './queue'

type Entry = { path: string; size: number | null; modified: number; changedAt: number }
export type Checkpoint = {
  folder?: string
  owner?: string
  fingerprint?: string
  receipts?: Record<string, { size: number; digest: string }>
}

export async function requireFree(path: string) {
  try {
    await fs.lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  throw new Error(`目标文件夹中已有「${basename(path)}」，请改名后重试。`)
}

async function publish(staged: string, destination: string, isDirectory: boolean) {
  if (isDirectory) {
    await requireFree(destination)
    return fs.rename(staged, destination)
  }
  try {
    await fs.link(staged, destination)
    return
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (!['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM', 'EACCES', 'EXDEV'].includes(code ?? '')) throw error
  }
  // 不支持硬链接的 SMB 共享上，先独占创建目标，再用完整文件替换占位文件。
  const slot = await fs.open(destination, 'wx')
  const owner = await slot.stat().finally(() => slot.close())
  try {
    await fs.rename(staged, destination)
  } catch (error) {
    const current = await fs.lstat(destination).catch(() => null)
    if (current?.dev === owner.dev && current.ino === owner.ino && current.size === 0) {
      await fs.unlink(destination)
    }
    throw error
  }
}

export function contains(parent: string, child: string) {
  const path = relative(parent, child)
  return path !== '..' && !path.startsWith('..' + sep)
}

function stagingPath(target: string, folder: string) {
  if (!/^\.hwstorage-[a-zA-Z0-9]{6}$/.test(folder)) throw new Error('临时目录标识无效。')
  return join(target, folder)
}

async function ownsStage(path: string, state: Checkpoint) {
  if (!state.owner || !/^[0-9a-f-]{36}$/.test(state.owner)) return false
  const dir = await fs.lstat(path).catch(missing)
  if (!dir?.isDirectory()) return false
  const marker = join(path, '.hwstorage-' + state.owner)
  return (await fs.lstat(marker).catch(missing))?.isFile() && (await fs.readFile(marker, 'utf8')) === state.owner
}

export async function discardPartial(target: string, checkpoint: Checkpoint) {
  if (!checkpoint.folder) return
  const path = stagingPath(target, checkpoint.folder)
  // A mount or directory may have been replaced since the app last ran.
  if (await ownsStage(path, checkpoint)) await fs.rm(path, { recursive: true, force: true })
  delete checkpoint.folder
  delete checkpoint.owner
  delete checkpoint.fingerprint
  delete checkpoint.receipts
}

const changed = () => new Error('源文件在传输期间发生变化，请取消后重新添加。')
const invalid = () => new Error('临时副本已变化，请取消后重新添加。')
const missing = (err: NodeJS.ErrnoException) => {
  if (err.code !== 'ENOENT') throw err
  return null
}

// Paused work keeps its own staging directory. Nothing under the final name is visible until publish().
export async function copy(
  source: string,
  directory: string,
  progress: Progress,
  signal?: AbortSignal,
  checkpoint?: Checkpoint,
  onStage?: () => void
): Promise<string> {
  signal?.throwIfAborted()
  const name = basename(resolve(source))
  if (!name || !source || !directory || !(await fs.lstat(resolve(directory))).isDirectory()) {
    throw new Error('请选择有效的源文件和目标文件夹。')
  }
  source = resolve(source)
  const target = await fs.realpath(directory)
  const destination = join(target, name)
  await requireFree(destination)
  if (!checkpoint?.folder) progress(0)

  const entries: Entry[] = []
  let total = 0
  async function collect(path: string) {
    signal?.throwIfAborted()
    const item = join(source, path)
    const stat = await fs.lstat(item)
    if (stat.isDirectory()) {
      if (!path && contains(await fs.realpath(source), target)) {
        throw new Error('无法把文件夹复制到它自己或它的子文件夹中。')
      }
      entries.push({ path, size: null, modified: stat.mtimeMs, changedAt: stat.ctimeMs })
      for (const child of (await fs.readdir(item)).sort()) await collect(join(path, child))
    } else if (stat.isFile()) {
      entries.push({ path, size: stat.size, modified: stat.mtimeMs, changedAt: stat.ctimeMs })
      total += stat.size
    } else {
      throw new Error(`无法传输符号链接或特殊文件「${basename(item)}」。`)
    }
  }
  await collect('')
  signal?.throwIfAborted()
  const state = checkpoint ?? {}
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([name, entries]))
    .digest('hex')
  if (state.folder && !(await fs.lstat(stagingPath(target, state.folder)).catch(missing))) {
    delete state.folder
    progress(0)
  }
  const resuming = !!state.folder
  if (state.folder && state.fingerprint !== fingerprint) throw changed()
  if (!state.folder) {
    const dir = await fs.mkdtemp(join(target, '.hwstorage-'))
    state.folder = basename(dir)
    state.fingerprint = fingerprint
    state.receipts = {}
    try {
      if (checkpoint) {
        state.owner = randomUUID()
        await fs.writeFile(join(dir, '.hwstorage-' + state.owner), state.owner, { flag: 'wx', mode: 0o600 })
      }
      onStage?.()
    } catch (e) {
      await fs.rm(dir, { recursive: true, force: true })
      delete state.folder
      throw e
    }
  }
  const staging = stagingPath(target, state.folder)
  const staged = join(staging, name)
  const expected = new Set(entries.map((e) => e.path))
  let copied = 0
  let reported = 0
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  function report(count: number) {
    copied += count
    if (copied < total && copied / total - reported >= 0.005) {
      reported = copied / total
      progress(reported, copied, total)
    }
  }
  let finished = false
  try {
    if (resuming && !(await ownsStage(staging, state))) throw invalid()
    for (const [index, { path, size, modified, changedAt }] of entries.entries()) {
      signal?.throwIfAborted()
      const to = join(staged, path)
      const existing = resuming ? await fs.lstat(to).catch(missing) : null
      if (size === null) {
        if (!existing) await fs.mkdir(to)
        else if (
          !existing.isDirectory() ||
          (await fs.readdir(to)).some((child) => !expected.has(join(path, child)))
        )
          throw invalid()
        continue
      }
      if (existing && (!existing.isFile() || existing.nlink > 1 || existing.size > size)) throw invalid()
      const from = join(source, path)
      const input = await fs.open(from, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const original = await input.stat()
        if (
          !original.isFile() ||
          original.size !== size ||
          original.mtimeMs !== modified ||
          original.ctimeMs !== changedAt
        )
          throw changed()
        const flags =
          constants.O_RDWR | constants.O_NOFOLLOW | (existing ? 0 : constants.O_CREAT | constants.O_EXCL)
        const output = await fs.open(to, flags)
        try {
          const hash = checkpoint ? createHash('sha256') : undefined
          let written = 0
          const start = existing?.size ?? 0
          // Verify the staged prefix locally when possible. After a crash compare it with the source.
          if (start) {
            const receipt = state.receipts?.[index]
            const recorded = receipt?.size === start ? receipt.digest : undefined
            const compare = recorded ? null : Buffer.allocUnsafe(buffer.length)
            while (written < start) {
              signal?.throwIfAborted()
              const { bytesRead } = await output.read(buffer, 0, Math.min(buffer.length, start - written), written)
              if (!bytesRead) throw invalid()
              const chunk = buffer.subarray(0, bytesRead)
              hash!.update(chunk)
              if (
                compare &&
                ((await input.read(compare, 0, bytesRead, written)).bytesRead !== bytesRead ||
                  !chunk.equals(compare.subarray(0, bytesRead)))
              )
                throw invalid()
              written += bytesRead
            }
            if (recorded && hash!.copy().digest('hex') !== recorded) throw invalid()
            report(written)
          }
          try {
            while (written < size) {
              signal?.throwIfAborted()
              const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, size - written), written)
              signal?.throwIfAborted()
              if (!bytesRead) throw changed()
              let offset = 0
              while (offset < bytesRead) {
                const { bytesWritten } = await output.write(buffer, offset, bytesRead - offset, written)
                if (!bytesWritten) throw new Error('写入中断，请检查可用空间。')
                hash?.update(buffer.subarray(offset, offset + bytesWritten))
                offset += bytesWritten
                written += bytesWritten
              }
              report(bytesRead)
            }
          } finally {
            if (hash) state.receipts![index] = { size: written, digest: hash.digest('hex') }
          }
          const after = await input.stat()
          if (after.size !== size || after.mtimeMs !== modified || after.ctimeMs !== changedAt) throw changed()
          await output.utimes(after.atime, after.mtime).catch(() => {})
        } finally {
          await output.close()
        }
      } finally {
        await input.close()
      }
    }
    signal?.throwIfAborted()
    await publish(staged, destination, entries[0]?.size === null)
    finished = true
    progress(1, total, total)
    return destination
  } finally {
    if (!checkpoint) await fs.rm(staging, { recursive: true, force: true })
    else if (finished) await discardPartial(target, state)
  }
}
