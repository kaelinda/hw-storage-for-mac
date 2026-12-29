import assert from 'node:assert/strict'
import { promises as fs, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { copy } from '../electron/transfers.ts'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'hwstorage-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, '资料')
  const target = join(root, '接收')
  await mkdir(source)
  await mkdir(target)
  return { source, target }
}

test('多块文件完整复制，进度单调递增，直到完成才返回 1', async t => {
  const { source, target } = await fixture(t)
  const bytes = Buffer.concat([Buffer.alloc(1024 * 1024, 12), Buffer.alloc(1024 * 1024, 34), Buffer.from('末尾')])
  const file = join(source, 'test.dat')
  await writeFile(file, bytes)
  const seen: number[] = []
  const result = await copy(file, target, p => seen.push(p))
  assert.equal(result, join(target, 'test.dat'))
  assert.deepEqual(await readFile(result), bytes)
  assert.deepEqual(await readFile(file), bytes)
  assert.equal(seen[0], 0)
  assert.equal(seen.at(-1), 1)
  assert.ok(seen.length > 2 && seen.slice(1).every((p, i) => p > seen[i]!))
  assert.deepEqual(await readdir(target), ['test.dat'])
})

test('递归保留空目录、空文件、隐藏文件和中文名称', async t => {
  const { source, target } = await fixture(t)
  await mkdir(join(source, '相册', '空目录'), { recursive: true })
  await writeFile(join(source, '相册', '.说明'), '你好')
  await writeFile(join(source, '空文件'), '')
  const result = await copy(source, target, () => {})
  assert.deepEqual(await readdir(join(result, '相册', '空目录')), [])
  assert.equal(await readFile(join(result, '相册', '.说明'), 'utf8'), '你好')
  assert.equal(await readFile(join(result, '空文件'), 'utf8'), '')
  await assert.rejects(copy(source, target, () => {}), /已有/)
})

test('目标同名时保留原文件，包括传输期间出现的文件', async t => {
  const { source, target } = await fixture(t)
  const file = join(source, 'a')
  const existing = join(target, 'a')
  await writeFile(file, Buffer.alloc(2 * 1024 * 1024))
  await assert.rejects(copy(file, target, p => {
    if (p > 0 && p < 1) writeFileSync(existing, '保留我')
  }))
  await assert.rejects(copy(file, target, () => {}), /已有/)
  assert.equal(await readFile(existing, 'utf8'), '保留我')
  assert.deepEqual(await readdir(target), ['a'])
})

test('禁止复制到子目录，拒绝源目录中的符号链接', async t => {
  const { source, target } = await fixture(t)
  const nested = join(source, '目录')
  await mkdir(nested)
  await assert.rejects(copy(source, nested, () => {}), /子文件夹/)
  await assert.rejects(copy(source, source, () => {}), /子文件夹/)
  await symlink(target, join(nested, '跳转'))
  await assert.rejects(copy(source, target, () => {}), /符号链接/)
  assert.deepEqual(await readdir(target), [])
})

test('任务取消时清理已写入的分块，保留源文件', async t => {
  const { source, target } = await fixture(t)
  const ctrl = new AbortController()
  const file = join(source, 'a')
  await writeFile(file, Buffer.alloc(2 * 1024 * 1024))
  await assert.rejects(copy(source, target, p => {
    if (p > 0 && p < 1) ctrl.abort()
  }, ctrl.signal), { name: 'AbortError' })
  assert.deepEqual(await readdir(target), [])
  assert.equal((await readFile(file)).length, 2 * 1024 * 1024)
  await assert.rejects(copy(file, target, () => {}, ctrl.signal), { name: 'AbortError' })
})

test('模拟不支持硬链接的 SMB 共享，正常传输并防止同名文件抢占', async t => {
  const { source, target } = await fixture(t)
  const unsupported = Object.assign(new Error('SMB'), { code: 'ENOTSUP' })
  t.mock.method(fs, 'link', async (_from: string, path: string) => {
    if (path === join(target, 'b')) await writeFile(path, '其他设备写入')
    throw unsupported
  })
  await writeFile(join(source, 'a'), '我的文件')
  await writeFile(join(source, 'b'), '我的文件')
  const result = await copy(join(source, 'a'), target, () => {})
  assert.equal(await readFile(result, 'utf8'), '我的文件')
  await assert.rejects(copy(join(source, 'b'), target, () => {}), { code: 'EEXIST' })
  assert.equal(await readFile(join(target, 'b'), 'utf8'), '其他设备写入')
  assert.deepEqual((await readdir(target)).sort(), ['a', 'b'])
})

test('模拟共享盘重命名失败，清理空占位文件和临时目录', async t => {
  const { source, target } = await fixture(t)
  t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('SMB'), { code: 'ENOTSUP' }) })
  t.mock.method(fs, 'rename', async () => { throw new Error('重命名失败') })
  const file = join(source, 'a')
  await writeFile(file, '原文件')
  await assert.rejects(copy(file, target, () => {}), /重命名失败/)
  assert.deepEqual(await readdir(target), [])
})

