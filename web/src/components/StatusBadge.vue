<script setup lang="ts">
export type StatusTone = 'draft' | 'review' | 'approved' | 'published' | 'rejected' | 'quiet';

defineProps<{
  tone: StatusTone;
  label: string;
}>();
</script>

<template>
  <span class="status-badge" :class="`status-badge--${tone}`">
    <span class="status-badge__dot" aria-hidden="true"></span>
    {{ label }}
  </span>
</template>
