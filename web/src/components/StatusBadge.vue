<script setup lang="ts">
import AppIcon from './AppIcon.vue';

export type StatusTone = 'draft' | 'review' | 'approved' | 'published' | 'rejected' | 'quiet';

withDefaults(defineProps<{
  tone: StatusTone;
  label: string;
  table?: boolean;
}>(), {
  table: false
});
</script>

<template>
  <span class="status-badge" :class="[`status-badge--${tone}`, { 'status-badge--table': table }]">
    <AppIcon v-if="table && tone === 'draft'" class="status-badge__draft-icon" name="draft" />
    <span v-else-if="!table" class="status-badge__dot" aria-hidden="true"></span>
    {{ label }}
  </span>
</template>
