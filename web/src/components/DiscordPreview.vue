<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { formatFileSize, type SubmissionPreview } from '../api/contracts';
import { discordBot, discordTimestamp, isDiscordImage } from '../discord-preview';

const props = defineProps<{
  preview: SubmissionPreview;
  avatarUrl?: string;
}>();

const avatarLoadFailed = ref(false);
const hasAvatar = computed(() => Boolean(props.avatarUrl) && !avatarLoadFailed.value);
const previewImages = computed(() => props.preview.attachments.filter((attachment) => isDiscordImage(attachment.mime) && Boolean(attachment.previewUrl)));
const previewFiles = computed(() => props.preview.attachments.filter((attachment) => !isDiscordImage(attachment.mime) && Boolean(attachment.previewUrl)));

watch(() => props.avatarUrl, () => {
  avatarLoadFailed.value = false;
});

function discordEmbedStyle(color: string): Record<string, string> {
  return { '--discord-embed-color': color };
}
</script>

<template>
  <div class="discord-preview" aria-label="Discord-Vorschau">
    <img v-if="hasAvatar" class="discord-preview__avatar" :src="avatarUrl" alt="" @error="avatarLoadFailed = true" />
    <span v-else class="discord-preview__avatar discord-preview__avatar--fallback" aria-hidden="true">M</span>
    <div class="discord-preview__body">
      <div class="discord-preview__identity"><strong>{{ discordBot.name }}</strong><span class="bot-label">APP</span><time :datetime="preview.createdAt">{{ discordTimestamp(preview.createdAt) }}</time></div>
      <div v-if="previewImages.length || previewFiles.length" class="discord-preview__attachments">
        <img v-for="attachment in previewImages" :key="attachment.id" class="discord-preview__image" :src="attachment.previewUrl" :alt="attachment.originalName" />
        <a v-for="attachment in previewFiles" :key="attachment.id" class="discord-preview__file" :href="attachment.previewUrl" target="_blank" rel="noreferrer"><span aria-hidden="true">📄</span><span>{{ attachment.originalName }}</span><small>{{ formatFileSize(attachment.sizeBytes) }}</small></a>
      </div>
      <div class="discord-embed" :style="discordEmbedStyle(preview.embedColor)">
        <div class="discord-embed__accent"></div>
        <div class="discord-embed__content">
          <p class="discord-embed__author">✨ Einsendung von {{ preview.author }}</p>
          <h3 class="discord-embed__title">🎄 {{ preview.title }}</h3>
          <p v-if="preview.text" class="discord-embed__copy">{{ preview.text }}</p>
          <p v-else class="discord-embed__copy">Zu dieser Einsendung gehören Bilder. 📎</p>
          <p class="discord-embed__footer">🎁 Einsendung {{ preview.reference }} <span aria-hidden="true">•</span> {{ discordTimestamp(preview.createdAt) }}</p>
        </div>
      </div>
    </div>
  </div>
</template>
