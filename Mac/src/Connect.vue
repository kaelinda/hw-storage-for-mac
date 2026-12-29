<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ArrowRight, CircleHelp, FolderOpen, HardDrive, LoaderCircle, Network, Laptop, Globe, X } from 'lucide-vue-next'
import type { Location } from '../electron/files'
import type { Recent } from '../electron/devices'
import DeviceArt from './DeviceArt.vue'

const emit = defineEmits<{ selected: [location: Location], help: [], busy: [busy: boolean] }>()
const props = defineProps<{ initialAddress: string }>()
const address = ref(props.initialAddress)
const busy = ref(false)
const error = ref('')
const recent = ref<Recent>({devices:[]})
async function forget(id:string) {
  try { recent.value=await window.storage.forget(id) } catch(e) { error.value=(e as Error).message }
}
const shares = ref<string[]>([])
onMounted(async () => {
  try { shares.value = await window.storage.mounts(); recent.value=await window.storage.devices() }
  catch (e) { error.value = (e as Error).message }
})
async function open(action: 'connect' | 'choose' | 'reopen', path?: string) {
  if (busy.value) return
  error.value = ''
  busy.value = true
  emit('busy', true)
  try {
    const result = action === 'reopen' ? await window.storage.reopen(path!) : action === 'connect' ? await window.storage.connect(address.value.trim()) : await window.storage.choose(path)
    if (result) emit('selected', result)
  } catch (e) { error.value = (e as Error).message }
  finally { busy.value = false; emit('busy', false) }
}
</script>

<template>
  <div class="welcome">
    <div class="connect-pane" :class="{returning:recent.devices.length}">
      <DeviceArt />
      <h1>连接家庭存储</h1>
      <p>让 Mac 和家庭存储连入同一局域网，然后输入设备地址。</p>
      <form class="address-form" @submit.prevent="open('connect')">
        <label class="address"><Network :size="17"/><input v-model="address" aria-label="设备地址" :disabled="busy" placeholder="设备 IP 或 smb:// 地址" spellcheck="false" @input="error = ''"></label>
        <button class="primary" :disabled="busy || !address.trim()">
          <LoaderCircle v-if="busy" class="spin" :size="16"/>{{ busy ? '连接中' : '连接' }}<ArrowRight v-if="!busy" :size="16"/>
        </button>
      </form>
      <div v-if="error" class="warning" role="alert">{{ error }}</div>
      <button class="link" @click="emit('help')" :disabled="busy"><CircleHelp :size="14"/>在哪里查看设备地址？</button>
      <div v-if="recent.devices.length" class="recent">
        <div class="recent-heading">最近连接</div>
        <div v-for="device in recent.devices" class="recent-row" :key="device.id">
          <button :disabled="busy" class="reopen" :title="device.address" @click="open('reopen',device.id)">
            <component :is="device.mode==='vpn'?Globe:device.mode==='lan'?HardDrive:Laptop" :size="18"/>
            <span class="clip">{{device.name}}</span><small v-if="recent.automatic===device.id">自动连接</small>
            <span class="spacer"/><small>{{ {vpn:'家庭 VPN',lan:'局域网',local:'本地'}[device.mode] }}</small><ArrowRight :size="14"/>
          </button>
          <button class="icon" :disabled="busy" title="移除最近连接，同时关闭此位置的自动连接" aria-label="忘记此位置" @click="forget(device.id)"><X :size="14"/></button>
        </div>
      </div>
      <div class="choose-folder">
        <button :disabled="busy" @click="open('choose')"><FolderOpen :size="17"/>选择已挂载的共享盘或本地文件夹</button>
        <button v-for="path in shares" :key="path" :disabled="busy" @click="open('choose', path)"><HardDrive :size="16"/>{{ path }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.returning .device-art { height:clamp(100px,20vh,153px); }
.returning h1 { font-size:23px; }
.returning p { margin:6px 0 16px; }
.returning .choose-folder { padding-top:11px;margin-top:12px;gap:3px; }
.recent { width:min(100%,444px);margin-top:20px; }
.recent-heading { text-align:left;font-size:12px;color:var(--muted);margin:0 0 6px 3px; }
.recent-row,.reopen { display:flex;align-items:center;gap:9px;min-width:0; }
.recent-row { padding:0 5px 0 11px;border-radius:9px;height:39px; }
.recent-row:hover { background:#f2f6fc; }
.reopen { flex:1; height:100%; font-size:13.5px; }
.reopen svg { color:var(--blue); }
.reopen small { font-size:11.5px; }
</style>
