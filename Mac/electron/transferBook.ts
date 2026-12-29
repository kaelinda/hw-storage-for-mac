import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { resolveRef, type Ref, type Root } from './devices'
import { copy, discardPartial, type Checkpoint } from './transfers'
import type { Job, Queue } from './queue'

type Task = {
  job: Job
  from: Ref
  to: Ref
  checkpoint: Checkpoint
}

export class TransferBook {
  private file: string
  private tasks = new Map<string, Task>()
  private scheduled = false
  constructor(
    dir: string,
    private queue: Queue,
    private root: () => Root | undefined,
    private onError: () => void = () => {}
  ) {
    this.file = join(dir, 'transfers.json')
  }
  restore() {
    if (!existsSync(this.file)) return
    const data: Task[] = JSON.parse(readFileSync(this.file, 'utf8'))
    for (const task of data) {
      if (!task.job?.id || !task.from || !task.to || !task.checkpoint) throw new Error('传输记录损坏。')
      this.submit(task, true)
    }
  }
  // Only pending transfers have paths. Reopening the app never writes to a share until the user resumes.
  private persist() {
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify([...this.tasks.values()]), { mode: 0o600 })
    renameSync(tmp, this.file)
  }
  observe(job: Job) {
    const task = this.tasks.get(job.id)
    if (!task) return
    const previous = task.job.status
    task.job = job
    if (job.status === '已完成' || job.status === '已取消') this.tasks.delete(job.id)
    if (this.scheduled || (previous === job.status && job.status !== '等待中')) return
    // Coalesce many selections, pause-all, etc. into a single local journal write.
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      try {
        this.persist()
      } catch {
        this.onError()
      }
    })
  }
  add(operation: '上传' | '下载' | '复制' | '导出', name: string, from: Ref, to: Ref) {
    return this.submit(
      {
        from,
        to,
        checkpoint: {},
        job: {
          id: randomUUID(),
          name,
          operation,
          progress: 0,
          status: '等待中',
        },
      },
      false
    )
  }
  private submit(task: Task, restore: boolean) {
    const { job, from, to, checkpoint } = task
    this.tasks.set(job.id, task)
    return this.queue.add(
      job.operation,
      job.name,
      async (progress, signal) => {
        const root = this.root()
        const source = await resolveRef(from, root)
        const target = await resolveRef(to, root)
        return copy(source, target, progress, signal, checkpoint, () => this.persist())
      },
      {
        id: job.id,
        restored: restore ? job : undefined,
        cleanup: async () => {
          if (checkpoint.folder) await discardPartial(await resolveRef(to, this.root()), checkpoint)
        },
      }
    )
  }
}
