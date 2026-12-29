# HWStorage for Mac

用 Mac 浏览和备份华为家庭存储上的共享文件。HWStorage 是一个独立开发的 macOS 客户端，使用 Electron、Vue 3 和 TypeScript，文件访问通过 macOS 自带的 SMB 服务完成。

![在 HWStorage 中选择和管理文件](docs/screenshots/selection.png)

## 从源码运行

在 macOS 上准备 Node.js 22.12+ 或 24 和 npm。首次安装时会下载 Electron。

```sh
git clone https://github.com/kaelinda/hw-storage-for-mac.git
cd hw-storage-for-mac/Mac
npm ci
npm start
```

第一次使用可以先选一个空的本地文件夹体验。连接家庭存储时，在手机「智慧生活 → 家庭存储 → 应用服务 → 网络邻居」中开启共享，然后在 Mac 输入设备 IP 或选择访达已挂载的共享盘。

## 日常使用

- [连接设备](docs/screenshots/recent.png)记住最近使用的位置，可在[设置](docs/screenshots/settings.png)中开启自动重连和登录启动。
- [文件管理](docs/screenshots/file-menu.png)支持多选、拖放、复制、移动、重命名和[废纸篓还原](docs/screenshots/trash.png)。
- [传输任务](docs/screenshots/pause.png)支持暂停和重试。重启后，上传、下载、复制和导出可以从断点手动继续。
- [单向备份](docs/screenshots/backup.png)把 Mac 上新增或修改的文件复制到选定目录，保留旧版本。删除 Mac 原件不会删除备份。
- [离线副本](docs/screenshots/offline-folder.png)支持整个文件夹，断网后也能浏览和导出。关闭窗口后，应用留在菜单栏，按 ⌘Q 完全退出。

完整的连接、备份、恢复和打包步骤见 [Mac 使用说明](Mac/README.md)。

## 验证范围

在 `Mac/` 目录运行以下命令。窗口测试使用临时文件夹、模拟共享和独立配置。

```sh
npm test
npm run smoke
npm run package
npm run smoke:packaged
npm run verify:restart
npm run verify:launch
```

打包结果在 `Mac/release/<版本号>/`，包含本机签名的应用和 ZIP 包。项目在 Apple 芯片 Mac 上验证过。真实共享盘仅做目录与容量读取验证，写入、断点续传和备份使用本地测试数据验证。

华为帐号登录需要自行申请 Client ID 并登记回调地址。外网访问依赖可用的家庭 VPN 或 Tailscale 路由。当前未接入华为官方远程通道，登录帐号不会自动列出绑定设备。
