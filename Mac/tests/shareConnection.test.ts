import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { test, type TestContext } from 'node:test'
import { connect, mountedShares } from '../electron/shareConnection.ts'

function mockSystem(t: TestContext, mountResult = '/Volumes/家庭共享/', volumes: unknown[] = []) {
  const requests: string[][] = []
  t.mock.method(childProcess, 'execFile', (
    file: string, args: string[], callback: (error: null, stdout: string) => void,
  ) => {
    assert.equal(file, '/usr/bin/osascript')
    requests.push(args)
    callback(null, (args[0] === '-l' ? JSON.stringify(volumes) : mountResult) + '\n')
  })
  return requests
}

test('IP 和主机名由系统弹出共享盘选择窗口，返回真实挂载目录', async t => {
  const calls = mockSystem(t)
  for (const [input, url] of [
    [' 192.0.2.1 ', 'smb://192.0.2.1'],
    ['SMB://MemoSpace.local/', 'smb://memospace.local'],
    ['2001:db8::1', 'smb://[2001:db8::1]'],
  ] as const) {
    assert.equal(await connect(input), '/Volumes/家庭共享')
    assert.equal(calls.at(-1)?.at(-1), url)
  }
  assert.equal(calls.length, 3)
})

test('含中文、空格和引号的共享名独立传参，转义一次', async t => {
  const calls = mockSystem(t)
  const name = '家庭 共享 "A"'
  for (const input of [name, encodeURIComponent(name)]) {
    await connect('smb://example.local/' + input)
    const [flag, script, param] = calls.at(-1)!
    assert.equal(flag, '-e')
    assert.equal(param, 'smb://example.local/' + encodeURIComponent(name))
    assert.ok(!script.includes(name) && !script.includes(param))
  }
})

test('拒绝含凭据、非 SMB 协议、非法地址和多级路径，不调用系统', async t => {
  const calls = mockSystem(t)
  for (const bad of [
    '', ' ', 'smb://', 'smb://x:y@server/a', 'smb://name@server', 'smb://name%40host',
    'smb://host/private?password=x', 'host/share#name', 'https://host', 'file:///tmp',
    '999.0.0.0', 'bad name', 'host/share/subfolder', 'host//', 'host/..', 'host/%2E',
    'host/a%2Fb', 'host/a%5Cb', 'host/%00', 'host/%FE', 'server;echo',
  ]) await assert.rejects(connect(bad), /请输入|系统登录窗口/)
  assert.equal(calls.length, 0)
})

test('按服务器和共享名复用现有挂载点，不拼接本地路径', async t => {
  const calls = mockSystem(t, '', [
    { path: '/Volumes/家庭共享', host: 'other.local', share: '家庭共享' },
    { path: '/Volumes/个人', host: 'Home.local', share: '个人' },
    { path: '/Volumes/家庭共享-1', host: 'Home.local', share: '家庭共享' },
  ])
  assert.deepEqual(await mountedShares(), ['/Volumes/家庭共享', '/Volumes/个人', '/Volumes/家庭共享-1'])
  assert.equal(await connect('smb://home.local/家庭共享/'), '/Volumes/家庭共享-1')
  assert.ok(calls.every(args => args[0] === '-l'))
})

test('系统取消登录显示中文提示', async t => {
  mockSystem(t, '-128')
  await assert.rejects(connect('nas.local'), /取消连接/)
})

test('服务端没有可用共享时提醒检查网络邻居', async t => {
  mockSystem(t, '-5998')
  await assert.rejects(connect('nas.local'), /网络邻居/)
})
