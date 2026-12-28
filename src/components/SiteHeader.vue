<script setup>
import { changeLanguage, language, t, theme, toggleTheme } from '../locale.js';
</script>

<template>
  <header class="topbar shell">
    <a class="brand" href="/">
      <img src="/assets/cat.png" alt="" width="38" height="38">
      TEETEE <span>IT22</span>
    </a>
    <div class="header-controls">
      <slot />
      <button class="header-option" type="button" :aria-label="t('เปลี่ยนภาษา')"
        @click="changeLanguage(language === 'th' ? 'en' : 'th')">{{ language === 'th' ? 'EN' : 'ไทย' }}</button>
      <button class="header-option" type="button" :aria-label="t(theme === 'dark' ? 'ธีมสว่าง' : 'ธีมมืด')"
        @click="toggleTheme">{{ theme === 'dark' ? '☀' : '☾' }}</button>
    </div>
  </header>
</template>
