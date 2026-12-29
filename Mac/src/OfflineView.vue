<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowDownToLine, ChevronLeft, CloudDownload, Eye, Folder, Trash2 } from 'lucide-vue-next'
import { bytes, date, fileIcon } from './format'
import type { Entry } from '../electron/files'
import type { OfflineItem } from '../electron/offline'
const props = defineProps<{ items: OfflineItem[]; connected: boolean }>()
const emit = defineEmits<{ notice: [message: string, fail?: boolean]; refresh: []; browse: [] }>()
const api = window.storage
const total = computed(() => props.items.reduce((sum, i) => sum + i.size, 0))
const contents = ref<{ item: OfflineItem; parts: string[]; files: Entry[] }>()
async function run(work: () => Promise<unknown>) {
  try {
    await work()
  } catch (e) {
    emit('notice', (e as Error).message, true)
  }
}
function inspect(item: OfflineItem, parts: string[], folder: boolean) {
  run(async () => {
    if (!folder) return api.viewCopy(item.id, parts)
    const files = [...(await api.offlineFolder(item.id, [...parts])).entries]
    files.sort(
      (a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
    )
    contents.value = { item, parts, files }
  })
}
function back() {
  const data = contents.value
  if (data?.parts.length) inspect(data.item, data.parts.slice(0, -1), true)
  else contents.value = undefined
}
function download(item: OfflineItem, parts: string[] = []) {
  run(async () => {
    if (await api.exportCopy(item.id, [...parts])) emit('notice', '已加入传输队列')
  })
}
</script>
<template>
  <template v-if="contents">
    <section class="toolbar batch">
      <button class="icon" title="返回离线列表" @click="back"><ChevronLeft/></button>
      <strong class="clip">{{ [contents.item.name,...contents.parts].join(' / ') }}</strong><span class="spacer"/>
      <button @click="download(contents.item,contents.parts)"><ArrowDownToLine/>导出此文件夹</button>
    </section>
    <div class="scroll">
      <div class="item" v-for="entry in contents.files" :key="entry.name">
        <component :is="entry.folder ? Folder : fileIcon(entry.name)" class="item-icon" :size="22"/>
        <div class="item-content">
          <button class="clip title" :title="entry.name" @click="inspect(contents.item,[...contents.parts,entry.name],entry.folder)">{{ entry.name }}</button>
          <small>{{entry.folder?'文件夹':bytes(entry.size)}} · {{date(entry.modified)}}</small>
        </div>
        <button class="plain" @click="download(contents.item,[...contents.parts,entry.name])">导出</button>
      </div>
      <div v-if="!contents.files.length" class="empty"><Folder/><h2>没有可显示的文件</h2></div>
    </div>
    <footer><span>{{ contents.files.length }} 项</span><span>本地副本 · {{date(contents.item.savedAt)}}</span></footer>
  </template>
  <div v-else-if="!items.length" class="empty"><CloudDownload/><h2>还没有离线副本</h2>
    <p>在文件列表选择文件或文件夹，点「存为离线副本」。断网后也能在这里浏览和导出。</p>
    <button class="plain" @click="emit('browse')">{{connected?'浏览文件':'连接设备'}}</button>
  </div>
  <template v-else>
    <div class="scroll">
      <div class="item" v-for="item in items" :key="item.id">
        <component :is="item.folder?Folder:fileIcon(item.name)" class="item-icon" :size="23"/>
        <div class="item-content"><button class="clip title" :title="item.source" @click="inspect(item,[],item.folder)">{{ item.name }}</button>
          <small>{{item.folder?'文件夹 · ':''}}{{bytes(item.size)}} · 保存于 {{date(item.savedAt)}}</small></div>
        <button class="icon" :title="item.folder?'浏览':'预览'" :aria-label="item.folder?'浏览':'预览'" @click="inspect(item,[],item.folder)"><Eye :size="17"/></button>
        <button class="plain" @click="download(item)">导出</button>
        <button class="icon" title="释放本地空间" aria-label="释放本地空间" @click="run(async()=>{if(await api.release(item.id))emit('refresh')})"><Trash2 :size="16"/></button>
      </div>
    </div>
    <footer><span>在原位置再次保存可更新离线副本</span><span>占用 {{bytes(total)}}</span></footer>
  </template>
</template>
