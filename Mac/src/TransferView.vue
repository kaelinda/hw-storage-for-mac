<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowDownToLine,
  ArrowDownUp,
  ArrowUpFromLine,
  Check,
  Copy,
  HardDriveDownload,
  History,
  Pause,
  Play,
  RotateCw,
  X,
} from 'lucide-vue-next'
import type { Job } from '../electron/queue'
import { bytes } from './format'
const props = defineProps<{ jobs: Job[] }>()
const emit = defineEmits<{ error: [error: string] }>()
const api = window.storage
const filter = ref('全部')
const group = (job: Job) =>
  ['已取消', '已完成'].includes(job.status) ? '已结束' : job.status === '失败' ? '失败' : '进行中'
const shown = computed(() => props.jobs.filter((job) => filter.value === '全部' || group(job) === filter.value))
const pauseable = (job: Job) => job.status === '等待中' || job.status === '传输中'
const icons = {
  上传: ArrowUpFromLine,
  下载: ArrowDownToLine,
  离线保存: HardDriveDownload,
  导出: ArrowDownToLine,
  复制: Copy,
  备份: History,
}
async function action(type: 'resume' | 'pause' | 'cancel', jobs: Job[]) {
  try {
    await Promise.all(jobs.map((job) => api[type](job.id)))
  } catch (e) {
    emit('error', (e as Error).message)
  }
}
</script>

<template>
  <div v-if="!jobs.length" class="empty"><ArrowDownUp/><h2>暂无传输任务</h2><p>上传、下载、复制和备份任务会显示在这里。</p></div>
  <template v-else>
    <section class="toolbar transfer-bar">
      <div class="segments">
        <button v-for="f in ['全部','进行中','失败','已结束']" :key="f" :class="{active:f===filter}" @click="filter=f">{{ f }} <span v-if="f==='失败' && jobs.some(j=>j.status==='失败')">{{jobs.filter(j=>j.status==='失败').length}}</span></button>
      </div>
      <div class="spacer"/>
      <button v-if="jobs.some(pauseable)" class="subtle" @click="action('pause',jobs.filter(pauseable))">全部暂停</button>
      <button v-if="jobs.some(j=>j.status==='已暂停')" class="subtle" @click="action('resume',jobs.filter(j=>j.status==='已暂停'))">全部继续</button>
      <button v-if="jobs.some(j=>j.status==='失败')" class="subtle" @click="action('resume',jobs.filter(j=>j.status==='失败'))">重试失败项</button>
    </section>
    <div class="scroll">
      <div v-if="!shown.length" class="empty"><Check/><h2>暂无符合条件的传输</h2></div>
      <div class="item" v-for="job in shown" :key="job.id">
        <component :is="icons[job.operation]" :size="21" class="item-icon"/>
        <div class="item-content"><strong class="clip" :title="job.name">{{ job.name }}</strong>
          <small :class="{warning:job.error}">{{ job.operation }} · {{ job.status }}{{job.error ? ' · '+job.error: job.result ? ' · '+job.result : ''}}
            <template v-if="job.total!=null && !job.error && !job.result && job.status!=='已取消'"> · {{job.status!=='已完成'? bytes(job.bytes||0)+' / ':''}}{{bytes(job.total)}}</template>
          </small>
          <progress v-if="group(job)==='进行中'" :value="job.progress"/>
        </div>
        <span v-if="group(job)==='进行中'" class="percent">{{Math.floor(100*job.progress)}}%</span>
        <button v-if="pauseable(job)" class="icon" title="暂停" aria-label="暂停" @click="action('pause',[job])"><Pause :size="16"/></button>
        <button v-if="job.status==='已暂停'" class="plain" title="继续" @click="action('resume',[job])"><Play :size="14"/>继续</button>
        <button v-if="job.status==='失败'" class="plain" title="重试" @click="action('resume',[job])"><RotateCw :size="14"/>重试</button>
        <button v-if="group(job)!=='已结束'" class="icon" title="取消传输" :disabled="job.status==='取消中'" aria-label="取消传输" @click="action('cancel',[job])"><X :size="17"/></button>
        <Check v-if="job.status==='已完成'" :size="18" class="success"/>
      </div>
    </div>
    <footer><span>{{shown.length}} 项</span><span>上传、下载、复制和导出可在重启后手动继续</span></footer>
  </template>
</template>

<style scoped>
.transfer-bar { padding-bottom:9px;gap:6px; }
.segments { display:flex; background:#f0f2f6; border-radius:9px; padding:3px; gap:2px; }
.segments button { padding:5px 14px; font-size:12.5px; color:#556074; font-weight:500; border-radius:6px; }
.segments button.active { color:#1d2d45; background:#fff; box-shadow:0 1px 3px #33486026; }
.segments button span { color:#bd483d; }
.percent { font-variant-numeric:tabular-nums; color:#59677c; }
@media(max-width:940px) { .segments button {padding:5px 9px} .subtle {font-size:12px; padding:4px} }
</style>
