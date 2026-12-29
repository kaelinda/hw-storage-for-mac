// Chromium may flush preferences after Electron's quit event. Remove the test
// profile from the parent process only once all application code has exited.
const { mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { spawnSync } = require('node:child_process')
const mode = process.argv[2]
if (!['local','packaged','readonly','restart'].includes(mode)) throw new Error('请选择窗口测试类型。')
const dir = mkdtempSync(join(tmpdir(),'hwstorage-window-'))
try {
  const script = join(__dirname, ['readonly','restart'].includes(mode) ? mode + '.cjs' : 'smoke.cjs')
  for (const phase of mode === 'restart' ? ['start','resume'] : ['']) {
    const result = spawnSync(require('electron'), [script,phase], {
      stdio:'inherit',timeout:120_000,killSignal:'SIGKILL',
      env:{ ...process.env, HWSTORAGE_TEST_PARENT:dir, PACKAGED_TEST:mode === 'packaged' ? '1' : '' }
    })
    if (result.error) throw result.error
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1
      break
    }
  }
} finally {
  rmSync(dir,{recursive:true,force:true})
}
