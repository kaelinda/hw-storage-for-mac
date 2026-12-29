// Launch the actual signed executable with an empty, temporary macOS profile.
// Only check this process and its children. Never terminate an existing HWStorage.
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, rmSync, existsSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { spawn, execFileSync } = require('node:child_process')
const { setTimeout: wait } = require('node:timers/promises')
const { once } = require('node:events')
const { version } = require('../package.json')
const bundle = resolve('release', version, 'HWStorage-darwin-' + process.arch, 'HWStorage.app')
const executable = join(bundle, 'Contents/MacOS/HWStorage')
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 6000 }).trim()
const profile = mkdtempSync(join(realpathSync(tmpdir()), 'hwstorage-binary-'))
async function verify() {
  let proc
  try {
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle])
    assert.equal(
      run('/usr/bin/plutil', [
        '-extract',
        'CFBundleShortVersionString',
        'raw',
        join(bundle, 'Contents/Info.plist'),
      ]),
      version
    )
    proc = spawn(executable, ['--user-data-dir=' + profile], { stdio: 'inherit' })
    await once(proc, 'spawn')
    const inspect = (expression) =>
      run('/usr/bin/osascript', [
        '-l',
        'JavaScript',
        '-e',
        "ObjC.import('AppKit'); const a=$.NSRunningApplication.runningApplicationWithProcessIdentifier(" +
          proc.pid +
          '); ' +
          expression,
      ])
    for (let tries = 0; tries < 35; tries++) {
      await wait(400)
      assert.equal(proc.exitCode, null, '应用在启动时退出')
      const args = run('/bin/ps', ['-ax', '-o', 'ppid=,command=']).split('\n')
      const renderer = args.find(
        (line) =>
          line.trim().startsWith(proc.pid + ' ') &&
          line.includes('--type=renderer') &&
          line.includes('--user-data-dir=' + profile)
      )
      if (!renderer || !existsSync(join(profile, 'offline'))) continue
      const state = JSON.parse(inspect('JSON.stringify({ready:a.finishedLaunching,bundle:a.bundleURL.path.js})'))
      assert.equal(state.bundle, bundle)
      if (!state.ready) continue
      await wait(500)
      assert.equal(proc.exitCode, null)
      assert.equal(inspect('a.terminate'), 'true')
      for (let i = 0; i < 40 && proc.exitCode === null && !proc.signalCode; i++) await wait(100)
      assert.equal(proc.exitCode, 0, '应用未正常退出')
      console.log(
        'PASS: signed HWStorage ' + version + ' executable, private profile, renderer startup and normal exit'
      )
      return
    }
    throw Error('未观察到应用在隔离目录中完成初始化')
  } finally {
    if (proc?.pid && proc.exitCode === null && !proc.signalCode) {
      const closed = once(proc, 'exit')
      proc.kill('SIGKILL')
      await closed
    }
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
  }
}
verify().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
