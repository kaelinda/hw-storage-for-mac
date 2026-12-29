<script setup lang="ts">
import { ref } from 'vue'
import { ArrowUp, ChevronRight, Folder, LoaderCircle } from 'lucide-vue-next'
import type { Entry } from '../electron/files'

const props = defineProps<{ root: string }>()
const emit = defineEmits<{ selected: [parts: string[]] }>()
const dialog = ref<HTMLDialogElement>()
const parts = ref<string[]>([])
const rows = ref<Entry[]>([])
const title = ref('')
const submit = ref('')
const busy = ref(false)
const error = ref('')
let request = 0

async function browse(path: string[]) {
  const token = ++request
  busy.value = true
  parts.value = path
  error.value = ''
  rows.value = []
  try {
    const data = await window.storage.list([...path])
    if (token === request)
      rows.value = data.entries.filter((e) => e.folder).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  } catch (e) {
    if (token === request) error.value = (e as Error).message
  } finally {
    if (token === request) busy.value = false
  }
}
function show(label: string, action: string, path: string[] = []) {
  title.value = label
  submit.value = action
  dialog.value?.showModal()
  browse(path)
}
defineExpose({ show })
</script>
<template>
  <dialog class="picker" ref="dialog">
    <h2>{{ title }}</h2>
    <div class="pick-heading">
      <button type="button" class="icon" title="上一级目录" :disabled="!parts.length" @click="browse(parts.slice(0,-1))"><ArrowUp :size="16"/></button>
      <span class="clip" :title="[props.root,...parts].join(' / ')">{{ [props.root,...parts].join(' / ') }}</span>
    </div>
    <div class="pick-list">
      <button type="button" v-for="row in rows" :key="row.name" @click="browse([...parts,row.name])">
        <Folder class="folder" :size="19"/><span class="clip">{{ row.name }}</span><div class="spacer"/><ChevronRight :size="14"/>
      </button>
      <p v-if="busy"><LoaderCircle class="spin" :size="18"/></p>
      <p v-else-if="error" class="warning">{{ error }}</p>
      <p v-else-if="!rows.length">没有子文件夹</p>
    </div>
    <div class="end">
      <button type="button" class="plain" @click="dialog?.close()">取消</button>
      <button type="button" class="primary" :disabled="busy || !!error" @click="dialog?.close();emit('selected',[...parts])">{{ submit }}</button>
    </div>
  </dialog>
</template>

<style scoped>
.picker { width:440px; }
.pick-heading { display:flex; gap:8px; align-items:center; margin:16px 0 6px; font-size:13px; font-weight:550; }
.pick-list { height:220px; overflow:auto; border:1px solid var(--hairline); border-radius:9px; padding:5px; }
.pick-list button { display:flex; width:100%; padding:9px; font-size:13px; gap:10px; }
.pick-list button:hover { background:#edf4ff; }
.folder { fill:#6ab9fe; color:#47aafa; }
.pick-list p { padding:30px 10px; text-align:center; font-size:13px; }
</style>
