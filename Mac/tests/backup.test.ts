import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtemp,
  mkdir,
  rm,
  readFile,
  readdir,
  stat,
  lstat,
  realpath,
  writeFile,
  symlink,
  unlink,
  utimes,
} from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Backups, prepareBackup, runBackup, type BackupPlan } from '../electron/backup.ts'
import { Queue, type Job } from '../electron/queue.ts'
import type { Root } from '../electron/devices.ts'

async function setup(t: TestContext) {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'hw-backup-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const source = join(base, '工作')
  const target = join(base, '模拟存储')
  await mkdir(join(source, '文件', '空'), { recursive: true })
  await mkdir(target)
  const root: Root = {
    info: { name: '家', path: target, network: false },
    device: { mode: 'local', name: '家', address: target, parts: [], id: 'local' },
  }
  const options = { parent: [], name: '工作备份', minutes: 15, enabled: true }
  const destination = join(target, options.name)
  const run = (plan: BackupPlan) => runBackup(plan, root, () => {}, new AbortController().signal)
  return { base, source, target, root, options, destination, latest: join(destination, '最新'), run }
}
test('单向增量备份保留空目录和历史版本，不传播源端删除，不跟随符号链接', async (t) => {
  const { source, target, root, options, destination, latest, run } = await setup(t)
  const original = join(source, '文件', '报告')
  const backup = join(latest, '文件', '报告')
  await writeFile(original, '旧版本')
  await writeFile(join(source, '草稿'), '保留')
  await writeFile(join(source, '.隐藏'), '私有')
  await symlink(target, join(source, '链接'))
  const plan = await prepareBackup(root, source, options)
  assert.match(await run(plan), /新增 2 · 更新 0 · 未变 0 · 跳过 2/)
  assert.equal(await readFile(backup, 'utf8'), '旧版本')
  assert.deepEqual(await readdir(join(latest, '文件', '空')), [])
  assert.deepEqual((await readdir(latest)).sort(), ['文件', '草稿'])
  const before = await stat(backup)
  assert.match(await run(plan), /新增 0 · 更新 0 · 未变 2/)
  assert.equal((await stat(backup)).ino, before.ino)
  await writeFile(original, '新版本')
  await utimes(original, 1000, 1000)
  await unlink(join(source, '草稿'))
  assert.match(await run(plan), /新增 0 · 更新 1/)
  assert.equal(await readFile(backup, 'utf8'), '新版本')
  assert.equal(await readFile(join(latest, '草稿'), 'utf8'), '保留')
  const versions = join(destination, '历史版本')
  const files = await readdir(versions)
  assert.equal(files.length, 1)
  assert.equal(await readFile(join(versions, files[0], '文件', '报告'), 'utf8'), '旧版本')
})
test('备份拒绝原目录嵌套、重用现有目录、标识被替换、目标软链和跨设备误投', async (t) => {
  const { source, root, target, options, run, destination, latest } = await setup(t)
  await assert.rejects(prepareBackup(root, target, options), /包含/)
  await assert.rejects(prepareBackup(root, source, { ...options, name: '../越界' }))
  const plan = await prepareBackup(root, source, options)
  await assert.rejects(prepareBackup(root, source, options), /已有/)
  await assert.rejects(run({ ...plan, device: { ...plan.device, id: '别的设备' } }), /指定/)
  await symlink(source, latest)
  await assert.rejects(run(plan), /链接/)
  await unlink(latest)
  await writeFile(join(destination, '.hwstorage-backup'), '换了')
  await assert.rejects(run(plan), /标识/)
  await assert.rejects(lstat(latest), { code: 'ENOENT' })
})
test('中途取消更新保留之前的备份，重跑只复制有变化的文件', async (t) => {
  const { source, root, options, run, latest } = await setup(t)
  const plan = await prepareBackup(root, source, options)
  await writeFile(join(source, '大文件'), '之前的版本')
  await run(plan)
  await writeFile(join(source, '大文件'), Buffer.alloc(2 * 1024 * 1024))
  const stop = new AbortController()
  await assert.rejects(
    runBackup(
      plan,
      root,
      (progress) => {
        if (progress > 0) stop.abort()
      },
      stop.signal
    )
  )
  assert.equal(await readFile(join(latest, '大文件'), 'utf8'), '之前的版本')
  assert.ok(!(await readdir(latest)).some((p) => p.startsWith('.')))
  assert.match(await run(plan), /更新 1/)
})
test('计划在连接和到期后自动执行，重启保留，停用或移除不再写入', async (t) => {
  const { source, root, base, options, latest } = await setup(t)
  let done = Promise.withResolvers<Job>()
  const queue = new Queue((job) => {
    service.observe(job)
    if (job.status === '已完成' || job.status === '失败') done.resolve(job)
  })
  const create = () =>
    new Backups(
      base,
      queue,
      () => root,
      () => {}
    )
  let service = create()
  await service.load()
  await service.add(root, source, options)
  assert.equal((await done.promise).status, '已完成')
  const id = service.items[0].id
  service = create()
  await service.load()
  service.tick()
  assert.equal(queue.jobs.length, 1)
  await writeFile(join(source, '第二份'), '新增')
  done = Promise.withResolvers<Job>()
  service.tick(true)
  service.tick(true)
  assert.equal((await done.promise).status, '已完成')
  assert.equal(queue.jobs.length, 2)
  assert.equal(await readFile(join(latest, '第二份'), 'utf8'), '新增')
  await assert.rejects(service.edit(id, 'interval', -1), /备份频率/)
  await service.edit(id, 'interval', 60)
  service = create()
  await service.load()
  assert.equal(service.items[0].minutes, 60)
  t.mock.method(Date, 'now', () => service.items[0].lastRun! + 16 * 60 * 1000)
  service.tick()
  assert.equal(queue.jobs.length, 2)
  await service.edit(id, 'interval', 15)
  done = Promise.withResolvers<Job>()
  service.tick()
  assert.equal((await done.promise).status, '已完成')
  assert.equal(queue.jobs.length, 3)
  await service.edit(id, 'disable')
  service.tick(true)
  assert.equal(queue.jobs.length, 3)
  await service.edit(id, 'forget')
  assert.deepEqual(service.items, [])
  assert.equal(await readFile(join(latest, '第二份'), 'utf8'), '新增')
})

