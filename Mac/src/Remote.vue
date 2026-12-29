<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import {
  ArrowRight, ArrowUpRight, Check, ChevronDown, CircleAlert, HardDrive, Import, Laptop,
  LoaderCircle, Network, RefreshCw, ShieldCheck, Shield, WifiOff,
} from 'lucide-vue-next'
import type { Location } from '../electron/files'
import type { RemoteCheck } from '../electron/remote'

const emit = defineEmits<{ selected: [location: Location]; local: [address: string]; busy: [busy: boolean] }>()
const api = window.storage
const address = ref('')
const saved = ref('')
const suggestions = ref<string[]>([])
const tailscale = ref(false)
const result = ref<RemoteCheck>()
const error = ref('')
const note = ref('')
const progress = ref('')
const expanded = ref(false)
const openImport = ref<HTMLDialogElement>()
let stale: ReturnType<typeof setTimeout>

function reset() {
  error.value = note.value = ''
  result.value = undefined
  clearTimeout(stale)
}
function fill(value: string) {
  reset()
  address.value = value
  openImport.value?.close()
}
async function perform(work: () => Promise<void>) {
  error.value = note.value = ''
  try { await work() }
  catch (e) { result.value = undefined; error.value = (e as Error).message }
}
async function save(clear = false) {
  progress.value = 'save'
  await perform(async () => {
    const value = await api.saveRemote(clear ? null : address.value)
    saved.value = value ?? ''
    fill(saved.value)
    note.value = value ? '地址已保存到这台 Mac。' : '预填地址已清除。可在「连接设备」中单独移除最近连接。'
  })
  progress.value = ''
}
async function check() {
  if (progress.value) return
  reset()
  progress.value = 'check'
  await perform(async () => {
    result.value = await api.checkRemote(address.value)
    stale = setTimeout(() => { result.value = undefined }, 60000)
  })
  progress.value = ''
}
async function connect() {
  if (progress.value || result.value?.state !== 'ready') return
  const adapter = result.value.adapter
  progress.value = 'connect'
  emit('busy', true)
  await perform(async () => { emit('selected', await api.connectRemote(address.value, adapter)) })
  emit('busy', false)
  progress.value = ''
}
function networkChanged() {
  if (!progress.value) reset()
}
onMounted(() => {
  window.addEventListener('focus', networkChanged)
  perform(async () => {
    const data = await api.remote()
    tailscale.value = data.tailscale
    saved.value = address.value = data.address ?? ''
  })
  api.suggestions().then(items => { suggestions.value = items }).catch(() => {
    note.value = '无法读取已挂载的共享盘，请手动输入内网地址。'
  })
})
onUnmounted(() => {
  clearTimeout(stale)
  window.removeEventListener('focus', networkChanged)
})
</script>

<template>
  <div class="setup-scroll remote-screen">
    <section class="settings">
      <h1>在外访问家庭存储</h1>
      <p>先用家庭 VPN 或 Tailscale 连回家，再检查设备的内网地址。</p>
      <div class="route-map" :class="result?.state" aria-label="网络路径">
        <div><span><Laptop :size="21"/></span>这台 Mac</div>
        <i></i>
        <div><span>
          <WifiOff v-if="result?.state==='direct' || result?.state==='offline'" :size="20"/>
          <ShieldCheck v-else-if="result" :size="20"/><Shield v-else :size="20"/>
        </span>{{ result?.state==='ready' || result?.state==='unreachable' ? '隧道 · ' + result.adapter : '家庭 VPN' }}</div>
        <i></i>
        <div><span><HardDrive :size="21"/></span>家庭存储</div>
      </div>
      <form class="remote-form" @submit.prevent="result?.state==='ready' ? connect() : check()">
        <div class="address-title">
          <label for="remote-input">设备地址</label><div class="spacer"/>
          <button v-if="suggestions.length" class="inline-action" :disabled="!!progress" type="button" @click="suggestions.length===1 ? fill(suggestions[0]) : openImport?.showModal()"><Import :size="14"/>从已挂载的共享盘填入</button>
        </div>
        <div class="remote-fields">
          <div class="address">
            <Network :size="17"/><input id="remote-input" v-model="address" :disabled="!!progress" placeholder="内网 IP 或 smb://内网 IP/共享名" autocomplete="off" spellcheck="false" @input="reset">
          </div>
          <button class="primary" :disabled="!!progress || !address.trim()">
            <LoaderCircle v-if="progress && progress!=='save'" :size="15" class="spin"/>
            <template v-if="progress==='connect'">连接中</template>
            <template v-else-if="progress==='check'">检查中</template>
            <template v-else-if="result?.state==='ready'">连接共享盘<ArrowRight :size="15"/></template>
            <template v-else>检查连接</template>
          </button>
        </div>
        <div class="address-options">
          <template v-if="saved && address===saved">
            <span class="saved"><Check :size="14"/>已保存</span>
            <button class="subtle" type="button" :disabled="!!progress" @click="save(true)">清除预填地址</button>
          </template>
          <template v-else>
            <button class="inline-action" type="button" :disabled="!!progress || !address.trim()" @click="save()">{{ saved ? '更新地址' : '保存地址' }}</button>
            <button v-if="saved" class="subtle" type="button" :disabled="!!progress" @click="fill(saved)">还原</button>
            <small v-else>只保存在这台 Mac 上</small>
          </template>
          <div class="spacer"/>
          <button v-if="result?.state==='ready'" type="button" class="inline-action" :disabled="!!progress" @click="check"><RefreshCw :size="13"/>重新检查</button>
        </div>
      </form>
      <p v-if="error" class="warning" role="alert">{{ error }}</p>
      <div v-else-if="result" role="status" class="diagnosis" :class="result.state">
        <Check v-if="result.state==='ready'" :size="16"/><CircleAlert v-else :size="16"/>
        <div>{{ result.message }}
          <button v-if="result.state==='direct'" class="inline-action" @click="emit('local',address)">转到局域网连接<ArrowRight :size="14"/></button>
        </div>
      </div>
      <p v-else-if="note" class="feedback" role="status">{{ note }}</p>
      <div class="network-help">
        <button class="expand" :aria-expanded="expanded" @click="expanded=!expanded">如何在外面连回家？<ChevronDown :size="15" :class="{turned:expanded}"/></button>
        <div v-if="expanded">
          <p>家里的路由器已提供 VPN 时，在 Mac 的 VPN 设置里连接它。若使用 Tailscale，需要让家里一台常开设备转发到家庭存储的流量，并在管理后台批准这条路由。</p>
          <p>只通过自己信任的家庭网络登录共享盘。请勿把 SMB 的 445 端口开放到公网。</p>
          <button class="inline-action" @click="perform(()=>api.page('guide'))">查看 Tailscale 子网配置指南<ArrowUpRight :size="14"/></button>
        </div>
        <div class="buttons">
          <button class="plain" @click="perform(()=>api.page('vpn'))">打开 VPN 设置<ArrowUpRight :size="14"/></button>
          <button class="plain" @click="perform(()=>api.page('tailscale'))">{{ tailscale ? '打开 Tailscale' : 'Tailscale 安装指南' }}<ArrowUpRight :size="14"/></button>
        </div>
      </div>
    </section>
    <dialog ref="openImport" class="help">
      <h2>从共享盘填入地址</h2>
      <button class="import-row" v-for="item in suggestions" :key="item" @click="fill(item)"><HardDrive :size="17"/><span class="clip" :title="item">{{ item }}</span></button>
      <div class="end"><button class="plain" @click="openImport?.close()">取消</button></div>
    </dialog>
  </div>
</template>