import { discardPartial, type Checkpoint } from '../electron/transfers.ts'

test('断点恢复跨重启、跳过已写的区段、保留空文件夹及多文件内容', async t => {
  const { source, target } = await fixture(t)
  await mkdir(join(source,'0'))
  await writeFile(join(source,'1'), '开头')
  const contents = Buffer.concat([Buffer.alloc(1024 * 1024, 14),Buffer.alloc(1024 * 1024, 39),Buffer.from('结尾')])
  const large = join(source,'2')
  await writeFile(large,contents)
  const checkpoint: Checkpoint = {}
  const ctrl = new AbortController()
  await assert.rejects(copy(source, target, fraction => {
    if(fraction>0) ctrl.abort()
  }, ctrl.signal, checkpoint), {name:'AbortError'})
  assert.deepEqual(await readdir(target),[checkpoint.folder])
  const partial = join(target,checkpoint.folder!,'资料','2')
  const prev = await fs.stat(partial)
  assert.equal(prev.size, 1024*1024)
  const open = fs.open
  const reads: number[] = []
  t.mock.method(fs,'open',async (name: string, flags: number) => {
    const stream = await open(name,flags)
    if (name === large) {
      const original = stream.read.bind(stream)
      t.mock.method(stream, 'read', (...args: [Buffer,number,number,number]) => {
        reads.push(args[3])
        return original(...args)
      })
    }
    return stream
  })
  const saved = JSON.parse(JSON.stringify(checkpoint))
  const result = await copy(source,target,()=>{},undefined,saved)
  assert.equal(reads[0],prev.size)
  assert.deepEqual(await readFile(join(result,'2')),contents)
  assert.deepEqual(await readdir(join(result,'0')),[])
  assert.deepEqual(await readdir(target),['资料'])
  assert.equal(saved.folder,undefined)
})

test('识别相同大小的断点损坏和源文件变更，取消后只释放临时文件', async t => {
  const { source, target } = await fixture(t)
  const file = join(source,'视频.mov')
  const checkpoint: Checkpoint = {}
  const ctrl = new AbortController()
  await writeFile(file, Buffer.alloc(2*1024*1024,1))
  await assert.rejects(copy(file,target,f=>{ if (f>0) ctrl.abort() },ctrl.signal,checkpoint))
  await writeFile(join(target,checkpoint.folder!,'视频.mov'),Buffer.alloc(1024*1024,7))
  await assert.rejects(copy(file,target,()=>{},undefined,checkpoint),/临时副本已变化/)
  await writeFile(file,'新内容')
  await assert.rejects(copy(file,target,()=>{},undefined,checkpoint),/源文件/)
  await assert.rejects(discardPartial(target,{folder:'../资料'}))
  await discardPartial(target,checkpoint)
  assert.deepEqual(await readdir(target),[])
  assert.equal(await readFile(file,'utf8'),'新内容')
})

test('第二次续传遇到突然退出，旧记录不截断新写入的内容',async t=>{
  const {source,target}=await fixture(t)
  const file=join(source,'录像')
  const data=Buffer.concat([Buffer.alloc(1024*1024,1),Buffer.alloc(1024*1024,2),Buffer.alloc(1024*1024,3)])
  await writeFile(file,data)
  const checkpoint:Checkpoint={}
  const stop=new AbortController()
  await assert.rejects(copy(file,target,p=>{ if(p>0) stop.abort() },stop.signal,checkpoint))
  const staged=join(target,checkpoint.folder!,'录像')
  await fs.appendFile(staged,data.subarray(1024*1024,2*1024*1024))
  const result=await copy(file,target,()=>{},undefined,checkpoint)
  assert.deepEqual(await readFile(result),data)
  assert.deepEqual(await readdir(target),['录像'])
})

test('临时目录被其他设备替换后，拒绝续传且取消不清理他人目录',async t=>{
  const {source,target}=await fixture(t)
  const file=join(source,'录像')
  await writeFile(file,Buffer.alloc(2*1024*1024,1))
  const checkpoint:Checkpoint={}
  const stop=new AbortController()
  await assert.rejects(copy(file,target,p=>{ if(p>0) stop.abort() },stop.signal,checkpoint))
  const stage=join(target,checkpoint.folder!)
  await fs.rename(stage,stage+'-old')
  await mkdir(stage)
  await writeFile(join(stage,'其他文件'),'保留')
  await assert.rejects(copy(file,target,()=>{},undefined,checkpoint),/临时副本已变化/)
  await discardPartial(target,checkpoint)
  assert.equal(await readFile(join(stage,'其他文件'),'utf8'),'保留')
})
