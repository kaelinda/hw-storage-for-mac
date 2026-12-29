const { app, dialog, Tray } = require('electron')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')

const sandbox = fs.mkdtempSync(join(process.env.HWSTORAGE_TEST_PARENT || tmpdir(), 'hwstorage-smoke-'))
const work = join(sandbox,'我的 Mac')
fs.mkdirSync(work)
const share = join(fs.realpathSync(work), '演示共享')
const downloads = join(work, '下载')
const send = join(work, '旅行清单.txt')
for (const dir of [share,downloads,join(share,'家庭视频'),join(share,'手机照片')]) fs.mkdirSync(dir)
fs.writeFileSync(send,'来自 Mac 的文件')
fs.writeFileSync(join(share,'相机使用说明.txt'), '本地测试文件')
const userData = join(work, 'user-data')
fs.mkdirSync(userData)
app.setPath('userData',userData)
app.setActivationPolicy('prohibited')
const fixture = require('./fixtures.cjs')(share)
const selections = [share,send,downloads]
let reply=1
const login={ openAtLogin:false, wasOpenedAtLogin:false, status:'not-registered' }
// Model the packaged setting without writing to the user's login items.
if (process.env.PACKAGED_TEST) Object.defineProperty(app,'isPackaged',{value:true})
app.getLoginItemSettings=()=>({...login})
app.setLoginItemSettings=opts=>{ Object.assign(login,opts) }
let tray
const originalTooltip=Tray.prototype.setToolTip
Tray.prototype.setToolTip=function(message) {
  tray=this
  return originalTooltip.call(this,message)
}
dialog.showOpenDialog = async () => {
  const selected = selections.shift()
  if (selected===null) return { canceled:true, filePaths:[] }
  if (!selected) throw new Error('Unexpected dialog')
  return { canceled: false, filePaths: [selected] }
}
dialog.showMessageBox = async () => ({ response: reply })
const timeout = setTimeout(()=>{ console.error('测试超时'); app.exit(1) }, 90000)
app.once('browser-window-created', (_event, win) => {
  win.show = () => {}
  const page = win.webContents
  page.setBackgroundThrottling(false)
  const errors = []
  page.on('console-message', details => {
    if (details.level === 'error') { errors.push(details.message); console.error(details.message) }
  })
  const run = exp => page.executeJavaScript(exp)
  const click = selector => run('document.querySelector(' + JSON.stringify(selector) + ').click()')
  const fill = (selector,value) => run('((el)=>{ el.value=' + JSON.stringify(value) +
    '; el.dispatchEvent(new Event("input")) })(document.querySelector(' + JSON.stringify(selector) + '))')
  async function until(expr) {
    for(let i=0;i<90;i++) {
      if(await run(expr)) return
      await wait(80)
    }
    throw Error('等待失败 ' + expr + '\n' + await run('document.body.innerText + String(window.lastToast)'))
  }
  async function shot(name) {
    if (!process.env.SCREENSHOT_DIR) return
    await wait(200)
    const snap = await page.capturePage()
    fs.writeFileSync(join(process.env.SCREENSHOT_DIR,name + '.png'),snap.resize({width:win.getSize()[0]}).toPNG())
  }
  page.once('did-finish-load', async () => {
    try {
      await run("new MutationObserver(ms=>{const msg=document.querySelector('.toast');if(msg)window.lastToast=msg.innerText}).observe(document.body,{childList:true,subtree:true,characterData:true})")
      await until("!!document.querySelector('.welcome .address input')")
      await shot('connect')
      await click('.guide-button')
      await until("!!document.querySelector('dialog.help[open]')")
      await click('.help button')
      await fill('.welcome .address input','https://invalid')
      await click('.address-form button')
      await until("!!document.querySelector('[role=alert]')")
      await click('.choose-folder button')
      await until('document.querySelectorAll("tbody tr").length===3')
      await click('.toolbar .plain')
      await run("let nameField = document.querySelector('.name-input'); nameField.value='测试目录'; nameField.dispatchEvent(new Event('input'))")
      await click('dialog[open] .primary')
      await until('document.querySelectorAll("tbody tr").length===4')
      assert.ok(fs.statSync(join(share,'测试目录')).isDirectory())
      await click('.toolbar .primary')
      await until("document.body.innerText.includes('旅行清单.txt')")
      assert.equal(fs.readFileSync(join(share,'旅行清单.txt'),'utf8'),'来自 Mac 的文件')
      await run("let search = document.querySelector('.search input'); search.value='旅行'; search.dispatchEvent(new Event('input'))")
      await until('document.querySelectorAll("tbody tr").length===1')
      await click('[title="下载到 Mac"]')
      await until("document.body.innerText.includes('下载完成')")
      assert.deepEqual(fs.readFileSync(join(downloads, '旅行清单.txt')),fs.readFileSync(send))
      await click('[title="存为离线副本"]')
      await until("document.body.innerText.includes('离线保存完成')")
      await run("search.value=''; search.dispatchEvent(new Event('input'))")
      await click('[data-view=jobs]')
      await until("document.querySelectorAll('.item .success').length===3")
      await shot('jobs')
      await click('[data-view=offline]')
      await until("!!document.querySelector('[title=释放本地空间]')")
      await click('[title="释放本地空间"]')
      await until("document.body.innerText.includes('还没有离线副本')")
      assert.equal(fs.readFileSync(join(share,'旅行清单.txt'),'utf8'),'来自 Mac 的文件')
      await click('[data-view=files]')
      await until('document.querySelectorAll("tbody tr").length===5')
      win.setSize(860,590)
      await shot('files')
      await click('.file')
      await until("document.body.innerText.includes('没有可显示的文件')")
      await click('[aria-label=上一级]')
      await until('document.querySelectorAll("tbody tr").length===5')
      assert.ok(await run("window.require === undefined && !window.process"))
      await assert.rejects(run("window.storage.list(['..'])"))
      await assert.rejects(run("window.storage.page('file:///')"))
      win.setSize(1080,714)
      await click('[data-view=account]')
      await until("!!document.querySelector('#redirect-uri')?.value")
      await shot('account')
      await assert.rejects(run("window.storage.signIn()"))
      await click('.login-config .address button')
      await until("document.body.innerText.includes('已复制')")
      assert.equal(fixture.copied,await run("document.querySelector('#redirect-uri').value"))
      await fill('#client-id','invalid')
      await click('.login-config .primary')
      await until("!!document.querySelector('.account-screen [role=alert]')")
      await fill('#client-id','123456789')
      await fill('#redirect-uri',await fixture.redirect())
      await click('.login-config .primary')
      await until("document.body.innerText.includes('使用浏览器登录')")
      await run("location.reload()")
      await until("document.querySelector('.profile small')?.textContent==='未登录'")
      await click('[data-view=account]')
      await until("document.body.innerText.includes('使用浏览器登录')")
      await click('.account-screen .primary')
      await until("document.body.innerText.includes('取消登录')")
      await click('.account-screen .plain')
      await until("document.body.innerText.includes('使用浏览器登录')")
      fixture.login = null
      await click('.account-screen .primary')
      await until("document.body.innerText.includes('等待浏览器授权')")
      for (let i=0;i<20 && !fixture.login;i++) await wait(50)
      assert.ok(fixture.login)
      await fixture.authorize()
      await until("document.body.innerText.includes('测试用户') && document.body.innerText.includes('退出登录')")
      assert.deepEqual(Object.keys((await run('window.storage.account()')).identity).sort(),['expiresAt','name'])
      assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(join(userData,'huawei.json')))).sort(),['clientId','redirectUri'])
      await click('.account-screen .plain')
      await until("document.body.innerText.includes('更改配置')")
      await click('.account-screen .plain')
      await click('.login-config .subtle')
      await until("document.body.innerText.includes('已清除本机配置')")
      assert.ok(!fs.existsSync(join(userData,'huawei.json')))
      fixture.visible = true
      await click('[data-view=remote]')
      await until("!!document.querySelector('.address-title button')")
      await fill('#remote-input','203.0.113.25')
      await click('.remote-fields .primary')
      await until("!!document.querySelector('.remote-screen [role=alert]')")
      await click('.address-title button')
      await until("document.querySelector('#remote-input').value.endsWith('/家庭共享')")
      await click('.address-options .inline-action')
      await until("!!document.querySelector('.address-options .saved')")
      await click('[data-view=connect]')
      await click('[data-view=remote]')
      await until("!!document.querySelector('.address-options .saved')")
      await click('.remote-fields .primary')
      await until("!!document.querySelector('.diagnosis.direct')")
      assert.equal(fixture.probes,0)
      await shot('remote-local')
      await click('.diagnosis.direct button')
      await until("document.querySelector('.welcome input')?.value.endsWith('/家庭共享')")
      await click('[data-view=remote]')
      await until("!!document.querySelector('.address-options .saved')")
      fixture.adapter = 'utun13'
      await click('.remote-fields .primary')
      await until("!!document.querySelector('.diagnosis.ready')")
      await shot('remote')
      win.setSize(860,590)
      await shot('remote-small')
      await click('.remote-fields .primary')
      await until("document.body.innerText.includes('远程共享盘') && document.querySelectorAll('tbody tr').length===5")
      assert.equal(fixture.probes,2)
      fixture.adapter = 'en0'
      await click('[aria-label=刷新]')
      await until("document.body.innerText.includes('回家网络已断开')")
      await click('.empty .plain')
      await until("!!document.querySelector('.address-options .saved')")
      await click('.address-options .subtle')
      await until("!document.querySelector('.address-options .saved')")
      assert.ok(!fs.existsSync(join(userData,'remote.json')))
      await click('[data-view=account]')
      await shot('account-small')
      fixture.visible=false
      await require('./workflows.cjs')({win,app,login,work:fs.realpathSync(work),share,downloads,run,click,fill,until,shot,page,
        select:item=>selections.push(item),respond:value=>{reply=value},tray})
      assert.equal(selections.length,0)
      assert.equal(errors.length,0)
      console.log('PASS: local files, transfers, offline, containment, account settings, loopback, simulated sign-in/out and tunnel, route loss, reconnect')
      clearTimeout(timeout)
      app.exit(0)
    } catch (error) {
      console.error(error)
      await shot('failure')
      app.exit(1)
    }
  })
})
if (!process.env.HWSTORAGE_TEST_PARENT) app.on('quit', () => fs.rmSync(sandbox,{recursive:true,force:true}))
dialog.showErrorBox = (title,message) => {
  console.error('Electron main-process error',title,message)
  process.exit(1)
}
require(process.env.PACKAGED_TEST ? '../release/' + require('../package.json').version + '/HWStorage-darwin-' + process.arch + '/HWStorage.app/Contents/Resources/app.asar/dist/main.cjs' : '../dist/main.cjs')