test('完成首个文件后暂停，再次运行不重复备份或生成多余历史版本', async (t) => {
  const { source, root, options, run, latest, destination } = await setup(t)
  const plan = await prepareBackup(root, source, options)
  await writeFile(join(source, 'a'), 'a')
  await writeFile(join(source, 'b'), 'b')
  const ctrl = new AbortController()
  await assert.rejects(
    runBackup(
      plan,
      root,
      (p) => {
        if (p > 0 && p < 1) ctrl.abort()
      },
      ctrl.signal
    )
  )
  assert.equal((await readdir(latest)).filter((name) => name !== '文件').length, 1)
  assert.match(await run(plan), /新增 1 · 更新 0 · 未变 1/)
  assert.deepEqual((await readdir(latest)).sort(), ['a', 'b', '文件'])
  await assert.rejects(lstat(join(destination, '历史版本')), { code: 'ENOENT' })
})

test('扫描过程中目标标识改变时在首次写入前停止', async (t) => {
  const { source, root, options, destination, latest } = await setup(t)
  const plan = await prepareBackup(root, source, options)
  await writeFile(join(source, '资料'), '数据')
  const { writeFileSync } = await import('node:fs')
  await assert.rejects(
    runBackup(
      plan,
      root,
      () => {
        writeFileSync(join(destination, '.hwstorage-backup'), 'new-target')
      },
      new AbortController().signal
    ),
    /标识/
  )
  await assert.rejects(lstat(latest), { code: 'ENOENT' })
})

test('计划未保存成功时撤销空目录，也不留下可能自动执行的计划', async (t) => {
  const { source, root, base, options, destination } = await setup(t)
  const queue = new Queue(() => {})
  const service = new Backups(
    base,
    queue,
    () => root,
    () => {}
  )
  await service.load()
  await mkdir(join(base, 'backups.json'))
  await assert.rejects(service.add(root, source, options))
  assert.equal(service.items.length, 0)
  service.tick(true)
  assert.equal(queue.jobs.length, 0)
  await assert.rejects(lstat(destination), { code: 'ENOENT' })
})
