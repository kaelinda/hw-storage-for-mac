import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'

const pkg = JSON.parse(await readFile('package.json','utf8'))
const version = pkg.devDependencies.electron
const arch = process.arch
const cache = resolve('node_modules/.cache/local-electron')
const zip = 'electron-v' + version + '-darwin-' + arch + '.zip'
const file = join(cache, zip)
if (existsSync(file)) {
  const checksums = JSON.parse(await readFile('node_modules/electron/checksums.json', 'utf8'))
  if (checksums[zip] !== createHash('sha256').update(await readFile(file)).digest('hex')) {
    throw new Error('Electron 下载文件校验失败')
  }
}
const stage = await mkdtemp(join(tmpdir(), 'hwstorage-app-'))
try {
  await cp('dist', join(stage, 'dist'), { recursive: true })
  await writeFile(join(stage, 'package.json'), JSON.stringify({
    name: pkg.name, productName: pkg.productName, version: pkg.version, main: pkg.main,
  }))
  const [dir] = await packager({
    dir: stage, name: pkg.productName, out: resolve('release',pkg.version), platform: 'darwin', arch,
    appBundleId: 'local.hwstorage.desktop', overwrite: true, asar: true,
    icon: resolve('assets/HWStorage.icns'), prune: false,
    electronVersion: version, electronZipDir: existsSync(file) ? cache : undefined,
    extendInfo: {
      NSLocalNetworkUsageDescription: '通过本地网络访问你选择的家庭存储共享文件夹。',
      NSNetworkVolumesUsageDescription: '浏览和传输你选择的共享文件。',
      CFBundleDevelopmentRegion: 'zh_CN'
    }
  })
  const app = join(dir, pkg.productName + '.app')
  const licenses = join(app, 'Contents/Resources/licenses')
  await mkdir(licenses, { recursive: true })
  for (const dependency of ['electron','vue','lucide-vue-next']) {
    await copyFile('node_modules/' + dependency + '/LICENSE', join(licenses, dependency + '.txt'))
  }
  await copyFile('node_modules/jose/LICENSE.md', join(licenses, 'jose.md'))
  await copyFile('public/OFL.txt', join(licenses, 'OFL.txt'))
  execFileSync('/usr/bin/codesign', ['--force','--deep','--sign','-', app], {stdio:'inherit'})
  execFileSync('/usr/bin/codesign', ['--verify','--deep','--strict',app], {stdio:'inherit'})
  console.log(app)
  const name = [pkg.productName,pkg.version,arch].join('-') + '.zip'
  const archive = resolve('release',pkg.version,name)
  execFileSync('/usr/bin/ditto',['-c','-k','--sequesterRsrc','--keepParent',app,archive])
  const digest = createHash('sha256').update(await readFile(archive)).digest('hex')
  await writeFile(archive + '.sha256',digest + '  ' + name + '\n')
  console.log(archive)
} finally {
  await rm(stage, { recursive: true, force: true })
}
