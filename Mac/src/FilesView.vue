<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Ellipsis,
  Eye,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDriveDownload,
  RefreshCw,
  Search,
  SquarePen,
  Trash2,
  Unplug,
  UploadCloud,
  X,
} from 'lucide-vue-next'
import type { Entry, Listing, Location } from '../electron/files'
import { bytes, date, fileIcon, shortPath } from './format'
import FolderPicker from './FolderPicker.vue'

const props = defineProps<{ root: Location; path: string[]; issue: string }>()
const emit = defineEmits<{
  folder: [parts: string[]]
  notice: [message: string, failed?: boolean]
  connect: []
  trash: []
}>()
const api = window.storage
const listing = ref<Listing>()
const loading = ref(false)
const loadError = ref('')
const search = ref('')
const sortField = ref<'name' | 'size' | 'modified'>('name')
const ascending = ref(true)
const order = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const files = computed(() =>
  (listing.value?.entries ?? [])
    .filter((e) => e.name.toLowerCase().includes(search.value.trim().toLowerCase()))
    .sort((a, b) => {
      const key = sortField.value
      return (
        Number(b.folder) - Number(a.folder) ||
        (ascending.value ? 1 : -1) * (key === 'name' ? order.compare(a.name, b.name) : a[key] - b[key])
      )
    })
)
const selected = ref<string[]>([])
const allSelected = computed(
  () => files.value.length > 0 && files.value.every((row) => selected.value.includes(row.name))
)
const selection = computed(() => files.value.filter((e) => selected.value.includes(e.name)))
const menu = ref<{ top: number; left: number }>()
const dialog = ref<HTMLDialogElement>()
const picker = ref<InstanceType<typeof FolderPicker>>()
const form = ref({ name: '', old: '', error: '' })
const saving = ref(false)
const scroll = ref<HTMLDivElement>()
const over = ref<string>()
const dragged = ref<string[]>([])
type Batch = { action: 'copy' | 'move'; names: string[]; from: string[] }
const clipboard = ref<Batch>()
let batch: Batch
let anchor = -1
let epoch = 0

