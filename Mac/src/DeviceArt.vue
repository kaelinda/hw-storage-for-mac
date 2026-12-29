<template>
  <svg class="device-art" viewBox="0 0 390 300" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="side" x1="0" x2="1" y1=".05" y2=".6">
        <stop stop-color="#626f81"/><stop offset=".18" stop-color="#495463"/><stop offset=".91" stop-color="#252d39"/><stop offset="1" stop-color="#161e2b"/>
      </linearGradient>
      <linearGradient id="rim" x1="0" x2=".85" y1="0" y2="1">
        <stop stop-color="#738399"/><stop offset=".12" stop-color="#d9e0e9"/><stop offset=".39" stop-color="#5e6c7f"/><stop offset=".74" stop-color="#293240"/><stop offset="1" stop-color="#8d9aaa"/>
      </linearGradient>
      <linearGradient id="shell" x1="0" x2="1" y1=".1" y2=".5">
        <stop stop-color="#424e60"/><stop offset=".12" stop-color="#2c3543"/><stop offset=".8" stop-color="#141c27"/><stop offset="1" stop-color="#101720"/>
      </linearGradient>
      <linearGradient id="top" x1="0" x2=".8" y1=".4" y2=".6">
        <stop stop-color="#aab6c4"/><stop offset="1" stop-color="#586574"/>
      </linearGradient>
      <linearGradient id="folder" x2=".3" y2="1">
        <stop stop-color="#8ed5ff"/><stop offset=".12" stop-color="#53baff"/><stop offset="1" stop-color="#1d79f3"/>
      </linearGradient>
      <linearGradient id="paper" x2="0" y2="1"><stop stop-color="white"/><stop offset="1" stop-color="#d9eaff"/></linearGradient>
      <filter id="blur"><feGaussianBlur stdDeviation="10"/></filter>
      <filter id="shadow" x="-.45" y="-.45" width="2" height="2"><feDropShadow dx="0" dy="8" stdDeviation="6" flood-color="#214e98" flood-opacity=".18"/></filter>
      <pattern id="vents" width="4.8" height="4.8" patternUnits="userSpaceOnUse">
        <circle cx="2.4" cy="2.4" r=".75" fill="#131d27"/>
      </pattern>
    </defs>
    <ellipse cx="194" cy="223" rx="171" ry="58" stroke="#dae6fa" transform="rotate(-7 194 223)"/>
    <ellipse cx="194" cy="223" rx="136" ry="43" stroke="#ceddf6" transform="rotate(-7 194 223)"/>
    <ellipse cx="185" cy="226" rx="107" ry="25" transform="rotate(-7 185 226)" fill="#263f68" opacity=".25" filter="url(#blur)"/>
    <path d="M106 73 Q106 59 122 56 L207 39 Q215 37 225 39 L269 47 Q284 49 284 68 L284 189 Q284 203 271 208 L188 240 Q181 243 166 240 L119 228 Q106 225 106 208Z" fill="url(#side)"/>
    <path d="M107 69 Q107 59 122 56 L207 39 Q215 37 225 39 L269 47 Q276 48 279 52 L185 76 L158 83 L109 78Z" fill="url(#top)"/>
    <path d="M188 79 280 55" stroke="#d9e2f2" stroke-opacity=".34" stroke-width="1.5"/>
    <g transform="matrix(1,-.36,0,1,201,196)"><rect width="66" height="34" fill="url(#vents)" opacity=".58"/></g>
    <g transform="matrix(1,.2,0,1,104,55)">
      <rect width="87" height="171" rx="17" fill="url(#rim)"/>
      <rect x="1.5" y="1.5" width="84" height="168" rx="16" fill="#0f151c"/>
      <rect x="4" y="4" width="79" height="163" rx="13" fill="url(#shell)" stroke="#4f5b70" stroke-width=".9"/>
      <rect x="41.5" y="26" width="3" height="13" rx="1.5" fill="#63efc4"/>
      <path d="M32 144h23" stroke="#8c97a6" stroke-linecap="round" stroke-width="1.5"/>
    </g>
    <g transform="translate(231 177) rotate(-8)" filter="url(#shadow)">
      <path d="M0 8q0-7 8-7h23q4 0 7 4l5 5h43q7 0 7 8v48H0Z" fill="#166de2"/>
      <rect x="6" y="15" width="82" height="41" rx="4" fill="url(#paper)"/>
      <path d="M-2 29 Q-3 22 5 22 H91 Q99 22 98 29 L94 67 Q93 74 85 74H10 Q2 74 2 66 Z" fill="url(#folder)" stroke="#b0deff" stroke-width=".9"/>
    </g>
    <g transform="translate(49 102) rotate(-8)" filter="url(#shadow)">
      <rect x="-4" y="-4" width="60" height="60" rx="18" fill="white"/>
      <path d="M9 22Q26 7 43 22M15.5 29Q26 19 36.5 29M23 36Q26 33 29 36" stroke="#227cf8" stroke-linecap="round" stroke-width="4.5"/>
    </g>
  </svg>
</template>
