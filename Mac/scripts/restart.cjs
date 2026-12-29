// Launch two independent Electron processes, with the same temporary profile and local data.
const { app, dialog } = require('electron')
const fs = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')

const stage = process.argv.at(-1)
assert.ok(stage === 'start' || stage === 'resume')
const dir = fs.realpathSync(process.env.HWSTORAGE_TEST_PARENT)
const profile = join(dir, 'profile')
const share = join(dir, '演示共享')
const name = '实测续传.bin'
const target = join(share, name)
const source = join(dir, name)
const journal = join(profile, 'transfers.json')
if (stage === 'start') {
  fs.mkdirSync(profile)
  fs.mkdirSync(share)
  fs.writeFileSync(source, Buffer.concat(Array.from({ length: 24 }, (_, i) => Buffer.alloc(1024 * 1024, i))))
}
app.setPath('userData', profile)
app.setActivationPolicy('prohibited')
require('./fixtures.cjs')(share).visible = true
let approved = false
dialog.showMessageBox = async (_win, options) => {
  assert.match(options.message, /暂停传输并退出/)
  assert.equal(stage, 'start')
  approved = true
  return { response: 1 }
}
dialog.showOpenDialog = async () => {
  assert.equal(stage, 'start')
  return { canceled: false, filePaths: [source] }
}
function fail(e) {
  console.error(e)
  app.exit(1)
}
dialog.showErrorBox = (title, message) => fail([title, message])
const offsets = []
const open = fs.promises.open
fs.promises.open = async (path, ...args) => {
  const file = await open(path, ...args)
  if (path === source) {
    const read = file.read.bind(file)
    file.read = async (...params) => {
      offsets.push(params[3])
      if (stage === 'start') await wait(50)
      return read(...params)
    }
  }
  return file
}
const timeout = setTimeout(() => fail('重启验证超时'), 30000)
app.once('browser-window-created', (_event, win) => {
  win.show = () => {}
  const page = win.webContents
  page.setBackgroundThrottling(false)
  const run = (expression) => page.executeJavaScript(expression)
  async function until(expression) {
    for (let i = 0; i < 160; i++) {
      const result = await run(expression)
      if (result) return result
      await wait(40)
    }
    throw Error('未满足 ' + expression)
  }
  page.once('did-finish-load', async () => {
    try {
      await until('!!window.storage')
      if (stage === 'start') {
        const info = await run('window.storage.choose(' + JSON.stringify(share) + ')')
        await run('window.storage.automatic(' + JSON.stringify(info.id) + ')')
        assert.equal(await run('window.storage.upload([])'), 1)
        await until('window.storage.jobs().then(jobs=>jobs[0]?.progress>0)')
        app.once('will-quit', () => {
          assert.ok(approved)
          assert.equal(JSON.parse(fs.readFileSync(journal, 'utf8'))[0].job.status, '已暂停')
          assert.equal(fs.existsSync(target), false)
          console.log('PASS: confirmed quit during an active upload, saved progress, no final file yet')
          clearTimeout(timeout)
        })
      } else {
        const [saved] = JSON.parse(fs.readFileSync(journal, 'utf8'))
        const path = join(share, saved.checkpoint.folder, name)
        const offset = fs.statSync(path).size
        assert.ok(offset > 0 && offset < fs.statSync(source).size)
        await until('window.storage.session().then(s=>s.info?.network)')
        await until("!!document.querySelector('[data-view=jobs]')")
        await run("document.querySelector('[data-view=jobs]').click()")
        await until("!!document.querySelector('[title=继续]')")
        await wait(200)
        assert.deepEqual(offsets, [])
        assert.equal(fs.statSync(path).size, offset)
        assert.equal(fs.existsSync(target), false)
        await run("document.querySelector('[title=继续]').click()")
        await until("window.storage.jobs().then(jobs=>jobs[0]?.status==='已完成')")
        assert.equal(offsets[0], offset)
        assert.deepEqual(fs.readFileSync(target), fs.readFileSync(source))
        assert.deepEqual(fs.readdirSync(share), [name])
        assert.deepEqual(JSON.parse(fs.readFileSync(journal, 'utf8')), [])
        console.log(
          'PASS: reconnected to simulated share, no automatic write, resumed from ' +
            offset +
            ' bytes, byte-for-byte match'
        )
        clearTimeout(timeout)
      }
      app.quit()
    } catch (e) {
      fail(e)
    }
  })
})
require(
  '../release/' +
    require('../package.json').version +
    '/HWStorage-darwin-' +
    process.arch +
    '/HWStorage.app/Contents/Resources/app.asar/dist/main.cjs'
)
