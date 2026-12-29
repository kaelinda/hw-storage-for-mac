<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  ArrowDownUp,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Globe,
  HardDrive,
  HelpCircle,
  History,
  Laptop,
  MonitorDown,
  Plus,
  RefreshCw,
  Server,
  Settings2,
  Unplug,
  UserRound,
} from 'lucide-vue-next'
import Connect from './Connect.vue'
import Account from './Account.vue'
import Remote from './Remote.vue'
import FilesView from './FilesView.vue'
import BackupView from './BackupView.vue'
import OfflineView from './OfflineView.vue'
import TransferView from './TransferView.vue'
import SettingsView from './SettingsView.vue'
import TrashView from './TrashView.vue'
import type { Location } from '../electron/files'
import type { Job } from '../electron/queue'
import type { OfflineItem } from '../electron/offline'
import type { SessionState } from '../electron/session'

const api = window.storage
const titles = {
  connect: '连接设备',
  files: '文件',
  offline: '离线副本',
  jobs: '传输任务',
  remote: '外网访问',
  account: '华为帐号',
  settings: '设置',
  backup: '自动备份',
  trash: 'HWStorage 废纸篓',
}
type View = keyof typeof titles
const accountStatus = ref('配置登录')
const localAddress = ref('')
const view = ref<View>('connect')
const root = ref<Location>()
const issue = ref('')
const connecting = ref(false)
const parts = ref<string[]>([])
const jobs = ref<Job[]>([])
const offline = ref<OfflineItem[]>([])
const active = computed(() => jobs.value.filter((j) => ['传输中', '等待中'].includes(j.status)))
const help = ref<HTMLDialogElement>()
const files = ref<InstanceType<typeof FilesView>>()
const toast = ref('')
const failed = ref(false)
let timer: ReturnType<typeof setTimeout>
let listTimer: ReturnType<typeof setTimeout>
function notice(message: string, isError = false) {
  clearTimeout(timer)
  toast.value = message
  failed.value = isError
  timer = setTimeout(
    () => {
      toast.value = ''
    },
    isError ? 5500 : 2600
  )
}
async function perform(fn: () => Promise<unknown>) {
  try {
    await fn()
  } catch (e) {
    notice((e as Error).message, true)
  }
}
function refreshOffline() {
  return perform(async () => {
    offline.value = await api.offline()
  })
}
function choose(selected: Location, folder: string[] = []) {
  root.value = selected
  parts.value = folder
  issue.value = ''
  if (view.value === 'files') files.value?.refresh()
  else view.value = 'files'
}
function open(next: View, address = '') {
  toast.value = ''
  if (next === 'connect') localAddress.value = address
  if (next === 'files' && view.value === 'files') return files.value?.refresh()
  if ((next === 'files' || next === 'trash') && !root.value) next = 'connect'
  view.value = next
  if (next === 'offline') refreshOffline()
}
function reopen(id: string) {
  connecting.value = true
  perform(async () => {
    try {
      choose(await api.reopen(id))
    } finally {
      connecting.value = false
    }
  })
}
function state(value: SessionState) {
  const recovering = !!issue.value && !value.issue
  const changed = value.info?.id !== root.value?.id
  issue.value = value.issue
  root.value = value.info
  if (changed) parts.value = []
  if (!value.info && ['files', 'trash'].includes(view.value)) open('connect')
  if (recovering && value.info) {
    notice('已重新连接到 ' + value.info.name)
    files.value?.refresh()
  } else if (value.issue) notice(value.issue, true)
  if (value.info && changed && !connecting.value && view.value === 'connect') open('files')
}
function update(job: Job) {
  const index = jobs.value.findIndex((item) => item.id === job.id)
  if (index < 0) jobs.value.unshift(job)
  else jobs.value[index] = job
  if (job.status === '已完成') {
    if (job.operation === '离线保存') refreshOffline()
    if (files.value && ['上传', '复制', '备份'].includes(job.operation)) {
      clearTimeout(listTimer)
      listTimer = setTimeout(() => files.value?.refresh(), active.value.length ? 250 : 0)
    }
    if (!active.value.length) notice(job.operation + '完成 · ' + job.name)
  } else if (job.status === '失败') notice(job.error || '传输失败', true)
}
const removeListeners = [
  api.onJob(update),
  api.onSession(state),
  api.onWarning((message) => notice(message, true)),
  api.onNavigate((next) => {
    if (!connecting.value && !document.querySelector('dialog[open]')) open(next)
  }),
]
onMounted(() => {
  perform(async () => {
    const status = await api.session()
    state(status)
    if (status.warning) notice(status.warning, true)
    jobs.value = await api.jobs()
    await refreshOffline()
  })
})
onUnmounted(() => {
  removeListeners.forEach((stop) => stop())
  clearTimeout(timer)
  clearTimeout(listTimer)
})
</script>

