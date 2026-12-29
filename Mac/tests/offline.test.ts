import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { OfflineStore } from '../electron/offline.ts'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'hwstorage-offline-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const base = join(root, '离线副本')
  const source = join(root, '原始文件.txt')
  await writeFile(source, '原件')
  return { root, base, source, store: new OfflineStore(base) }
}

test('重启后可离线预览，释放副本保留更新后的原件', async t => {
  const { base, source, store } = await fixture(t)
  assert.deepEqual(await store.list(), [])
  const progress: number[] = []
  const item = await store.save(source, n => progress.push(n))
  assert.equal(item.source, source)
  assert.equal(item.name, '原始文件.txt')
  assert.equal(item.size, Buffer.byteLength('原件'))
  assert.equal(progress.at(-1), 1)
  await unlink(source)
  const reopened = new OfflineStore(base)
  assert.deepEqual(await reopened.list(), [item])
  assert.equal(await readFile(await reopened.file(item.id), 'utf8'), '原件')
  await writeFile(source, '设备上的新版本')
  await reopened.release(item.id)
  assert.equal(await readFile(source, 'utf8'), '设备上的新版本')
  assert.deepEqual(await reopened.list(), [])
  await assert.rejects(reopened.file(item.id), /不存在/)
  await reopened.save(source, () => {})
})

test('拒绝并发重复保存，允许不同目录的同名文件', async t => {
  const { root, base, source, store } = await fixture(t)
  const save = () => store.save(source, () => {})
  const results = await Promise.allSettled([save(), save()])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  await assert.rejects(save(), /已有离线副本/)
  const other = join(root, '其他')
  await mkdir(other)
  const file = join(other, '原始文件.txt')
  await writeFile(file, '')
  const item = await store.save(file, () => {})
  assert.equal(item.size, 0)
  assert.equal((await store.list()).length, 2)
  assert.equal((await readdir(base)).length, 2)
})

test('拒绝缓存目录的上级文件夹和软链，取消时不留临时文件', async t => {
  const { root, source, base, store } = await fixture(t)
  const link = join(root, '链接')
  await symlink(source, link)
  for (const path of [root, link]) await assert.rejects(store.save(path, () => {}), /普通文件/)
  const controller = new AbortController()
  await writeFile(source, Buffer.alloc(2 * 1024 * 1024))
  await assert.rejects(store.save(source, p => {
    if (p > 0 && p < 1) controller.abort()
  }, controller.signal), { name: 'AbortError' })
  assert.deepEqual(await readdir(base), [])
  assert.equal((await readFile(source)).length, 2 * 1024 * 1024)
})

test('无效 ID、损坏的元数据与符号链接都不能读取或删除原件', async t => {
  const { root, source, base, store } = await fixture(t)
  async function rejects(id: string) {
    await assert.rejects(store.file(id), /损坏/)
    await assert.rejects(store.release(id), /损坏/)
    assert.equal(await readFile(source, 'utf8'), '原件')
  }
  await rejects('../')
  await rejects(source)
  const item = await store.save(source, () => {})
  const path = await store.file(item.id)
  const meta = join(base, item.id, 'info.json')
  const info = await readFile(meta)
  await writeFile(meta, JSON.stringify({ source: '../原始文件.txt', savedAt: 1 }))
  await rejects(item.id)
  assert.deepEqual(await store.list(), [])
  await writeFile(meta, info)
  await unlink(path)
  await symlink(source, path)
  await rejects(item.id)
  const linkedId = 'a'.repeat(64)
  await symlink(root, join(base, linkedId))
  await rejects(linkedId)
})

test('文件夹缓存离线可浏览和导出，刷新失败保留旧版，释放不影响源文件夹', async t=>{
  const { root, base, store } = await fixture(t)
  const path = join(root,'照片')
  await mkdir(join(path,'2026'),{recursive:true})
  const source = join(path,'2026','图')
  await writeFile(source,'第一版')
  const item = await store.save(path,()=>{})
  assert.equal(item.folder,true)
  assert.equal(item.size,9)
  await writeFile(source,'第二版')
  await symlink(root,join(path,'坏链接'))
  await assert.rejects(store.save(path,()=>{},undefined,true))
  assert.equal(await readFile(await store.file(item.id,['2026','图']),'utf8'),'第一版')
  await unlink(join(path,'坏链接'))
  await store.save(path,()=>{},undefined,true)
  const offline = new OfflineStore(base)
  await writeFile(source,'新版本')
  assert.equal((await offline.browse(item.id,['2026'])).entries[0].name,'图')
  assert.equal(await readFile(await offline.file(item.id,['2026','图']),'utf8'),'第二版')
  await assert.rejects(offline.file(item.id,['..']))
  await assert.rejects(offline.browse(item.id,['..']))
  await offline.release(item.id)
  assert.equal(await readFile(source,'utf8'),'新版本')
  assert.deepEqual(await readdir(base),[])
})
