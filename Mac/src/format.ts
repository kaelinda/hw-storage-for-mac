import { File, FileAudio, FileImage, FileText, FileVideo, FileArchive, Sheet } from 'lucide-vue-next'
export function fileIcon(name: string) {
  const ext = name.toLowerCase().split('.').pop()
  if (!ext) return File
  if (/^(png|jpe?g|bmp|heic|webp|tiff?|gif|avif)$/.test(ext)) return FileImage
  if (/^(mp4|mov|mkv|avi|webm|m4v)$/.test(ext)) return FileVideo
  if (/^(mp3|flac|wav|aac|m4a)$/.test(ext)) return FileAudio
  if (/^(pdf|docx?|txt|md|rtf|pages)$/.test(ext)) return FileText
  if (/^(xlsx?|numbers|csv)$/.test(ext)) return Sheet
  if (/^(zip|tar|gz|7z|rar)$/.test(ext)) return FileArchive
  return File
}
export function bytes(size: number) {
  const i = Math.max(0, Math.min(Math.floor(Math.log10(Math.max(1, size)) / 3), 4))
  return +(size / 1000 ** i).toFixed(1) + ' ' + ['B','KB','MB','GB','TB'][i]
}
const formatter = new Intl.DateTimeFormat('zh-CN', {year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false})
export function date(ms: number) { return formatter.format(ms) }

// Keep the folder name visible even when a parent has a very long name.
export function shortPath(path: string) {
  if (path.length <= 42) return path
  const tail = path.split('/').slice(-2)
  return '…/' + (tail.join('/').length <= 40 ? tail.join('/') : tail.at(-1))
}
