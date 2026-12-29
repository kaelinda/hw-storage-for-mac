# HWStorage for Mac 0.3.0

使用 Electron、Vue 3 和 TypeScript 开发的家庭存储客户端。可以在局域网或家庭 VPN 中访问已共享的文件夹。华为帐号登录和文件访问相互独立，未配置帐号时也能使用共享盘。

## 开始使用

1. 按[本地开发](#本地开发)中的步骤运行或打包。如有旧版正在运行，先用 ⌘Q 退出。打包后在 `release/0.3.0/` 下打开对应架构目录中的 `HWStorage.app`，也可以解压同目录下的 ZIP 包后使用。当前构建使用本机临时签名，未公证。
2. Mac 与家庭存储连入同一局域网。在 iPhone 的「智慧生活 → 家庭存储 → 应用服务 → 网络邻居」里查看设备 IP 和已共享的文件夹。
3. 输入设备 IP 或 `smb://设备IP/共享名`。在 macOS 登录窗口输入共享账号和密码。已经用访达连接过时，也可以直接选择挂载目录。参见[华为电脑访问说明](https://consumer.huawei.com/cn/support/content/zh-cn16069289/)。
4. 点击文件名可预览，点击文件夹名可进入目录。用 ⌘F 搜索当前目录，⌘↑ 返回上一级，⌘R 刷新。

第一次体验写入功能时，可以在「连接设备」选择一个空的本地文件夹。上传、移动、删除和备份都会在你选中的位置生效。

## 连接与菜单栏

「最近连接」记住成功连接的共享和本地目录。点名称即可重新打开，点右侧 × 可移除记录和对应的自动连接设置。「外网访问」中的预填地址单独管理。

「设置」中可以选一个位置在启动和断线时自动连接，默认关闭。后台会检查挂载状态，唤醒 Mac 时也会检查。设备重新上线后核对地址和共享名。需要再次输入密码或 VPN 改变时，可手动重连。密码交给 macOS 管理。

关闭窗口后，应用留在菜单栏，传输和已启用的备份继续运行。点菜单栏图标可以打开窗口、暂停全部传输或恢复任务。⌘Q 完全退出应用。打包版可在「设置」打开「登录 Mac 时启动 HWStorage」。如果系统要求批准，请在 macOS 的「登录项与扩展」里确认。参考 [Electron 登录启动接口](https://www.electronjs.org/docs/latest/api/app#appsetloginitemsettingssettings-macos-windows)。

## 文件和传输

- 勾选多个项目，或按住 ⌘ 点选、按住 Shift 连选。右键可重命名、复制、移动或删除。⌘A 全选当前列表，⌘C 复制，⌘X 剪切，进入目标目录后按 ⌘V。遇到同名项目会提示处理冲突。
- 从访达拖入文件或目录即可上传。应用内拖到文件夹或上方路径可移动，按住 Option 拖动可复制。拖动文件行右边的下载图标可交给访达处理。参考 [Electron 原生拖放](https://www.electronjs.org/docs/latest/tutorial/native-file-drag-drop)。
- 删除需要确认。文件会移到当前连接根目录的 `.hwstorage-trash`，其他成员在原位置将看不到这些文件。右下角「废纸篓」可还原或永久删除。还原要求原父目录存在且没有重名项。这里仅管理 HWStorage 移入的内容。
- 「传输任务」可暂停、继续、取消或重试，也可按状态筛选。上传、下载、设备内复制和离线导出会保存断点。退出后重开应用，先连接原设备，再点「继续」。续传会检查原文件和已写入的部分。如果源文件变了，取消旧任务再重新添加。取消时需要能访问临时文件所在的目标盘。
- 「存为离线副本」会把所选文件或整个文件夹保存在 Mac 上。断网时仍可浏览、预览、导出。再次保存同一位置的内容，确认后更新本地快照。「释放本地空间」只删除离线副本。中途退出应用的离线保存任务需重新添加。

## 单向备份

1. 先连接目标位置，再打开「自动备份 → 新建计划」。选择 Mac 原文件夹、目标目录和一个新的备份文件夹名。源和目标不能互相包含。
2. 选择每 15 分钟、每小时、每 6 小时或每天，也可关闭自动执行。点「创建并备份」，核对源和目标，确认后开始首次备份。默认没有计划。
3. 自动计划会在连接指定位置时运行，之后按所选间隔检查。可随时改频率、切到手动或点「立即备份」。要中止在途任务，请到「传输任务」取消。停用或移除计划会保留已备份的数据。
4. 「查看备份」中，`最新` 存放当前副本，更新时旧文件移到 `历史版本` 对应的批次。选中所需版本下载到 Mac 即可取回。删除 Mac 原件不会删除备份。历史版本会持续占用空间。

备份比较文件大小和时间记录，跳过未变的文件、隐藏项目、链接和特殊文件。中断后会重新检查，从上次已完成的文件继续。保留目标中的 `.hwstorage-backup` 和 `.hwstorage-index`，它们用于识别备份位置和判断变更。

## 外出时访问家里的文件

1. **在家时先保存地址。** 在访达连接一次家庭存储，打开「外网访问 → 从已挂载的共享盘填入 → 保存地址」。也可以直接填内网 IP 或 `smb://192.168.50.8/家庭共享`。这里的 IP 是示例。可以在路由器上为设备固定内网地址。
2. **准备一条能通往家庭存储的连接。** 已有家庭 VPN 时使用「打开 VPN 设置」。使用 Tailscale 时，在家里一台能访问存储的常开设备上配置子网路由，并在后台批准路由、设置访问权限。外出的 Mac 要加入相同的网络。参见 [Tailscale 子网路由指南](https://tailscale.com/docs/use-cases/personal-or-at-home-use/access-devices-without-tailscale?tab=macos)。
3. **在家以外的网络测试。** 比如让 Mac 连手机热点，接入家庭 VPN，点「检查连接」。确认 VPN 连回自己家后，再点「连接共享盘」，在 macOS 系统窗口输入共享帐号。只需确认目录和容量时，不用上传或下载文件。

外网入口只接受内网 IPv4、组网地址 `100.64.0.0/10` 或本地 IPv6 地址 `fc00::/7`。会先查询目标地址的系统路由。只有路由指向隧道接口时才尝试连接该 IP 的 TCP 445 端口。端口可达仅说明网络通畅，设备身份和共享权限仍由用户与 macOS 确认。请勿在路由器上将 SMB 端口映射至公网。[SMB 网络安全建议](https://learn.microsoft.com/en-us/windows-server/storage/file-server/smb-secure-traffic)

| 看到的提示 | 如何处理 |
| --- | --- |
| 地址没有经过 VPN | 在家点「转到局域网连接」，会带上已填地址。在外检查 VPN 是否包含家庭存储的 IP，留意外部 Wi-Fi 与家中网段重叠。 |
| 连不上 SMB 服务 | 检查家中网关是否在线、子网路由和访问权限是否已生效，以及家庭存储是否开启「网络邻居」。 |
| 回家网络已断开或发生变化 | 重新接入家庭网络，在「外网访问」里重新检查、连接。 |

## 配置华为帐号

1. 在 [AppGallery Connect](https://developer.huawei.com/consumer/cn/service/josp/agc/index.html) 为自己的应用开通华为帐号服务，取得支持 PKCE 的 OAuth 2.0 Client ID。参见[华为授权码扩展模式](https://developer.huawei.com/consumer/cn/doc/hmscore-guides/open-platform-oauth-0000001053629189/)。
2. 打开左下角「华为帐号」，复制预填的 `http://127.0.0.1:47816/oauth/huawei`，在华为后台[登记同一回调地址](https://developer.huawei.com/consumer/cn/doc/hmscore-guides/set-redirect-uri-0000001055126949/)。端口冲突时可更换未占用的本机端口，两边要完全一致。实际可登记的回调地址取决于该应用的配置。
3. 填入应用的数字 Client ID 并保存，点「使用浏览器登录」。在系统浏览器完成华为授权，回到应用查看昵称和登录有效期。登录等待最长 5 分钟，可以主动取消。退出登录只会清除本应用的身份状态。

应用只请求 `openid profile`，用 PKCE S256 换取身份凭证，校验签名、签发方、目标应用、有效期和本次登录的随机数。授权码和令牌只在主进程里处理。登录期间临时监听本机回调，成功后只在内存保留昵称与有效期。应用退出或凭证到期后需重新登录。应用配置和手动保存的共享地址分别保存在本机用户数据目录的 `huawei.json`、`remote.json`，可从界面清除。不要填写 Client Secret 或密码。

华为帐号用于身份验证。当前版本不通过帐号自动列出家庭存储，也未接入华为官方客户端的远程通道。文件访问使用「网络邻居」授予的权限。参见[华为官方远程访问说明](https://consumer.huawei.com/cn/support/content/zh-cn15956624/)和[当前验证范围](../README.md#验证范围)。

## 本地开发

使用 Node.js 22.12+ 或 24 和 npm，在本目录运行以下命令。首次启动或打包需要下载 Electron。

```sh
npm ci
npm start
```

| 命令 | 用途 |
| --- | --- |
| `npm test` | 登录回调和验签、VPN 路由与挂载、重连、文件管理、目录边界、断点续传、离线目录和增量备份 |
| `npm run typecheck` | Vue 和 TypeScript 类型检查 |
| `npm run smoke` | 构建并运行 Electron 窗口测试，使用本地临时文件、测试签名和模拟隧道 |
| `npm run package` | 为当前 Mac 架构打包，校验本机临时签名，输出版本目录、ZIP 和 SHA-256 校验文件 |
| `npm run smoke:packaged` | 让 Electron 加载已打包的 app.asar，运行同一组窗口测试 |
| `npm run verify:restart` | 两次启动独立 Electron 进程，使用相同的临时配置，核对退出后暂停、手动续传位置和最终文件 |
| `npm run verify:launch` | 用隔离配置启动实际打包的应用，检查签名、版本、渲染进程和正常退出 |
| `npm run verify:readonly` | 手动运行的真机只读检查。要求当前局域网只有一个已挂载、可用内网 IP 导入的 SMB 卷。只读取根目录、一级目录和容量，拦截挂载、预览和传输 |

项目在 [electron/](electron/) 中处理系统连接、文件和队列，[src/](src/) 存放 Vue 界面。主进程通过固定的 [preload 接口](electron/preload.ts) 提供操作。设备地址由系统挂载命令使用，应用不接收或保存共享密码。选用的文件夹可在访达中管理，退出应用后共享盘可能仍由 macOS 挂载。

使用 macOS 本机的应用数据目录保存最近连接（`devices.json`）、待续传路径和校验记录（`transfers.json`）、备份计划（`backups.json`）和离线快照（`offline/`）。共享密码不会写入这些文件。

[项目首页](../README.md) · [最近连接](../docs/screenshots/recent.png) · [文件操作](../docs/screenshots/file-menu.png) · [续传](../docs/screenshots/pause.png) · [备份计划](../docs/screenshots/backup.png) · [离线目录](../docs/screenshots/offline-folder.png) · [设置](../docs/screenshots/settings.png) · [帐号](../docs/screenshots/account.png) · [外网访问](../docs/screenshots/remote.png)
