import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createFolder, list, location, within } from '../electron/files.ts'

test('文件列表可进入子目录，跳过隐藏文件、链接和不可读项', async t => {
  const base = await mkdtemp(join(tmpdir(),'hw-files-'))
  t.after(() => rm(base, { recursive:true, force:true }))
  const { path } = await location(base, false)
  await createFolder(path, [], '家庭相册')
  await writeFile(join(path, '家庭相册', '中文文件.txt'), 'data')
  await writeFile(join(path, '.hidden'), '')
  await symlink('家庭相册', join(path,'链接'))
  const root = await list(path, [])
  assert.equal(root.omitted, 1)
  assert.equal(root.entries.length, 1)
  assert.equal(root.entries[0].folder, true)
  const sub = await list(path, ['家庭相册'])
  assert.equal(sub.entries[0].size,4)
  assert.equal(sub.entries[0].name,'中文文件.txt')
  await assert.rejects(within(path, ['链接','中文文件.txt']))
  await assert.rejects(createFolder(path, [], '家庭相册'), {code:'EEXIST'})
})
test('限制在用户选择的目录内，不能借助路径或链接在外面新建文件夹', async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(),'hw-limits-')))
  t.after(() => rm(base, {recursive:true, force:true}))
  await createFolder(base, [], 'share')
  const root = join(base, 'share')
  await symlink(base,join(root, 'external'))
  for (const name of ['..', '../other', '/tmp', '.', '', 'a/b']) {
    await assert.rejects(within(root, [name]))
    await assert.rejects(createFolder(root, [], name))
  }
  await assert.rejects(createFolder(root, ['external'], 'no'))
})

import { mkdir, readFile, readdir } from 'node:fs/promises'
import { moveItems, purgeItem, removed, removeItems, renameItem, restoreItem, selected } from '../electron/manage.ts'
test('多选移动、重命名、回收、恢复和永久清理只影响所选数据', async t=>{
  const root = await realpath(await mkdtemp(join(tmpdir(),'hw-manage-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  await mkdir(join(root,'新家'))
  await mkdir(join(root,'相册'))
  await writeFile(join(root,'相册','照片'),'照片')
  await writeFile(join(root,'记录'),'数据')
  assert.deepEqual(await removed(root),[])
  assert.equal((await readdir(root)).length,3)
  await renameItem(root,[],'记录','报表')
  await assert.rejects(renameItem(root,[],'报表','../其他'))
  await assert.rejects(moveItems(root,[],['相册'],['相册']))
  await moveItems(root,[],['相册','报表'],['新家'])
  await removeItems(root,['新家'],['相册','报表'])
  assert.deepEqual(await readdir(join(root,'新家')),[])
  assert.deepEqual((await list(root,[])).entries.map(e=>e.name),['新家'])
  const trash = await removed(root)
  assert.equal(trash.length,2)
  await restoreItem(root,trash.find(t=>t.folder)!.id)
  assert.equal(await readFile(join(root,'新家','相册','照片'),'utf8'),'照片')
  await writeFile(join(root,'新家','报表'),'新文件')
  const deleted = trash.find(t=>!t.folder)!
  await assert.rejects(restoreItem(root,deleted.id),/已有/)
  await purgeItem(root,deleted.id)
  assert.deepEqual(await removed(root),[])
  assert.equal(await readFile(join(root,'新家','报表'),'utf8'),'新文件')
})
test('拒绝根目录、同名覆盖、回收站软链及跨目录操作，批量移动先检查所有目标',async t=>{
  const base = await realpath(await mkdtemp(join(tmpdir(),'hw-unsafe-')))
  t.after(()=>rm(base,{recursive:true,force:true}))
  const root = join(base,'根')
  await mkdir(join(root,'目标'),{recursive:true})
  await writeFile(join(root,'目标','a'),'旧')
  await writeFile(join(root,'a'),'新')
  await writeFile(join(root,'b'),'保留')
  await symlink(base,join(root,'逃逸'))
  await symlink(base,join(root,'.hwstorage-trash'))
  for (const bad of [[],['..'],[''],['/'],['../根'],['逃逸'],['a','a']]) await assert.rejects(selected(root,[],bad))
  await assert.rejects(renameItem(root,[],'b','a'))
  await assert.rejects(moveItems(root,[],['b','a'],['目标']))
  await assert.rejects(moveItems(root,[],['a'],['逃逸']))
  await assert.rejects(removeItems(root,[],['a']))
  await assert.rejects(purgeItem(root,'..'))
  assert.equal(await readFile(join(root,'b'),'utf8'),'保留')
  assert.equal(await readFile(join(root,'目标','a'),'utf8'),'旧')
  assert.equal(await readFile(join(root,'a'),'utf8'),'新')
})
