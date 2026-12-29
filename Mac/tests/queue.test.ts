import test from 'node:test'
import assert from 'node:assert/strict'
import { Queue } from '../electron/queue.ts'

test('按顺序处理传输，清除记录不取消在途任务，遇到失败继续', async () => {
  const events: string[] = []
  const done = Promise.withResolvers<void>()
  const queue = new Queue(job => {
    if (job.status === '已完成') done.resolve()
  })
  queue.add('下载','1', async () => { events.push('1'); throw Object.assign(new Error(),{code:'ENOSPC'}) })
  queue.add('上传','2', async () => { events.push('2') })
  queue.add('下载','3', async progress => {events.push('3'); progress(0.5)})
  queue.cancel(queue.jobs[1].id)
  assert.equal(queue.clear().length, 2)
  await done.promise
  assert.deepEqual(events,['1','3'])
  assert.match(queue.jobs[1].error!, /空间不足/)
  assert.equal(queue.jobs[0].progress,1)
  assert.equal(queue.busy,false)
  assert.equal(queue.clear().length,1)
  assert.equal(queue.jobs[0].status,'失败')
  await queue.cancel(queue.jobs[0].id)
  assert.equal(queue.clear().length,0)
})
test('正在进行的传输响应取消，状态明确区分失败和取消', async () => {
  const done = Promise.withResolvers<void>()
  const queue = new Queue(job => {
    if (job.status === '传输中') queue.cancel(job.id)
    if (job.status === '已取消') done.resolve()
  })
  queue.add('离线保存','1',async (_,signal) => { signal.throwIfAborted() })
  await done.promise
  assert.equal(queue.jobs[0].status,'已取消')
  assert.equal(queue.busy,false)
})

test('暂停让出队列，继续和失败重试不重复提交，取消执行清理', async () => {
  const jobs: string[] = []
  const initial = Promise.withResolvers<void>()
  const failure = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const queue = new Queue(j => {
    if (j.name==='1' && j.progress===.25 && j.status==='传输中' && jobs.length===1) queue.pause(j.id)
    if (j.name==='2' && j.status==='已完成') initial.resolve()
    if (j.status==='失败') failure.resolve()
    if (j.name==='1' && j.status==='已完成') finish.resolve()
  })
  let attempt = 0
  const a = queue.add('下载','1',async (progress,signal) => {
    jobs.push('1')
    attempt++
    progress(.25)
    signal.throwIfAborted()
    if (attempt===2) throw new Error('中断')
  })
  queue.add('上传','2',async () => { jobs.push('2') })
  let cleaned = 0
  const b = queue.add('复制','3',async () => { jobs.push('3') },{cleanup:async()=>{cleaned++}})
  queue.pause(b)
  await initial.promise
  assert.equal(queue.jobs.filter(j=>j.status==='已暂停').length,2)
  assert.equal(queue.clear().length,2)
  await queue.cancel(b)
  assert.equal(cleaned,1)
  queue.resume(a)
  await failure.promise
  queue.resume(a)
  queue.resume(a)
  await finish.promise
  assert.deepEqual(jobs,['1','2','1','1'])
  assert.equal(queue.clear().length,0)
})