function clear() {
  selected.value = []
  menu.value = undefined
  anchor = -1
}
function toggleAll() {
  if (allSelected.value) clear()
  else selected.value = files.value.map((row) => row.name)
}
watch(search, clear)
function select(row: Entry, event: MouseEvent, additive = false) {
  const index = files.value.findIndex((e) => e.name === row.name)
  if (event.shiftKey && anchor >= 0) {
    selected.value = files.value.slice(Math.min(anchor, index), Math.max(anchor, index) + 1).map((e) => e.name)
    return
  }
  anchor = index
  if (event.metaKey || event.ctrlKey || additive) {
    selected.value = selected.value.includes(row.name)
      ? selected.value.filter((n) => n !== row.name)
      : [...selected.value, row.name]
  } else selected.value = [row.name]
}
function context(event: MouseEvent, row: Entry) {
  if (!selected.value.includes(row.name)) selected.value = [row.name]
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  menu.value = {
    top: Math.max(8, Math.min(event.clientY || rect.bottom, innerHeight - 288)),
    left: Math.max(8, Math.min(event.clientX || rect.left, innerWidth - 198)),
  }
}
async function browse(path: string[], fresh = true) {
  const version = ++epoch
  emit('folder', path)
  if (fresh) {
    clear()
    listing.value = undefined
    search.value = ''
    if (scroll.value) scroll.value.scrollTop = 0
  }
  loadError.value = ''
  loading.value = true
  try {
    const data = await api.list(path)
    if (version !== epoch) return
    listing.value = data
    selected.value = selected.value.filter((n) => data.entries.some((e) => e.name === n))
  } catch (e) {
    if (version === epoch) {
      listing.value = undefined
      loadError.value = (e as Error).message
      clear()
    }
  } finally {
    if (version === epoch) loading.value = false
  }
}
function refresh() {
  return browse([...props.path], false)
}
defineExpose({ refresh })
function toggleSort(field: typeof sortField.value) {
  ascending.value = sortField.value === field ? !ascending.value : true
  sortField.value = field
}
async function run(fn: () => Promise<unknown>) {
  menu.value = undefined
  try {
    await fn()
  } catch (e) {
    emit('notice', (e as Error).message, true)
    await refresh()
  }
}
function inspect(entry: Entry, event?: MouseEvent) {
  if (event && (event.metaKey || event.ctrlKey || event.shiftKey)) return select(entry, event)
  const path = [...props.path, entry.name]
  if (entry.folder) browse(path)
  else run(() => api.preview(path))
}
function naming(old = '') {
  menu.value = undefined
  form.value = { old, name: old, error: '' }
  dialog.value?.showModal()
  requestAnimationFrame(() => {
    const el = dialog.value?.querySelector('input')
    el?.focus()
    el?.setSelectionRange(0, old.lastIndexOf('.') > 0 ? old.lastIndexOf('.') : old.length)
  })
}
async function submitName() {
  if (saving.value) return
  saving.value = true
  const { name, old } = form.value
  try {
    if (old) await api.rename([...props.path], old, name.trim())
    else await api.create([...props.path], name.trim())
    dialog.value?.close()
    clear()
    await refresh()
  } catch (e) {
    form.value.error = (e as Error).message
  } finally {
    saving.value = false
  }
}
function queue(kind: 'save' | 'download', names = selected.value) {
  const list = [...names]
  run(async () => {
    if (await api[kind]([...props.path], list)) emit('notice', '已加入传输队列 · ' + list.length + ' 项')
  })
}
function countAdded(n: number) {
  if (n) emit('notice', n + ' 项已加入传输队列')
}
function target(action: Batch['action']) {
  menu.value = undefined
  batch = { action, names: [...selected.value], from: [...props.path] }
  const label = action === 'copy' ? '复制' : '移动'
  picker.value?.show(label + ' ' + batch.names.length + ' 项到…', label + '到这里')
}
function organize(task: Batch, dest: string[]) {
  run(async () => {
    await api.organize([...task.from], [...task.names], [...dest], task.action)
    if (task.action === 'move') {
      if (task === clipboard.value) clipboard.value = undefined
      emit('notice', '已移动 ' + task.names.length + ' 项')
      await refresh()
    } else countAdded(task.names.length)
    clear()
  })
}
function trash() {
  run(async () => {
    if (await api.remove([...props.path], [...selected.value])) {
      emit('notice', '已移到 HWStorage 废纸篓')
      clear()
      await refresh()
    }
  })
}
function drag(e: DragEvent, entry: Entry) {
  if (!e.dataTransfer) return
  if (!selected.value.includes(entry.name)) selected.value = [entry.name]
  dragged.value = [...selected.value]
  e.dataTransfer.effectAllowed = 'copyMove'
  e.dataTransfer.setData('application/x-hwstorage', 'selection')
}
function dragOut(entry: Entry) {
  const names = selected.value.includes(entry.name) ? selected.value : [entry.name]
  run(() => api.dragOut([...props.path], [...names]))
}
function hovering(e: DragEvent, id: string) {
  if (!e.dataTransfer) return
  const inside = dragged.value.length > 0
  if (!inside && !e.dataTransfer.types.includes('Files')) return
  e.preventDefault()
  e.dataTransfer.dropEffect = inside && !e.altKey ? 'move' : 'copy'
  over.value = id
}
function endDrag() {
  over.value = undefined
  dragged.value = []
}
function drop(e: DragEvent, dest: string[]) {
  if (dragged.value.length) {
    if (dest.join('/') !== props.path.join('/'))
      organize({ action: e.altKey ? 'copy' : 'move', from: props.path, names: dragged.value }, dest)
  } else if (e.dataTransfer?.files.length) {
    const files = Array.from(e.dataTransfer.files)
    run(async () => countAdded(await api.drop([...dest], files)))
  }
  endDrag()
}
function shortcut(e: KeyboardEvent) {
  if (document.querySelector('dialog[open]') || e.target instanceof HTMLInputElement) return
  const k = e.key.toLowerCase()
  const cmd = e.metaKey || e.ctrlKey
  if (k === 'escape') {
    clear()
    clipboard.value = undefined
    return
  }
  if (cmd && k === 'f') document.querySelector<HTMLInputElement>('.search input')?.focus()
  else if (cmd && k === 'r') refresh()
  else if (cmd && k === 'arrowup' && props.path.length) browse(props.path.slice(0, -1))
  else if (cmd && k === 'a') selected.value = files.value.map((e) => e.name)
  else if (cmd && k === 'v' && clipboard.value) organize(clipboard.value, [...props.path])
  else if (!selected.value.length) return
  else if (cmd && (k === 'c' || k === 'x')) {
    clipboard.value = { action: k === 'c' ? 'copy' : 'move', from: [...props.path], names: [...selected.value] }
    emit('notice', '已选 ' + selected.value.length + ' 项，到目标目录按 ⌘V 粘贴')
  } else if ((cmd && k === 'backspace') || k === 'delete') trash()
  else if (k === 'enter' && selected.value.length === 1 && !(e.target instanceof HTMLButtonElement))
    naming(selected.value[0])
  else if (k === ' ' && selection.value.length === 1 && !(e.target instanceof HTMLButtonElement))
    inspect(selection.value[0])
  else return
  e.preventDefault()
}
function outside(e: Event) {
  if (!(e.target as HTMLElement).closest?.('.file-menu')) menu.value = undefined
}
onMounted(() => {
  browse([...props.path])
  document.addEventListener('keydown', shortcut)
  document.addEventListener('pointerdown', outside)
  window.addEventListener('dragend', endDrag)
})
onUnmounted(() => {
  epoch++
  document.removeEventListener('keydown', shortcut)
  document.removeEventListener('pointerdown', outside)
  window.removeEventListener('dragend', endDrag)
})
</script>

