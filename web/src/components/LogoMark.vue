<script setup lang="ts">
defineProps<{ compact?: boolean }>();
</script>

<template>
  <div class="logo-mark" :class="{ 'logo-mark--compact': compact }" aria-hidden="true">
    <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path class="logo-mark__glass" d="M16 27.5h32V47c0 5.523-4.477 10-10 10H26c-5.523 0-10-4.477-10-10V27.5Z" />
      <path class="logo-mark__lid" d="M13 20.5h38V29H13z" />
      <path class="logo-mark__jam" d="M22 38.5c3.3-5.2 16.7-5.2 20 0-1.6 5.8-5.1 9-10 9s-8.4-3.2-10-9Z" />
      <path class="logo-mark__spoon" d="M32 31.5V45M28.5 30c0-2 1.6-3.5 3.5-3.5s3.5 1.5 3.5 3.5-1.6 3.5-3.5 3.5-3.5-1.5-3.5-3.5Z" />
      <path class="logo-mark__spark" d="m49.5 14 .8 2.7L53 18l-2.7.8-.8 2.7-.8-2.7L46 18l2.7-.8.8-2.7Z" />
    </svg>
  </div>
</template>
