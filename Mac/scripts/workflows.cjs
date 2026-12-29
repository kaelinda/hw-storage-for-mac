// Only local data, simulated system dialogs and an isolated Electron profile.
const { join } = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')

module.exports = async function workflows(ctx) {
  const { win, app, login, work, share, downloads, run, click, fill, until, shot, page, select, respond, tray } =
    ctx
  const text = (scope, name) =>
    run(
      'Array.from(document.querySelectorAll(' +
        JSON.stringify(scope + ' button') +
        ')).find(el=>el.textContent.trim()===' +
        JSON.stringify(name) +
        ').click()'
    )
  const at = (name) => '[title="' + name + '"].file'
  const row = (name) => 'tbody tr:has(' + at(name) + ')'
  const visible = (name) => until('!!document.querySelector(' + JSON.stringify(at(name)) + ')')
  const check = (name) => click(row(name) + ' input')
  const exists = (name) => fs.existsSync(join(share, name))
  const value = (name) => fs.readFileSync(join(share, name), 'utf8')
  const read = (key) => 'document.body.innerText.includes(' + JSON.stringify(key) + ')'
  const hasJob = (operation, name) =>
    until(
      'window.storage.jobs().then(jobs=>jobs.some(j=>j.operation===' +
        JSON.stringify(operation) +
        ' && j.name===' +
        JSON.stringify(name) +
        '))'
    )
  const taskDone = () =>
    until("window.storage.jobs().then(jobs=>jobs.every(job=>!['传输中','等待中'].includes(job.status)))")
  const fitting = async () => {
    const overflow = await run(
      "Array.from(document.querySelectorAll('main,aside,.batch,.pick-list,.toolbar,.row-line,.scroll,.item,.settings')).filter(el=>el.scrollWidth>el.clientWidth+2 && el.clientWidth>0).map(el=>[el.className,el.scrollWidth-el.clientWidth])"
    )
    assert.deepEqual(overflow, [])
  }
  await click('[data-view=connect]')
  await until("!!document.querySelector('.reopen .lucide-laptop')")
  await shot('recent')
  await click('.reopen:has(.lucide-laptop)')
  await visible('旅行清单.txt')
  await click('[data-view=settings]')
  await until("document.querySelectorAll('.settings-pane .item-content').length===2")
  await click('.row-line:has(.lucide-laptop) input')
  await until('window.storage.devices().then(data=>data.automatic===data.devices[0].id)')
  await shot('settings')
  await click('.row-line:has(.lucide-laptop) input')
  await until('window.storage.devices().then(data=>!data.automatic)')
  assert.equal(login.openAtLogin, false)
  if (app.isPackaged) {
    await click('#login-start')
    await until('window.storage.loginSettings().then(s=>s.enabled)')
    assert.equal(login.openAtLogin, true)
    await click('#login-start')
    await until('window.storage.loginSettings().then(s=>!s.enabled)')
    assert.equal(login.openAtLogin, false)
  } else assert.ok(await run("document.querySelector('#login-start').disabled"))
  await click('[data-view=files]')
  await visible('旅行清单.txt')
  await check('旅行清单.txt')
  await check('相机使用说明.txt')
  await until(read('已选 2 项'))
  await fitting()
  await shot('selection')
  await text('.batch', '复制到')
  await until("document.querySelectorAll('.pick-list button').length===3")
  await text('.pick-list', '测试目录')
  await until(
    "document.querySelector('.pick-heading').innerText.includes('测试目录') && !document.querySelector('.picker .primary').disabled"
  )
  await click('.picker .primary')
  await hasJob('复制', '相机使用说明.txt')
  await taskDone()
  assert.equal(value('测试目录/旅行清单.txt'), '来自 Mac 的文件')
  assert.equal(value('测试目录/相机使用说明.txt'), '本地测试文件')
  await click(at('测试目录'))
  await visible('旅行清单.txt')
  await run(
    'document.querySelector(' +
      JSON.stringify(row('旅行清单.txt')) +
      ").dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:613,clientY:194}))"
  )
  await until('!!document.querySelector(".file-menu")')
  await fitting()
  await shot('file-menu')
  await text('.file-menu', '重命名')
  await fill('dialog[open] input', '准备出发.txt')
  await click('dialog[open] .primary')
  await visible('准备出发.txt')
  assert.equal(value('测试目录/准备出发.txt'), '来自 Mac 的文件')
  await check('准备出发.txt')
  respond(0)
  await text('.batch', '删除')
  await wait(80)
  assert.ok(exists('测试目录/准备出发.txt'))
  respond(1)
  await text('.batch', '删除')
  await until(read('已移到 HWStorage 废纸篓'))
  assert.ok(!exists('测试目录/准备出发.txt'))
  await click('.bin')
  await until("!!document.querySelector('[title=永久删除]')")
  await shot('trash')
  await text('.item', '还原')
  await until(read('废纸篓为空'))
  assert.ok(exists('测试目录/准备出发.txt'))
  await click('header [title=返回]')
  await visible('准备出发.txt')
  await click('[aria-label=上一级]')
  await visible('测试目录')
  await click(row('测试目录') + ' [title=存为离线副本]')
  await until(read('离线保存完成'))
  fs.renameSync(join(share, '测试目录'), join(share, '临时断开'))
  await click('[data-view=offline]')
  await until("!!document.querySelector('.item .title')")
  await click('.item .title')
  await until(read('准备出发.txt'))
  await shot('offline-folder')
  select(downloads)
  await text('.batch', '导出此文件夹')
  await hasJob('导出', '测试目录')
  await taskDone()
  assert.equal(fs.readFileSync(join(downloads, '测试目录', '准备出发.txt'), 'utf8'), '来自 Mac 的文件')
  await click('[title=返回离线列表]')
  await click('[title=释放本地空间]')
  await until(read('还没有离线副本'))
  fs.renameSync(join(share, '临时断开'), join(share, '测试目录'))
  await click('[data-view=files]')
  await visible('测试目录')
  const drag = (name, destination, copy) =>
    run(`(()=>{
    const transfer=new DataTransfer()
    const send=(selector,type)=>document.querySelector(selector).dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:transfer,altKey:${copy}}))
    send(${JSON.stringify(row(name))},'dragstart')
    send(${JSON.stringify(row(destination))},'dragover')
    send(${JSON.stringify(row(destination))},'drop')
  })()`)
  await drag('旅行清单.txt', '家庭视频', true)
  await until("window.storage.jobs().then(jobs=>jobs.filter(j=>j.operation==='复制').length===3)")
  await taskDone()
  assert.ok(exists('家庭视频/旅行清单.txt') && exists('旅行清单.txt'))
  await drag('旅行清单.txt', '手机照片', false)
  await until(read('已移动 1 项'))
  assert.ok(exists('手机照片/旅行清单.txt') && !exists('旅行清单.txt'))
  // Load a real local file into a FileList for the sandboxed webUtils bridge.
  const importPath = join(work, '拖入文件.txt')
  fs.writeFileSync(importPath, '来自拖放')
  page.debugger.attach('1.3')
  try {
    await run(
      "(()=>{const f=document.createElement('input'); f.type='file'; f.id='import-test'; document.body.appendChild(f)})()"
    )
    const { root } = await page.debugger.sendCommand('DOM.getDocument')
    const { nodeId } = await page.debugger.sendCommand('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '#import-test',
    })
    await page.debugger.sendCommand('DOM.setFileInputFiles', { files: [importPath], nodeId })
    await run(`(()=>{
      const f=document.getElementById('import-test')
      const transfer=new DataTransfer()
      transfer.items.add(f.files[0])
      document.querySelector('.file-scroll').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}))
      f.remove()
    })()`)
  } finally {
    page.debugger.detach()
  }
  await visible('拖入文件.txt')
  assert.equal(value('拖入文件.txt'), '来自拖放')
  let dragged
  page.startDrag = (options) => {
    dragged = options
  }
  await run(
    'document.querySelector(' +
      JSON.stringify(row('拖入文件.txt') + ' [title="下载到 Mac"]') +
      ").dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()}))"
  )
  for (let i = 0; i < 30 && !dragged; i++) await wait(50)
  assert.equal(dragged?.file, join(share, '拖入文件.txt'))
  assert.equal(dragged?.icon.isEmpty(), false)
  const command = (key) =>
    run(
      "document.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,metaKey:true,key:" +
        JSON.stringify(key) +
        '}))'
    )
  await command('Escape')
  await check('相机使用说明.txt')
  await command('c')
  await click(at('手机照片'))
  await visible('旅行清单.txt')
  await command('v')
  await visible('相机使用说明.txt')
  assert.equal(value('手机照片/相机使用说明.txt'), value('相机使用说明.txt'))
  await check('相机使用说明.txt')
  await command('x')
  await command('ArrowUp')
  await visible('家庭视频')
  await click(at('家庭视频'))
  await visible('旅行清单.txt')
  await command('v')
  await visible('相机使用说明.txt')
  assert.ok(!exists('手机照片/相机使用说明.txt'))
  assert.equal(value('家庭视频/相机使用说明.txt'), value('相机使用说明.txt'))
  await command('ArrowUp')
  await visible('家庭视频')
  await click('thead th:nth-child(2) button')
  await click('thead th:nth-child(2) button')
  assert.equal(await run("!!document.querySelector('tbody tr:first-child .folder')"), true)
  console.log(
    'PASS: device history, keyboard shortcuts, sort, multi-select, copy, rename, cancel deletion, trash/restore, folder offline/export, internal & native file drops'
  )

  win.setSize(1080, 714)
  const source = join(work, '工作文档')
  fs.mkdirSync(source)
  fs.writeFileSync(join(source, '清单.md'), '版本一')
  await click('[data-view=backup]')
  await until("!!document.querySelector('.backup-start .primary')")
  await shot('backup-intro')
  await click('.backup-start .primary')
  select(source)
  await click('.path-btn')
  await until("document.querySelector('#backup-name').value==='工作文档备份'")
  select(null)
  await click('.path-btn')
  await until("!document.querySelector('.path-btn').disabled")
  await click('.path-btn:has(.lucide-hard-drive)')
  await until("document.querySelectorAll('dialog[open] .pick-list button').length>0")
  await text('.pick-list', '测试目录')
  await until("!document.querySelector('.picker .primary').disabled")
  await click('[title=上一级目录]')
  await until("!document.querySelector('.picker .primary').disabled")
  await click('dialog[open] .plain')
  await wait(60)
  assert.equal((await run('window.storage.backups()')).length, 0)
  assert.equal(exists('工作文档备份'), false)
  await fitting()
  await shot('backup-new')
  await click('.backup-form .primary')
  await until(read('新增 1'))
  const saved = '工作文档备份/最新/清单.md'
  assert.equal(value(saved), '版本一')
  fs.writeFileSync(join(source, '清单.md'), '版本二')
  await text('.plan', '立即备份')
  await until(read('更新 1'))
  assert.equal(value(saved), '版本二')
  await shot('backup')
  await run(
    "((s)=>{ s.value='360'; s.dispatchEvent(new Event('change')) })(document.querySelector('.plan select'))"
  )
  await until('window.storage.backups().then(list=>list[0].minutes===360)')
  await until(
    "document.querySelector('.plan select')?.value==='360' && document.querySelector('.plan .plain')?.disabled===false"
  )
  fs.unlinkSync(join(source, '清单.md'))
  await text('.plan', '立即备份')
  await until(read('新增 0 · 更新 0'))
  assert.equal(value(saved), '版本二')
  await click('.plan [role=switch]')
  await until(read('手动备份'))
  await until("!document.querySelector('.plan [title=移除计划]').disabled")
  await click('.plan [title=移除计划]')
  await until("!!document.querySelector('.backup-start')")
  assert.equal(value(saved), '版本二')

  // Ensure a retry after name conflict and a genuine pause while the copy is in flight.
  await click('[data-view=files]')
  await visible('拖入文件.txt')
  select(importPath)
  await click('.toolbar .primary')
  await click('[data-view=jobs]')
  await until("!!document.querySelector('[title=重试]')")
  fs.renameSync(join(share, '拖入文件.txt'), join(share, '旧文件.txt'))
  await click('[title=重试]')
  await until("!document.querySelector('[title=重试]')")
  await taskDone()
  assert.equal(value('拖入文件.txt'), '来自拖放')
  const movie = join(work, '短片.mov')
  fs.writeFileSync(movie, Buffer.alloc(12 * 1024 * 1024, 39))
  const origOpen = fs.promises.open
  fs.promises.open = async (name, ...options) => {
    const file = await origOpen(name, ...options)
    if (name === movie) {
      const read = file.read.bind(file)
      file.read = async (...args) => {
        await wait(65)
        return read(...args)
      }
    }
    return file
  }
  try {
    select(movie)
    await click('[data-view=files]')
    await visible('旧文件.txt')
    await click('.toolbar .primary')
    await click('[data-view=jobs]')
    await until("document.querySelector('.item progress')?.value>0")
    await click('[title=暂停]')
    await until("!!document.querySelector('[title=继续]')")
    const fraction = await run("document.querySelector('.item progress').value")
    assert.ok(fraction > 0 && fraction < 1 && !exists('短片.mov'))
    await fitting()
    await shot('pause')
    await click('[title=继续]')
    await taskDone()
    assert.deepEqual(fs.readFileSync(movie), fs.readFileSync(join(share, '短片.mov')))
  } finally {
    fs.promises.open = origOpen
  }
  assert.ok(tray && !tray.isDestroyed())
  let menu
  tray.popUpContextMenu = (m) => {
    menu = m
  }
  tray.emit('click')
  assert.ok(menu.items.some((item) => item.label === '退出 HWStorage'))
  win.close()
  assert.equal(win.isDestroyed(), false)
  menu.items.find((item) => item.label === '自动备份').click()
  await until("!!document.querySelector('.backup-start')")
  assert.equal((await run('window.storage.jobs()')).filter((job) => job.status !== '已完成').length, 0)
  assert.equal(login.openAtLogin, false)
  console.log(
    'PASS: one-way scheduled plan, versions, source deletion retained, retry, pause/resume, menu bar and hide/reopen'
  )
}