<template>
  <header @dragover.prevent @drop.prevent="endDrag">
    <button class="icon" title="上一级（⌘↑）" aria-label="上一级" :disabled="!path.length" @click="browse(path.slice(0,-1))"><ChevronLeft :size="19"/></button>
    <div class="crumbs">
      <button @click="browse([])" :title="root.path" :class="{over:over==='root'}" @dragover.stop="hovering($event,'root')" @drop.prevent.stop="drop($event,[])">{{ root.name }}</button>
      <template v-for="(segment,i) in path" :key="i">
        <ChevronRight :size="14"/><button @click="browse(path.slice(0,i+1))" :title="segment" :class="{over:over==='crumb'+i}" @dragover.stop="hovering($event,'crumb'+i)" @drop.prevent.stop="drop($event,path.slice(0,i+1))">{{ segment }}</button>
      </template>
    </div>
    <div class="spacer"></div>
    <button class="icon" title="刷新（⌘R）" aria-label="刷新" @click="refresh"><RefreshCw :size="16" :class="{spin:loading}"/></button>
    <label class="search"><Search :size="15"/><input type="search" v-model="search" aria-label="搜索当前文件夹" placeholder="搜索当前文件夹"></label>
  </header>
  <section class="toolbar" v-if="!selected.length">
    <span class="clip muted" :title="root.path">{{ root.remote ? '远程共享盘' : root.network ? '共享盘' : '本地文件夹' }} · {{ shortPath(root.path) }}</span><div class="spacer"></div>
    <button v-if="clipboard" class="plain" @click="organize(clipboard,path)"><ClipboardPaste :size="15"/>粘贴 {{ clipboard.names.length }} 项</button>
    <button class="plain" :disabled="!listing" @click="naming()"><FolderPlus :size="16"/>新建文件夹</button>
    <button class="primary" :disabled="!listing" @click="run(async()=>countAdded(await api.upload([...path])))"><ArrowUpFromLine :size="16"/>上传</button>
  </section>
  <section class="toolbar batch" v-else>
    <button class="icon" title="取消选择" @click="clear"><X :size="16"/></button><strong>已选 {{ selected.length }} 项</strong><div class="spacer"/>
    <button @click="queue('download')"><ArrowDownToLine/>下载</button>
    <button @click="queue('save')"><HardDriveDownload/>离线</button>
    <button @click="target('copy')"><Copy/>复制到</button>
    <button @click="target('move')"><FolderInput/>移动到</button>
    <button @click="naming(selected[0])" v-if="selected.length===1"><SquarePen/>重命名</button>
    <button @click="trash" class="danger"><Trash2/>删除</button>
  </section>
  <div class="scroll file-scroll" ref="scroll" @scroll="menu=undefined" @dragover="hovering($event,'surface')"
    @dragleave="!scroll?.contains($event.relatedTarget as Node|null) && (over=undefined)" @drop.prevent.stop="drop($event,path)">
    <div v-if="loadError || issue" class="empty"><Unplug/><h2>无法读取此位置</h2><p>{{ issue || loadError }}</p><button class="plain" @click="emit('connect')">重新连接</button></div>
    <template v-else>
      <table>
        <thead><tr>
          <th v-for="col in (['name','size','modified'] as const)" :key="col">
            <input v-if="col==='name'" type="checkbox" aria-label="全选" :checked="allSelected" :indeterminate="!!selected.length && !allSelected" @change="toggleAll">
            <button @click="toggleSort(col)">{{ {name:'名称',size:'大小',modified:'修改时间'}[col] }}<component v-if="sortField===col" :is="ascending ? ChevronUp : ChevronDown" :size="13"/></button>
          </th><th>操作</th>
        </tr></thead>
        <tbody><tr v-for="entry in files" :key="entry.name" :class="{selected:selected.includes(entry.name),over:over==='row'+entry.name}"
          @click="select(entry,$event)" @contextmenu.prevent="context($event,entry)"
          draggable="true" @dragstart="drag($event,entry)" @dragover="entry.folder && ($event.stopPropagation(),hovering($event,'row'+entry.name))"
          @drop="entry.folder && ($event.stopPropagation(),$event.preventDefault(),drop($event,[...path,entry.name]))">
          <th scope="row"><div class="cell">
            <input type="checkbox" :aria-label="'选择 '+entry.name" :checked="selected.includes(entry.name)" @click.stop="select(entry,$event,true)">
            <button class="file" :title="entry.name" @click.stop="inspect(entry,$event)">
              <Folder v-if="entry.folder" class="folder" :size="21"/><component v-else :is="fileIcon(entry.name)" :size="19"/>
              <span class="clip">{{ entry.name }}</span>
            </button>
          </div></th>
          <td>{{ entry.folder ? '—' : bytes(entry.size) }}</td><td>{{ date(entry.modified) }}</td>
          <td><div class="actions" @click.stop>
            <button class="icon" aria-label="存为离线副本" title="存为离线副本" @click="queue('save',[entry.name])"><HardDriveDownload :size="16"/></button>
            <button class="icon" aria-label="下载，也可拖到访达" title="下载到 Mac" draggable="true" @dragstart.stop.prevent="dragOut(entry)" @click="queue('download',[entry.name])"><ArrowDownToLine :size="16"/></button>
            <button class="icon" aria-label="更多操作" title="更多操作" @click="context($event,entry)"><Ellipsis :size="17"/></button>
          </div></td>
        </tr></tbody>
      </table>
      <div v-if="!files.length" class="empty">
        <FolderOpen/><h2>{{ loading ? '正在读取…' : search ? '没有找到匹配的文件' : '没有可显示的文件' }}</h2>
        <button class="link" v-if="search" @click="search=''">清除搜索</button>
        <p v-else-if="!loading">从访达拖入文件或文件夹即可上传</p>
      </div>
      <div v-if="over==='surface' && !dragged.length" class="drop-veil"><UploadCloud :size="37"/>松开以上传到此文件夹</div>
    </template>
  </div>
  <footer v-if="listing"><span>{{ files.length }} 项{{ listing.omitted ? ' · 已略过 '+listing.omitted+' 项' : '' }}</span>
    <span class="spacer"/><span v-if="listing.free!==null">{{ bytes(listing.free) }} 可用</span>
    <button class="bin" title="废纸篓" @click="emit('trash')"><Trash2 :size="13"/>废纸篓</button>
  </footer>
  <div v-if="menu && selection.length" class="file-menu" :style="{top:menu.top+'px',left:menu.left+'px'}" @click="menu=undefined">
    <button v-if="selection.length===1" @click="inspect(selection[0])"><Eye/>{{ selection[0].folder?'打开':'快速预览' }}</button>
    <button @click="queue('download')"><ArrowDownToLine/>下载到 Mac</button>
    <button @click="queue('save')"><HardDriveDownload/>存为离线副本</button>
    <button v-if="selection.length===1" @click="run(()=>api.reveal([...path,selected[0]]))"><FolderOpen/>在访达中显示</button>
    <hr>
    <button @click="target('copy')"><Copy/>复制到…</button>
    <button @click="target('move')"><FolderInput/>移动到…</button>
    <button v-if="selection.length===1" @click="naming(selected[0])"><SquarePen/>重命名</button>
    <hr><button @click="trash" class="danger"><Trash2/>移到废纸篓</button>
  </div>
  <dialog ref="dialog">
    <form @submit.prevent="submitName">
      <h2>{{ form.old?'重命名':'新建文件夹' }}</h2>
      <input autofocus class="name-input" v-model="form.name" aria-label="名称" placeholder="输入名称" @input="form.error=''">
      <p v-if="form.error" role="alert" class="warning">{{ form.error }}</p>
      <div class="end"><button type="button" class="plain" @click="dialog?.close()">取消</button><button class="primary" :disabled="!form.name.trim()||saving">{{ form.old?'保存':'创建' }}</button></div>
    </form>
  </dialog>
  <FolderPicker ref="picker" :root="root.name" @selected="organize(batch,$event)"/>
</template>
