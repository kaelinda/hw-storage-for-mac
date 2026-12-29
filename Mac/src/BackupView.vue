<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  ArrowRight,
  ChevronRight,
  Clock3,
  Folder,
  FolderOpen,
  HardDrive,
  History,
  Laptop,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-vue-next'
import type { Location } from '../electron/files'
import type { BackupAction, BackupView } from '../electron/backup'
import type { Job } from '../electron/queue'
import { date, shortPath } from './format'
import FolderPicker from './FolderPicker.vue'
const props = defineProps<{ root?: Location; path: string[]; jobs: Job[] }>()
const emit = defineEmits<{
  connect: []
  jobs: []
  notice: [message: string, failed?: boolean]
  reopen: [id: string]
  folder: [parts: string[]]
}>()
const api = window.storage
const periods = [
  { value: 15, label: '每 15 分钟' },
  { value: 60, label: '每小时' },
  { value: 360, label: '每 6 小时' },
  { value: 1440, label: '每天' },
]
const plans = ref<BackupView[]>([])
const form = ref({ source: '', name: '', minutes: 60, parent: [] as string[], enabled: true })
const picker = ref<InstanceType<typeof FolderPicker>>()
const editing = ref(false)
const busy = ref(false)
const error = ref('')
const destination = computed(() => [props.root?.name, ...form.value.parent].join(' / '))
const off = api.onBackups((value) => (plans.value = value))
onUnmounted(off)
async function run(work: () => Promise<void>) {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    await work()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
onMounted(() =>
  run(async () => {
    plans.value = await api.backups()
  })
)
function start() {
  form.value = { source: '', name: '', minutes: 60, parent: [...props.path], enabled: true }
  editing.value = true
  error.value = ''
}
function choose() {
  run(async () => {
    const path = await api.backupSource()
    if (path) {
      form.value.source = path
      form.value.name = path.split('/').at(-1) + '备份'
    }
  })
}
function save() {
  run(async () => {
    const { source, name, minutes, enabled, parent } = form.value
    if (!props.root?.id) throw new Error('请先连接备份设备。')
    if (await api.addBackup(source, props.root.id, { name: name.trim(), parent: [...parent], minutes, enabled })) {
      editing.value = false
      emit('notice', '已创建计划，正在准备首次备份')
    }
  })
}
function action(id: string, kind: BackupAction, minutes?: number) {
  run(async () => {
    await api.backupAction(id, kind, minutes)
    plans.value = await api.backups()
  })
}
function status(plan: BackupView) {
  return props.jobs.find((job) => job.id === plan.job)
}
</script>

<template>
  <div class="setup-scroll">
    <section class="settings backups">
      <div class="backup-heading">
        <div class="account-icon"><History :size="29"/></div>
        <button v-if="!editing && plans.length && root" class="plain" @click="start"><Plus :size="15"/>新建计划</button>
      </div>
      <h1>{{ editing?'新建备份计划':plans.length?'备份计划':'把重要文件备份到家里' }}</h1>
      <p>只复制新增或修改的文件。在 Mac 上删除文件，备份里仍会保留一份。</p>
      <p v-if="error" class="warning" role="alert">{{error}}</p>
      <form v-if="editing && root" class="backup-form" @submit.prevent="save">
        <label>Mac 上的文件夹</label>
        <button class="path-btn" type="button" :disabled="busy" @click="choose">
          <Laptop :size="17"/><span class="clip" :title="form.source">{{ shortPath(form.source)||'选择要备份的文件夹' }}</span><FolderOpen :size="16"/>
        </button>
        <label>备份到</label>
        <button class="path-btn" type="button" @click="picker?.show('选择备份位置','选择此位置',form.parent)">
          <HardDrive :size="17"/><span class="clip" :title="destination">{{destination}}</span><ChevronRight :size="16"/>
        </button>
        <label for="backup-name">新建备份文件夹</label>
        <input class="name-input" id="backup-name" v-model="form.name" placeholder="例如，文稿备份" required>
        <div class="row-line">
          <label for="backup-time">自动备份</label>
          <select id="backup-time" :disabled="!form.enabled" v-model="form.minutes">
            <option v-for="opt in periods" :value="opt.value" :key="opt.value">{{opt.label}}</option>
          </select>
          <input type="checkbox" role="switch" aria-label="启用自动备份" v-model="form.enabled">
        </div>
        <p>{{form.enabled?'连接此位置时自动执行，之后按所选间隔检查。':'创建时备份一次，之后可手动运行。'}}跳过隐藏项目、链接和特殊文件，原有版本存放在「历史版本」中。</p>
        <div class="buttons">
          <button type="submit" class="primary" :disabled="busy||!form.source||!form.name.trim()">创建并备份</button>
          <button type="button" class="plain" :disabled="busy" @click="editing=false;error=''">取消</button>
        </div>
        <FolderPicker ref="picker" :root="root.name" @selected="form.parent=$event"/>
      </form>
      <template v-else>
        <div v-if="!plans.length" class="backup-start">
          <div class="direction">
            <div><Laptop :size="23"/><strong>这台 Mac</strong><small>选择原文件夹</small></div>
            <ArrowRight :size="21"/>
            <div><HardDrive :size="23"/><strong class="clip" :title="root?.path">{{root?.name || '家庭存储'}}</strong><small>保留最新和历史版本</small></div>
          </div>
          <button v-if="root" class="primary" @click="start"><Plus :size="16"/>新建计划</button>
          <button v-else class="primary" @click="emit('connect')">先连接备份位置 <ArrowRight :size="15"/></button>
        </div>
        <div class="plan" v-for="plan in plans" :key="plan.id">
          <div class="row-line">
            <strong class="clip" :title="plan.source">{{ plan.source.split('/').at(-1) }}</strong>
            <select v-if="plan.enabled" aria-label="修改备份频率" :value="plan.minutes" :disabled="busy"
              @change="action(plan.id,'interval',Number(($event.target as HTMLSelectElement).value))">
              <option v-for="opt in periods" :value="opt.value" :key="opt.value">{{opt.label}}</option>
            </select>
            <small v-else>手动备份</small>
            <input type="checkbox" role="switch" aria-label="启用自动备份" :checked="plan.enabled" :disabled="busy" @change="action(plan.id,plan.enabled?'disable':'enable')">
          </div>
          <div class="plan-path"><Laptop :size="15"/><span class="clip" :title="plan.source">{{shortPath(plan.source)}}</span></div>
          <div class="plan-path"><Folder :size="15"/><span class="clip" :title="plan.device.address">{{[plan.device.name,...plan.folder].join(' / ')}}</span></div>
          <p v-if="status(plan) && status(plan)?.status!=='失败'"><button type="button" class="inline-action" @click="emit('jobs')">{{status(plan)?.status}} · 查看传输 <ChevronRight :size="13"/></button></p>
          <p v-else-if="plan.error" class="warning" role="alert">{{plan.error}}</p>
          <p v-else-if="plan.lastRun" class="feedback"><ShieldCheck :size="14"/> {{date(plan.lastRun)}} · {{plan.result}}</p>
          <div class="buttons">
            <template v-if="plan.device.id===root?.id">
              <button v-if="!plan.job || status(plan)?.status==='失败'" class="plain" :disabled="busy" @click="action(plan.id,'run')">{{plan.error?'重试备份':'立即备份'}}</button>
              <button class="plain" @click="emit('folder',plan.folder)">查看备份</button>
            </template>
            <button v-else class="plain" @click="emit('reopen',plan.device.id)">连接目标设备</button>
            <div class="spacer"/><button class="icon" title="移除计划" :disabled="busy || !!plan.job" @click="action(plan.id,'forget')"><Trash2 :size="16"/></button>
          </div>
        </div>
        <div class="setup-note"><Clock3 :size="17"/><div>
          <strong>关掉窗口也能继续备份</strong>
          <p>保持应用在菜单栏运行，当前连接到计划指定的位置时才会自动备份。退出应用会停止定时检查。</p>
        </div></div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.backups { width:min(84%,580px); padding-top:clamp(22px,5vh,52px); }
.backup-heading { display:flex; align-items:center; justify-content:space-between; }
.backup-start { margin:26px 0; }
.direction { background:#f6f8fc; border-radius:12px; display:grid; grid-template-columns:minmax(0,1fr) 24px minmax(0,1fr); padding:25px 8px; align-items:center; color:#7190b8; margin-bottom:23px; }
.direction div { display:grid; justify-items:center; gap:5px; }
.direction strong { font-size:14px; color:#20324d; font-weight:570; margin-top:4px; max-width:98%; }
.direction div svg { color:var(--blue); }
.backups .primary { height:36px; }
.backup-form { margin-top:21px; }
.backup-form>label { display:block; margin:15px 0 8px; }
.path-btn,.backup-form .name-input { width:100%; height:37px; border:1px solid #d4dae4; border-radius:8px; margin:0; font-size:13px; }
.path-btn { justify-content:flex-start; padding:0 12px; gap:10px; }
.path-btn>svg:last-child { margin-left:auto; color:var(--blue); }
.path-btn:hover { background:#f6f9fe; }
.backup-form .row-line { margin-top:19px; }
.row-line label,.row-line strong { margin-right:auto; }
select { font:inherit; font-size:12.5px; padding:4px 6px; border-radius:6px; border:1px solid #e1e5eb; color:#344663; background:#f7f8fb; }
.plan { padding:20px 0 0; border-top:1px solid var(--hairline); margin-top:23px; }
.plan-path,.plan .feedback { display:flex; align-items:center; gap:8px; font-size:12.5px; margin-top:10px; }
.plan-path { color:var(--muted); }
.plan-path span { user-select:text; }
.plan .buttons { margin-top:12px; }
</style>
