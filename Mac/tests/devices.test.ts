import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm, writeFile, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import childProcess from 'node:child_process'
import { Devices, checked, externalRefs, identify, openDevice, refAt, resolveRef } from '../electron/devices.ts'
import { TransferBook } from '../electron/transferBook.ts'
import { Queue, type Job } from '../electron/queue.ts'

async function setup(t: TestContext) {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'hw-devices-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const share = join(base, '公共')
  const folder = join(share, '手机备份')
  await mkdir(folder, { recursive: true })
  const sys = { mounts: [{ path: share, host: '192.168.1.4', share: '家庭文档' }], attempts: 0 }
  t.mock.method(childProcess, 'execFile', (file: string, args: string[], ...rest: any[]) => {
    const cb = rest.at(-1)
    if (file === '/sbin/route') return cb(null, '  interface: en0\n')
    assert.equal(file, '/usr/bin/osascript')
    if (args[0] === '-l') return cb(null, JSON.stringify(sys.mounts))
    sys.attempts++
    cb(null, '-128')
  })
  return { sys, base, folder, share }
}
test('记住共享子目录，重启后复用挂载，拒绝同路径冒名卷，忘记设备时清除自动连接', async (t) => {
  const { sys, base, folder } = await setup(t)
  const root = await identify(folder)
  const devices = new Devices(base)
  await devices.remember(root.device)
  await devices.remember(root.device)
  await devices.automatic(root.device.id)
  const loaded = await new Devices(base).read()
  assert.equal(loaded.devices.length, 1)
  assert.equal(loaded.automatic, root.device.id)
  assert.equal((await openDevice(loaded.devices[0], true)).info.path, folder)
  assert.equal(sys.attempts, 0)
  const mount = sys.mounts[0]
  sys.mounts = [{ ...mount, host: '192.168.5.5' }]
  await assert.rejects(checked(root), /已断开/)
  await assert.rejects(resolveRef(refAt(root, []), root))
  await assert.rejects(openDevice(root.device, false), /已断开/)
  assert.equal(sys.attempts, 0)
  await assert.rejects(openDevice(root.device, true), /取消/)
  assert.equal(sys.attempts, 1)
  sys.mounts = [mount]
  assert.equal((await openDevice(root.device, false)).info.path, folder)
  await devices.forget(root.device.id)
  assert.equal((await devices.read()).automatic, undefined)
  assert.deepEqual((await devices.read()).devices, [])
})
test('访达文件和下载位置也绑定原共享，换掉同路径的卷时不可恢复写入', async (t) => {
  const { sys, base, folder, share } = await setup(t)
  const file = join(folder, '文件')
  await writeFile(file, '旧数据')
  const [source, target, local] = await externalRefs([file, folder, base])
  assert.deepEqual(local, { path: base })
  assert.equal(await resolveRef(source), file)
  assert.equal(await resolveRef(target), folder)
  const remote = await identify(share, true, {
    address: 'smb://192.168.1.4/家庭文档',
    path: share,
    adapter: 'utun2',
  })
  const [secure] = await externalRefs([file], remote)
  assert.ok('device' in secure && secure.device.mode === 'vpn')
  await assert.rejects(resolveRef(secure), /没有经过 VPN/)
  sys.mounts[0].host = '192.168.2.1'
  await assert.rejects(resolveRef(source), /已断开/)
  await assert.rejects(resolveRef(target), /已断开/)
  assert.equal(sys.attempts, 0)
})
test('远程设备重连时必须依然走 VPN', async (t) => {
  const { sys, share } = await setup(t)
  const remote = { address: 'smb://192.168.1.4/家庭文档', adapter: 'utun2', path: share }
  const root = await identify(share, true, remote)
  await assert.rejects(openDevice(root.device, true), /没有经过 VPN/)
  await assert.rejects(checked(root), /回家网络已断开/)
  assert.equal(sys.attempts, 0)
})
test('中途暂停，重启后不自动写入，用户继续才完成，并清除已完成的路径记录', async (t) => {
  const { base, folder } = await setup(t)
  const initial = await identify(folder)
  const source = join(base, '文档')
  const bytes = Buffer.alloc(4 * 1024 * 1024, 23)
  await writeFile(source, bytes)
  const paused = Promise.withResolvers<void>()
  const completed = Promise.withResolvers<Job>()
  const queue = new Queue((job) => {
    book.observe(job)
    if (job.status === '传输中' && job.progress > 0 && job.progress < 1) queue.pause(job.id)
    if (job.status === '已暂停') paused.resolve()
  })
  const book = new TransferBook(base, queue, () => initial)
  const id = book.add('上传', '文档', { path: source }, refAt(initial, []))
  await paused.promise
  const queue2 = new Queue((job) => {
    reopened.observe(job)
    if (job.status === '已完成' || job.status === '失败') completed.resolve(job)
  })
  const reopened = new TransferBook(base, queue2, () => undefined)
  reopened.restore()
  assert.equal(queue2.jobs[0].status, '已暂停')
  assert.equal(queue2.jobs[0].progress, 0.25)
  assert.ok(!(await readdir(folder)).includes('文档'))
  queue2.resume(id)
  assert.equal((await completed.promise).status, '已完成')
  assert.deepEqual(await readFile(join(folder, '文档')), bytes)
  assert.equal(await readFile(join(base, 'transfers.json'), 'utf8'), '[]')
})

import { Session } from '../electron/session.ts'
test('自动连接只选择指定位置，断线后不反复弹登录框，原共享重新挂载后自动恢复', async (t) => {
  const { sys, share, base } = await setup(t)
  const devices = new Devices(base)
  const old = new Session(devices, () => {})
  await old.use(await identify(share))
  const id = old.current().device.id
  await old.auto(id)
  const flags: boolean[] = []
  const session = new Session(devices, (ok) => flags.push(ok))
  await session.start()
  assert.equal(session.active?.info.path, share)
  const mount = sys.mounts.pop()!
  await session.poll()
  assert.equal(session.active, undefined)
  assert.match(session.state.issue, /已断开/)
  await session.poll()
  assert.equal(sys.attempts, 1)
  const fresh = join(base, '公共-1')
  await mkdir(fresh)
  sys.mounts.push({ ...mount, path: fresh })
  await session.poll()
  assert.equal(session.current().info.path, fresh)
  assert.equal(session.state.issue, '')
  assert.deepEqual(flags, [true, false, true])
  await session.forget(id)
  const restart = new Session(devices, () => {})
  await restart.start()
  assert.equal(restart.state.info, undefined)
})
test('未启用自动连接不会发起新的登录，重挂同名的其他 SMB 设备保持断开', async (t) => {
  const { sys, share, base } = await setup(t)
  const devices = new Devices(base)
  const session = new Session(devices, () => {})
  await session.use(await identify(share))
  sys.mounts[0].host = '192.168.1.10'
  await session.poll()
  assert.equal(session.active, undefined)
  assert.equal(sys.attempts, 0)
  const restart = new Session(devices, () => {})
  await restart.start()
  assert.equal(restart.state.info, undefined)
})
