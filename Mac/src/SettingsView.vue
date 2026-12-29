<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Laptop, Globe, HardDrive, Settings2 } from 'lucide-vue-next'
import type { Recent } from '../electron/devices'
import { shortPath } from './format'
const api = window.storage
const recent = ref<Recent>({ devices: [] })
const error = ref('')
const login = ref<Awaited<ReturnType<typeof api.loginSettings>>>()
const busy = ref(false)
async function run(action: () => Promise<void>) {
  error.value = ''
  busy.value = true
  try {
    await action()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
async function toggleLogin() {
  await run(async () => {
    login.value = await api.setLogin(!login.value?.enabled)
  })
}
function toggleAuto(id: string) {
  run(async () => {
    recent.value = await api.automatic(recent.value.automatic === id ? null : id)
  })
}
onMounted(() =>
  run(async () => {
    recent.value = await api.devices()
    login.value = await api.loginSettings()
  })
)
</script>
<template>
  <div class="setup-scroll">
    <section class="settings settings-pane">
      <div class="account-icon"><Settings2 :size="26"/></div>
      <h1>启动与连接</h1>
      <div class="row-line">
        <label for="login-start">登录 Mac 时启动 HWStorage</label>
        <input id="login-start" type="checkbox" role="switch" :checked="login?.enabled" :disabled="busy || !login?.packaged" @change="toggleLogin">
      </div>
      <p v-if="login?.approval" class="warning">请在系统设置的「登录项与扩展」中允许 HWStorage 启动。</p>
      <p v-else-if="login && !login.packaged">在打包后的应用中可启用登录启动。</p>
      <p>关闭窗口后，应用会留在菜单栏继续传输和备份。按 ⌘Q 完全退出。</p>
      <p v-if="error" role="alert" class="warning">{{error}}</p>
      <section class="network-help">
        <h2>自动连接</h2>
        <p>可指定一个位置，在启动和连接中断时自动重连。只在可信网络中启用，密码由 macOS 管理。</p>
        <div v-if="!recent.devices.length" class="no-recent">连接过的设备和文件夹将显示在这里。</div>
        <div v-for="device in recent.devices" :key="device.id" class="row-line">
          <component :is="device.mode==='local'?Laptop:device.mode==='lan'?HardDrive:Globe" :size="18"/>
          <div class="item-content">
            <strong class="clip">{{device.name}}</strong>
            <small class="clip" :title="device.address">{{device.mode==='vpn'?'家庭 VPN · ':''}}{{device.mode==='local'?shortPath(device.address):device.address}}</small>
          </div>
          <input role="switch" type="checkbox" :aria-label="'自动连接 '+device.name" :disabled="busy" :checked="recent.automatic===device.id" @change="toggleAuto(device.id)">
        </div>
      </section>
    </section>
  </div>
</template>
<style scoped>
.row-line { margin-top:22px; font-size:13.5px; }
.row-line label { margin-right:auto; }
.row-line svg { color:#6883a6; }
.no-recent { font-size:13px; padding:18px 0; color:#75839a; }
</style>
