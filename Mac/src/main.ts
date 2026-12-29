import { createApp } from 'vue'
import App from './App.vue'
import './font.css'
import './style.css'
import type { Bridge } from '../electron/preload'

declare global {
  interface Window { storage: Bridge }
}

createApp(App).mount('#app')
