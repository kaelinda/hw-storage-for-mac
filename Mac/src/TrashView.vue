<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { Trash2, Undo2, Folder } from 'lucide-vue-next'
import { date, fileIcon } from './format'
import type { Removed } from '../electron/manage'
const emit = defineEmits<{ error: [message: string] }>()
const items = ref<Removed[]>([])
const busy = ref(false)
async function load(id?: string, type?: 'restore' | 'purge') {
  busy.value = true
  try {
    if (id && type) await window.storage[type](id)
    items.value = await window.storage.removed()
  } catch (e) {
    emit('error', (e as Error).message)
  } finally {
    busy.value = false
  }
}
onMounted(() => load())
</script>
<template>
  <p class="trash-info">仅显示通过 HWStorage 在此位置删除的内容。还原需要原文件夹仍在，永久删除会释放空间。</p>
  <div v-if="!items.length" class="empty"><Trash2/><h2>{{busy?'正在读取…':'废纸篓为空'}}</h2></div>
  <div v-else class="scroll">
    <div class="item" v-for="item in items" :key="item.id">
      <component :is="item.folder?Folder:fileIcon(item.path.at(-1)!)" class="item-icon" :size="23"/>
      <div class="item-content"><strong class="clip">{{item.path.at(-1)}}</strong>
        <small class="clip" :title="item.path.join('/')">{{date(item.at)}} · {{item.path.join(' / ')}}</small>
      </div>
      <button class="plain" :disabled="busy" @click="load(item.id,'restore')"><Undo2 :size="15"/>还原</button>
      <button class="icon danger" :disabled="busy" title="永久删除" aria-label="永久删除" @click="load(item.id,'purge')"><Trash2 :size="16"/></button>
    </div>
  </div>
</template>
<style scoped>
.trash-info { font-size:12.5px; padding:20px 27px 8px; }
</style>
