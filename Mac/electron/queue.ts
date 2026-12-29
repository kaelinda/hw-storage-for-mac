import { randomUUID } from 'node:crypto'

export type Operation = '上传' | '下载' | '离线保存' | '导出' | '复制' | '备份'
export type Job = {
  id: string
  name: string
  operation: Operation
  progress: number
  status: '等待中' | '传输中' | '已暂停' | '暂停中' | '取消中' | '已完成' | '已取消' | '失败'
  error?: string
  result?: string
  bytes?: number
  total?: number
}
export type Progress = (value: number, bytes?: number, total?: number) => void
export type Work = (progress: Progress, signal: AbortSignal) => Promise<unknown>
type Options = {
  id?: string
  restored?: Job
  cleanup?: () => Promise<void>
}

export function friendly(error: unknown): string {
  const known: Record<string, string> = {
    ENOENT: '文件或目录已不存在，请刷新或重新连接。',
    EEXIST: '已经有同名文件或文件夹。',
    ENOSPC: '目标磁盘空间不足。',
    EACCES: '没有访问权限，请检查共享设置。',
    EPERM: '操作被拒绝，请检查文件访问权限。',
    EROFS: '此位置只允许读取。',
    EIO: '读写中断，请检查设备连接。',
    ENOTCONN: '共享盘已断开，请重新连接。',
    ETIMEDOUT: '连接超时，请检查网络。',
    EISDIR: '目标已存在同名文件夹。',
    ENOTDIR: '目标不是文件夹。',
    ENOTEMPTY: '文件夹已有内容。',
  }
  const e = error as NodeJS.ErrnoException
  return known[e?.code ?? ''] || e?.message || '操作未完成，请重试。'
}

export const PAUSE = 'pause'
export class Queue {
  private items = new Map<string, Job>()
  private pending = new Map<string, { work: Work; controller?: AbortController; cleanup?: () => Promise<void> }>()
  private tail = Promise.resolve()
  constructor(private notify: (job: Job) => void) {}
  get jobs() {
    return [...this.items.values()].reverse()
  }
  get busy() {
    return this.jobs.some((j) => ['等待中', '传输中', '取消中', '暂停中'].includes(j.status))
  }
  private emit(job: Job) {
    if (job.status === '已完成' || job.status === '已取消') this.pending.delete(job.id)
    this.notify({ ...job })
  }
  add(operation: Operation, name: string, work: Work, options: Options = {}) {
    const job: Job = options.restored
      ? { ...options.restored, status: '已暂停', error: undefined }
      : { id: options.id ?? randomUUID(), name, operation, progress: 0, status: '等待中' }
    this.items.set(job.id, job)
    this.pending.set(job.id, { work, cleanup: options.cleanup })
    if (!options.restored) this.schedule(job)
    return job.id
  }
  pause(id: string) {
    const job = this.items.get(id)
    const controller = this.pending.get(id)?.controller
    if (!job || !controller || !['等待中', '传输中'].includes(job.status)) return
    job.status = job.status === '等待中' ? '已暂停' : '暂停中'
    controller.abort(PAUSE)
    this.emit(job)
  }
  resume(id: string) {
    const job = this.items.get(id)
    if (job?.status === '已暂停' || job?.status === '失败') this.schedule(job)
  }
  async cancel(id: string) {
    const job = this.items.get(id)
    const task = this.pending.get(id)
    if (!job || !task || job.status === '取消中') return
    const running = job.status === '传输中' || job.status === '暂停中'
    task.controller?.abort()
    if (running) {
      job.status = '取消中'
      this.emit(job)
    } else await this.discard(job)
  }
  private async discard(job: Job) {
    const cleanup = this.pending.get(job.id)?.cleanup
    if (cleanup) {
      job.status = '取消中'
      this.emit(job)
      try {
        await cleanup()
      } catch (e) {
        job.status = '失败'
        job.error = '未能清理临时文件，请重新连接后取消。' + friendly(e)
        this.emit(job)
        return
      }
    }
    job.status = '已取消'
    job.error = undefined
    this.emit(job)
  }
  clear() {
    for (const [id, job] of this.items) {
      if (job.status === '已完成' || job.status === '已取消') {
        this.items.delete(id)
        this.pending.delete(id)
      }
    }
    return this.jobs
  }
  async pauseAll() {
    this.jobs.forEach((job) => this.pause(job.id))
    await this.tail
  }
  private schedule(job: Job) {
    const task = this.pending.get(job.id)!
    const controller = (task.controller = new AbortController())
    const { signal } = controller
    job.status = '等待中'
    job.error = undefined
    this.emit(job)
    this.tail = this.tail.then(async () => {
      if (signal.aborted) return
      job.status = '传输中'
      this.emit(job)
      let lastProgress = 0
      try {
        signal.throwIfAborted()
        const result = await task.work((value, bytes, total) => {
          if (signal.aborted) return
          Object.assign(job, { progress: value, bytes, total })
          if (value < 1 && Date.now() - lastProgress < 100) return
          if (value > 0) lastProgress = Date.now()
          this.emit(job)
        }, signal)
        job.progress = 1
        job.status = '已完成'
        if (job.operation === '备份' && typeof result === 'string') job.result = result
      } catch (error) {
        if (signal.aborted && (signal.reason !== PAUSE || this.items.get(job.id)?.status === '取消中')) {
          await this.discard(job)
          return
        }
        job.status = signal.aborted ? '已暂停' : '失败'
        if (!signal.aborted) job.error = friendly(error)
      } finally {
        if (task.controller === controller) task.controller = undefined
      }
      this.emit(job)
    })
  }
}
