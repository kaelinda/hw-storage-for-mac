<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import {
  ArrowUpRight, BadgeCheck, Check, Copy, ExternalLink, LoaderCircle, ShieldCheck, UserRound
} from 'lucide-vue-next'
import type { Identity, LoginConfig } from '../electron/huawei'
import { date } from './format'

const api = window.storage
const emit = defineEmits<{ status: [label: string]; remote: [] }>()
const config = ref<LoginConfig | null>(null)
const user = ref<Identity | null>(null)
const clientId = ref('')
const redirectUri = ref('')
const defaultUri = ref('')
const editing = ref(false)
const pending = ref(false)
const busy = ref(false)
const error = ref('')
const message = ref('')
const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout>
let expiryTimer: ReturnType<typeof setTimeout>

function status() {
  emit('status', pending.value ? '等待授权' : user.value?.name ?? (config.value ? '未登录' : '配置登录'))
}
function checkExpiry() {
  clearTimeout(expiryTimer)
  if (!user.value) return
  const delay = user.value.expiresAt - Date.now()
  if (delay <= 0) {
    user.value = null
    message.value = '登录已到期，请重新登录。'
    status()
  } else expiryTimer = setTimeout(checkExpiry, Math.min(delay, 2147483647))
}
function edit(open: boolean) {
  editing.value = open
  error.value = message.value = ''
  clientId.value = config.value?.clientId || ''
  redirectUri.value = config.value?.redirectUri || defaultUri.value
}
async function perform(work: () => Promise<void>) {
  error.value = message.value = ''
  try { await work() }
  catch (e) { error.value = (e as Error).message }
}
async function configure(clear = false) {
  busy.value = true
  await perform(async () => {
    config.value = await api.configure(clear ? null : { clientId: clientId.value, redirectUri: redirectUri.value })
    edit(clear)
    message.value = clear ? '已清除本机配置。' : '配置已保存到这台 Mac。'
    status()
  })
  busy.value = false
}
async function login() {
  if (pending.value || !config.value) return
  pending.value = true
  status()
  await perform(async () => {
    user.value = await api.signIn()
    checkExpiry()
  })
  pending.value = false
  status()
}
async function signOut() {
  await perform(async () => {
    await api.signOut()
    user.value = null
    checkExpiry()
    status()
  })
}
function copy() {
  perform(async () => {
    await api.copyCallback(redirectUri.value)
    copied.value = true
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => { copied.value = false }, 1800)
  })
}

onMounted(() => {
  window.addEventListener('focus', checkExpiry)
  perform(async () => {
    const data = await api.account()
    defaultUri.value = data.defaultRedirect
    user.value = data.identity
    config.value = data.config
    edit(!data.config)
    error.value = data.warning
    checkExpiry()
    status()
  })
})
onUnmounted(() => {
  clearTimeout(expiryTimer)
  clearTimeout(copyTimer)
  window.removeEventListener('focus', checkExpiry)
})
</script>

<template>
  <div class="setup-scroll account-screen">
    <section class="settings">
      <div class="account-icon" :class="{verified:user}">
        <BadgeCheck v-if="user" :size="30"/><LoaderCircle v-else-if="pending" :size="29" class="spin"/><UserRound v-else :size="29"/>
      </div>
      <template v-if="user">
        <h1 class="clip" :title="user.name">{{ user.name }}</h1>
        <p>华为帐号已登录。本次登录有效至 {{ date(user.expiresAt) }}，退出应用后结束。</p>
        <div class="buttons"><button class="plain" @click="signOut">退出登录</button></div>
      </template>
      <template v-else-if="pending">
        <h1>等待浏览器授权</h1>
        <p>请在系统浏览器的华为页面完成登录。授权后回到这里查看结果，页面将在 5 分钟后停止等待。</p>
        <div class="buttons"><button class="plain" @click="signOut">取消登录</button></div>
      </template>
      <template v-else-if="editing">
        <h1>配置华为帐号登录</h1>
        <p>在华为开发者后台开通帐号服务并登记下方回调地址，再填入应用的 Client ID。</p>
        <form class="login-config" @submit.prevent="configure()">
          <label for="client-id">应用 Client ID</label>
          <div class="address">
            <input id="client-id" v-model.trim="clientId" placeholder="开发者后台分配的数字 ID" inputmode="numeric" maxlength="32" autocomplete="off" spellcheck="false" :disabled="busy" @input="error=''">
          </div>
          <label for="redirect-uri">本机回调地址</label>
          <div class="address">
            <input id="redirect-uri" v-model.trim="redirectUri" spellcheck="false" autocomplete="off" :disabled="busy" @input="error='';copied=false">
            <button type="button" class="inline-action" :disabled="busy" @click="copy"><component :is="copied ? Check : Copy" :size="14"/>{{ copied ? '已复制' : '复制' }}</button>
          </div>
          <div class="buttons">
            <button class="primary" :disabled="busy || !clientId || !redirectUri">保存配置</button>
            <button v-if="config" type="button" class="plain" :disabled="busy" @click="edit(false)">取消</button>
            <button v-if="config" type="button" class="subtle" :disabled="busy" @click="configure(true)">清除配置</button>
            <div class="spacer"/>
            <button type="button" class="inline-action" @click="perform(()=>api.page('console'))">开发者后台<ArrowUpRight :size="14"/></button>
            <button type="button" class="inline-action" @click="perform(()=>api.page('huawei'))">配置说明<ArrowUpRight :size="14"/></button>
          </div>
        </form>
      </template>
      <template v-else-if="config">
        <h1>登录华为帐号</h1>
        <p>在浏览器中向华为授权获取基本资料。登录后，这里会显示你的昵称。</p>
        <div class="buttons">
          <button class="primary" @click="login">使用浏览器登录<ExternalLink :size="15"/></button>
          <button class="plain" @click="edit(true)">更改配置</button>
        </div>
      </template>
      <p v-if="error" role="alert" class="warning">{{ error }}</p>
      <p v-else-if="message" role="status" class="feedback">{{ message }}</p>
      <div v-if="!pending" class="setup-note">
        <ShieldCheck :size="18"/>
        <div>
          <strong>帐号与文件权限</strong>
          <p>华为帐号用于确认身份。打开家庭共享盘时，请在 Mac 系统窗口里登录。</p>
          <button class="link" @click="emit('remote')">设置外网访问<ArrowUpRight :size="14"/></button>
        </div>
      </div>
    </section>
  </div>
</template>