<template>
  <aside :inert="connecting">
    <div class="brand"><div class="logo"><Server :size="21"/></div><strong>家庭存储</strong></div>
    <div class="nav-label">资料库</div>
    <nav>
      <button data-view="connect" :class="{ chosen: view==='connect' }" @click="open('connect')"><Plus :size="17"/>连接设备</button>
      <button data-view="remote" :class="{ chosen: view==='remote' }" @click="open('remote')"><Globe :size="17"/>外网访问</button>
      <button data-view="backup" :class="{ chosen:view==='backup' }" @click="open('backup')"><History :size="17"/>自动备份</button>
      <button data-view="offline" :class="{ chosen: view==='offline' }" @click="open('offline')"><MonitorDown :size="17"/>离线副本<span v-if="offline.length" class="count">{{ offline.length }}</span></button>
      <button data-view="jobs" :class="{ chosen: view==='jobs' }" @click="open('jobs')"><ArrowDownUp :size="17"/>传输任务<span v-if="active.length" class="count">{{ active.length }}</span></button>
    </nav>
    <template v-if="root">
      <div class="nav-label">当前位置</div>
      <nav><button data-view="files" :title="root.path" :class="{ chosen:view==='files'||view==='trash' }" @click="open('files')">
        <component :is="issue ? Unplug : root.remote ? Globe : root.network ? HardDrive : Laptop" :size="17"/><span class="clip">{{ root.name }}</span></button></nav>
    </template>
    <div class="spacer"></div>
    <button v-if="active.length" class="activity" @click="open('jobs')">
      <span>{{ active.length }} 项正在传输</span><progress :value="active.reduce((sum,j)=>sum+j.progress,0) / active.length"/>
    </button>
    <div class="aside-tools">
      <button class="settings-button" data-view="settings" :class="{chosen:view==='settings'}" @click="open('settings')"><Settings2 :size="17"/>设置</button>
      <button class="guide-button" @click="help?.showModal()" title="连接指南" aria-label="连接指南"><HelpCircle :size="16"/>指南</button>
    </div>
    <button data-view="account" class="account-button" :class="{chosen:view==='account'}" @click="open('account')">
      <span class="avatar"><UserRound :size="17"/></span>
      <span class="profile"><strong>华为帐号</strong><small class="clip">{{ accountStatus }}</small></span>
      <ChevronRight :size="14"/>
    </button>
  </aside>
  <main @dragover.prevent @drop.prevent>
    <header v-if="view!=='files'">
      <button v-if="view==='trash'" class="icon" title="返回" @click="open('files')"><ChevronLeft :size="18"/></button>
      <strong>{{titles[view]}}</strong><div class="spacer"></div>
      <button v-if="view==='jobs' && jobs.some(j=>['已完成','已取消'].includes(j.status))" class="subtle" @click="perform(async()=>{jobs=await api.clear()})">清除已结束记录</button>
      <button v-else-if="view==='offline'" class="icon" title="刷新" aria-label="刷新" @click="refreshOffline"><RefreshCw :size="16"/></button>
      <span v-else-if="view==='connect'" class="mode"><span></span>局域网 · SMB</span>
      <button v-else-if="view==='backup' && root" class="subtle" @click="open('connect')"><HardDrive :size="14"/><span class="clip">{{root.name}}</span><ChevronRight :size="13"/></button>
    </header>
    <Account v-show="view==='account'" @status="accountStatus=$event" @remote="open('remote')"/>
    <Connect v-if="view==='connect'" :initial-address="localAddress" @busy="connecting=$event" @selected="choose" @help="help?.showModal()"/>
    <Remote v-else-if="view==='remote'" @busy="connecting=$event" @selected="choose" @local="open('connect',$event)"/>
    <FilesView v-else-if="view==='files' && root" ref="files" :key="root.id" :root="root" :issue="issue" :path="parts" @folder="parts=$event"
      @notice="notice" @connect="open(root.remote?'remote':'connect')" @trash="open('trash')"/>
    <BackupView v-else-if="view==='backup'" :root="issue?undefined:root" :jobs="jobs" :path="parts" @notice="notice" @reopen="reopen"
      @folder="choose(root!,$event)" @connect="open('connect')" @jobs="open('jobs')"/>
    <OfflineView v-else-if="view==='offline'" :items="offline" :connected="!!root" @notice="notice" @refresh="refreshOffline" @browse="open(root?'files':'connect')"/>
    <TransferView v-else-if="view==='jobs'" :jobs="jobs" @error="notice($event,true)"/>
    <SettingsView v-else-if="view==='settings'"/>
    <TrashView v-else-if="view==='trash'" @error="notice($event,true)"/>
    <div v-if="toast" role="status" class="toast"><component :is="failed ? CircleAlert : Check" :size="17"/><span class="clip">{{toast}}</span></div>
  </main>
  <dialog ref="help" class="help">
    <BookOpen :size="24"/><h2>从「智慧生活」连接</h2>
    <ol>
      <li>确认 Mac 与家庭存储连在同一个局域网。</li>
      <li>在手机上打开「智慧生活」，进入「家庭存储 → 应用服务 → 网络邻居」。</li>
      <li>给需要访问的文件夹开启共享，建议使用密码访问。记下页面显示的设备 IP。</li>
      <li>在这里输入 IP 或 smb://设备IP/共享名，在 macOS 登录窗口中输入共享账号和密码。</li>
    </ol>
    <p>仅显示已共享的文件夹。在家时可先到「外网访问」保存共享盘地址，方便外出后通过家庭 VPN 使用。</p>
    <div class="end"><button class="primary" @click="help?.close()">知道了</button></div>
  </dialog>
</template>
