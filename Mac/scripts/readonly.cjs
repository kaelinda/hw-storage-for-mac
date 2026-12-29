// Opt-in, real mounted share. Only list metadata, never preview or transfer a file.
const { app, ipcMain, dialog, shell } = require('electron')
const childProcess = require('node:child_process')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const net = require('node:net')
const fs = require('node:fs')
const { setTimeout: wait } = require('node:timers/promises')
const assert = require('node:assert/strict')

const work = fs.mkdtempSync(join(process.env.HWSTORAGE_TEST_PARENT || tmpdir(),'hwstorage-readonly-'))
app.setPath('userData', work)
app.setActivationPolicy('prohibited')
const allowed = new Set(['session','devices','mounts','account','remote','suggestions','checkRemote','connect','choose','list','jobs','offline'])
const attempted = []
let mount, address
const block = () => { attempted.push('blocked'); throw Error('只读测试禁止此操作') }
// The only app data allowed to change is the empty, disposable test profile.
const { relative, isAbsolute } = require('node:path')
const profile = fs.realpathSync(work)
function localOnly(path) {
  if (typeof path !== 'string') return block()
  if (![work,profile].some(base=>{
    const name = relative(base,path)
    return name!=='..' && !name.startsWith('../') && !isAbsolute(name)
  })) return block()
}
for (const method of ['open','readFile','writeFile','mkdir','mkdtemp','rm','unlink','rmdir','rename','copyFile','link']) {
  const original = fs.promises[method]
  fs.promises[method] = function(path,...args) {
    localOnly(path)
    if (['rename','copyFile','link'].includes(method)) localOnly(args[0])
    return original.call(this,path,...args)
  }
}
for (const method of ['writeFileSync','renameSync']) {
  const original=fs[method]
  fs[method]=function(path,...args) {
    localOnly(path)
    if (method==='renameSync') localOnly(args[0])
    return original.call(this,path,...args)
  }
}
const handle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (key,fn) => handle(key,(event,...args) => {
  if (!allowed.has(key)) return block()
  if (key === 'choose' && (!mount || args[0] !== mount)) return block()
  if (['connect','checkRemote'].includes(key) && (!address || args[0] !== address)) return block()
  if (key === 'list' && (!mount || args[0].length > 1)) return block()
  return fn(event,...args)
})
const exec = childProcess.execFile
childProcess.execFile = (command, args, ...rest) => {
  if (command === '/usr/bin/osascript' && args[0] === '-l' && args[1] === 'JavaScript' &&
      args[3].includes('NSURLVolumeURLForRemountingKey')) return exec(command,args,...rest)
  if (command === '/sbin/route' && args[0] === '-n' && args[1] === 'get') return exec(command,args,...rest)
  return block()
}
dialog.showOpenDialog = shell.openPath = shell.openExternal = net.createConnection = block
const timeout = setTimeout(() => { console.error('只读检查超时'); app.exit(1) }, 35000)
if (!process.env.HWSTORAGE_TEST_PARENT) app.on('quit', () => fs.rmSync(work,{recursive:true,force:true}))
dialog.showErrorBox = (title,message) => {
  console.error('Electron main-process error',title,message)
  process.exit(1)
}
app.once('browser-window-created', (_e, win) => {
  win.show = () => {}
  const page = win.webContents
  page.setBackgroundThrottling(false)
  const run = exp => page.executeJavaScript(exp)
  const click = sel => run('document.querySelector(' + JSON.stringify(sel) + ').click()')
  async function until(predicate) {
    for (let i=0;i<90;i++) {
      if (await run(predicate)) return
      await wait(80)
    }
    throw Error('窗口状态不符')
  }
  let step = '读取挂载卷'
  page.once('did-finish-load', async () => {
    try {
      const mounts = await run('window.storage.mounts()')
      if (mounts.length !== 1) throw Error('请仅保留目标共享盘')
      mount = mounts[0]
      step = '核对根目录'
      const names = fs.readdirSync(mount, { withFileTypes:true }).filter(it => !it.name.startsWith('.') && (it.isDirectory() || it.isFile()))
      assert.ok(names.length)
      const stats = fs.statfsSync(mount)
      await until("document.querySelectorAll('.choose-folder button').length===2")
      await click('.choose-folder button:last-child')
      await until("!!document.querySelector('footer')")
      const entries = await run("Array.from(document.querySelectorAll('tbody .file span'), el=>el.textContent)")
      assert.deepEqual(entries.sort(), names.map(n=>n.name).sort())
      const listing = await run("window.storage.list([])")
      assert.ok(Math.abs(listing.free-stats.bavail*stats.bsize) < 1024*1024*64)
      step = '筛选、排序和刷新'
      await run("const search=document.querySelector('.search input');search.value='__HWStorage_absent_name__';search.dispatchEvent(new Event('input'))")
      await until("document.querySelectorAll('tbody tr').length===0")
      await click('.empty .link')
      await until("document.querySelectorAll('tbody tr').length>0")
      await click('thead th:first-child button')
      await click('[aria-label=刷新]')
      await until("!!document.querySelector('footer') && !document.querySelector('.spin')")
      let nested = false
      if (names.some(it=>it.isDirectory())) {
        step = '查看一级目录并返回'
        await run("document.querySelector('tbody .file .folder').closest('button').click()")
        await until("!!document.querySelector('footer') && document.querySelectorAll('.crumbs button').length===2")
        await click('[aria-label=上一级]')
        await until("!!document.querySelector('footer') && document.querySelectorAll('.crumbs button').length===1")
        nested = true
      }
      step = '从已挂载的共享中导入地址'
      const suggestions = await run("window.storage.suggestions()")
      assert.equal(suggestions.length,1)
      address = suggestions[0]
      await click('[data-view=remote]')
      await until("!!document.querySelector('.address-title button')")
      await click('.address-title button')
      assert.equal(await run("document.querySelector('#remote-input').value"),address)
      step = '验证直连网络不发起远程访问'
      await click('.remote-fields .primary')
      await until("!!document.querySelector('.diagnosis.direct')")
      await click('.diagnosis.direct button')
      await until("!!document.querySelector('.welcome .address input')")
      assert.equal(await run("document.querySelector('.welcome .address input').value"),address)
      step = '复用已挂载卷'
      await click('.address-form button')
      await until("!!document.querySelector('footer') && document.querySelectorAll('tbody tr').length>0")
      assert.equal(await run("document.querySelector('.toolbar span').title"),fs.realpathSync(mount))
      assert.equal(attempted.length,0)
      assert.equal((await run('window.storage.jobs()')).length,0)
      assert.ok(!fs.existsSync(join(work,'remote.json')))
      console.log('PASS',JSON.stringify({rootEntries:names.length,nested,capacity:true,imported:true,route:'direct',
        reused:true,connectionAttempts:0,transfers:0,blockedOperations:attempted.length}))
      clearTimeout(timeout)
      app.exit(0)
    } catch {
      console.error('FAIL',step,'拦截操作数',attempted.length)
      app.exit(1)
    }
  })
})
require('../release/' + require('../package.json').version + '/HWStorage-darwin-' + process.arch + '/HWStorage.app/Contents/Resources/app.asar/dist/main.cjs')
