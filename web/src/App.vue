<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ApiError, newIdempotencyKey, PortalApi } from './api/client';
import {
  formatDate,
  matchesFilter,
  presentationFor,
  submissionTextLength,
  timelineFor,
  validationErrors,
  type Attachment,
  type PortalUser,
  type Submission,
  type SubmissionDetail,
  type SubmissionFilter,
  type SubmissionPreview
} from './api/contracts';
import LogoMark from './components/LogoMark.vue';
import DiscordPreview from './components/DiscordPreview.vue';
import LandingFaq from './components/LandingFaq.vue';
import StatusBadge from './components/StatusBadge.vue';
import AppIcon from './components/AppIcon.vue';
import { defaultDiscordEmbedColor, discordEmbedColors } from './discord-preview';
import { parsePortalRoute, pathForFilter, pathForSubmission } from './portal-routes';
import { imageUploadAccept, imageUploadDescription, isSupportedImageUpload } from './upload-policy';
import { discordLimits, formatBinaryMegabytes } from './discord-limits';

type Screen = 'landing' | 'hub' | 'editor' | 'detail';
type UploadState = { id: string; name: string; previewUrl?: string; progress: number; state: 'uploading' | 'failed'; error?: string };
type HistoryMode = 'push' | 'replace' | 'none';

const api = new PortalApi();
const user = ref<PortalUser | null>(null);
const screen = ref<Screen>('landing');
const loading = ref(true);
const busy = ref(false);
const feedback = ref('');
const activeFilter = ref<SubmissionFilter>('all');
const submissions = ref<Submission[]>([]);
const selectedDetail = ref<SubmissionDetail | null>(null);
const serverPreview = ref<SubmissionPreview | null>(null);
const draftTitle = ref('');
const draftParts = ref<string[]>(['']);
const draftEmbedColor = ref<string>(defaultDiscordEmbedColor);
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle');
const uploads = ref<UploadState[]>([]);
const draggedAttachmentID = ref<string | null>(null);
const attachmentDropTargetID = ref<string | null>(null);
const attachmentOrderSaving = ref(false);
const reviewConfirmed = ref(false);
const faviconUrl = ref<string>();
const faviconLoadFailed = ref(false);
const discordBotAvatarUrl = ref<string>();
const publicChannelUrl = ref<string>();

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let hydratingDraft = false;
let saveInFlight: Promise<boolean> | undefined;
let draftVersion = 0;
let savedDraftVersion = -1;

const filterContent: Record<SubmissionFilter, { label: string; copy: string }> = {
  all: { label: 'Übersicht', copy: 'Hier hast du eine Übersicht über alle deine Entwürfe, Einreichungen und Veröffentlichungen.' },
  draft: { label: 'Entwürfe', copy: 'Hier kannst du angefangene Ideen in Ruhe weiterführen.' },
  ready: { label: 'Bereit', copy: 'Diese Entwürfe sind bereit für deinen letzten Blick vor dem Einsenden.' },
  review: { label: 'Eingesendet', copy: 'Diese Einsendungen hast du bereits eingereicht – sie werden aktuell von den Moderatoren der Marmeladenoma auf unsere Richtlinien geprüft und dann automatisiert veröffentlicht.' },
  approved: { label: 'Angenommen', copy: 'Diese Einsendungen wurden angenommen und warten auf ihren Platz im Märchenland.' },
  published: { label: 'Veröffentlicht', copy: '' },
  rejected: { label: 'Abgelehnt', copy: 'Diese Einsendungen wurden diesmal leider nicht veröffentlicht. Mach dir aber keine Sorgen – vielleicht passt deine nächste Idee besser, wir würden uns freuen, wenn du es nochmal versuchst.' },
  archived: { label: 'Archiv', copy: 'Hier liegen deine archivierten Entwürfe und vergangenen Einsendungen – du kannst sie nicht mehr bearbeiten, aber noch ansehen.' }
};

const filters: { key: SubmissionFilter; label: string }[] = [
  { key: 'all', label: filterContent.all.label },
  { key: 'review', label: filterContent.review.label },
  { key: 'published', label: filterContent.published.label },
  { key: 'rejected', label: filterContent.rejected.label },
  { key: 'archived', label: filterContent.archived.label }
];

const filteredSubmissions = computed(() => submissions.value.filter((submission) => matchesFilter(submission, activeFilter.value)));
const activeFilterContent = computed(() => filterContent[activeFilter.value]);
const currentPresentation = computed(() => selectedDetail.value ? presentationFor(selectedDetail.value) : null);
const editable = computed(() => selectedDetail.value?.status === 'DRAFT');
const draftErrors = computed(() => validationErrors(draftTitle.value, draftParts.value, selectedDetail.value?.attachments.length ?? 0));
const hasPendingUploads = computed(() => uploads.value.some((upload) => upload.state === 'uploading'));
const attachmentInteractionsDisabled = computed(() => !editable.value || busy.value || hasPendingUploads.value || attachmentOrderSaving.value);
const canReview = computed(() => editable.value && draftErrors.value.length === 0 && !busy.value && !hasPendingUploads.value);
const totalCharacters = computed(() => submissionTextLength(draftParts.value));
const attachmentBytes = computed(() => selectedDetail.value?.attachments.reduce((total, attachment) => total + attachment.sizeBytes, 0) ?? 0);
const timeline = computed(() => selectedDetail.value ? timelineFor(selectedDetail.value) : []);
const hasCustomFavicon = computed(() => Boolean(faviconUrl.value) && !faviconLoadFailed.value);

onMounted(() => {
  window.addEventListener('popstate', handleHistoryNavigation);
  void bootstrap();
});
onBeforeUnmount(() => {
  if (saveTimer) clearTimeout(saveTimer);
  uploads.value.forEach(releaseUploadPreview);
  window.removeEventListener('popstate', handleHistoryNavigation);
});

watch([draftTitle, draftParts, draftEmbedColor], () => {
  if (hydratingDraft || !editable.value || !selectedDetail.value) return;
  draftVersion += 1;
  reviewConfirmed.value = false;
  scheduleSave();
}, { deep: true, flush: 'sync' });

async function bootstrap(): Promise<void> {
  loading.value = true;
  feedback.value = '';
  await loadBranding();
  try {
    const session = await api.me();
    api.setCSRFToken(session.csrfToken);
    user.value = session.user;
    await refreshSubmissions();
    await syncScreenToLocation('replace');
  } catch {
    screen.value = 'landing';
  } finally {
    loading.value = false;
  }
}

async function loadBranding(): Promise<void> {
  try {
    const config = await api.publicConfig();
    faviconUrl.value = config.faviconUrl || undefined;
    faviconLoadFailed.value = false;
    discordBotAvatarUrl.value = config.discordBotAvatarUrl || undefined;
    publicChannelUrl.value = config.publicChannelUrl || undefined;
    setBrowserFavicon(faviconUrl.value);
  } catch {
    // The built-in mark remains available when the portal is temporarily unreachable.
  }
}

function resetFavicon(): void {
  faviconLoadFailed.value = true;
  setBrowserFavicon();
}

function setBrowserFavicon(url?: string): void {
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!icon) return;
  icon.href = url || '/images/favicon.svg';
  if (url) icon.removeAttribute('type');
  else icon.type = 'image/svg+xml';
}

function discordSwatchStyle(color: string): Record<string, string> {
  return { '--discord-embed-color': color };
}

async function refreshSubmissions(): Promise<void> {
  submissions.value = await api.listSubmissions();
}

function login(returnTo = window.location.pathname): void {
  window.location.assign(`/auth/discord/start?returnTo=${encodeURIComponent(returnTo)}`);
}

async function logout(): Promise<void> {
  busy.value = true;
  try {
    await api.logout();
  } catch {
    // A locally cleared session is still the safest outcome for the portal view.
  } finally {
    user.value = null;
    submissions.value = [];
    selectedDetail.value = null;
    serverPreview.value = null;
    screen.value = 'landing';
    setLocation('/', 'replace');
    busy.value = false;
  }
}

function setFilter(filter: SubmissionFilter): void {
  showHub(filter, 'push');
}

function showHub(filter: SubmissionFilter, historyMode: HistoryMode): void {
  activeFilter.value = filter;
  screen.value = 'hub';
  selectedDetail.value = null;
  serverPreview.value = null;
  setLocation(pathForFilter(filter), historyMode);
}

function setLocation(path: string, historyMode: HistoryMode): void {
  if (historyMode === 'none' || window.location.pathname === path) return;
  window.history[historyMode === 'push' ? 'pushState' : 'replaceState']({}, '', path);
}

function filterForSubmission(submission: Submission): SubmissionFilter {
  if (submission.status === 'DRAFT') return 'all';
  if (['IN_REVIEW', 'APPROVED', 'PUBLISHING', 'PUBLISH_FAILED'].includes(submission.status)) return 'review';
  if (submission.status === 'PUBLISHED') return 'published';
  if (submission.status === 'REJECTED') return 'rejected';
  return 'archived';
}

async function syncScreenToLocation(historyMode: HistoryMode): Promise<void> {
  const route = parsePortalRoute(window.location.pathname);
  if (route.kind === 'hub') {
    showHub(route.filter, historyMode === 'replace' ? 'replace' : 'none');
    return;
  }
  await openSubmission(route.id, historyMode === 'replace' ? 'replace' : 'none');
}

function handleHistoryNavigation(): void {
  if (user.value) void syncScreenToLocation('none');
}

function filterCount(filter: SubmissionFilter): number {
  return submissions.value.filter((submission) => matchesFilter(submission, filter)).length;
}

async function createDraft(): Promise<void> {
  busy.value = true;
  feedback.value = '';
  try {
    const draft = await api.createDraft();
    submissions.value = [draft, ...submissions.value];
    activeFilter.value = 'draft';
    await openSubmission(draft.id);
  } catch (error) {
    showError(error, 'Der neue Entwurf konnte nicht angelegt werden.');
  } finally {
    busy.value = false;
  }
}

async function openSubmission(id: string, historyMode: HistoryMode = 'push'): Promise<void> {
  busy.value = true;
  feedback.value = '';
  try {
    const detail = await api.getSubmission(id);
    applyDetail(detail);
    activeFilter.value = filterForSubmission(detail);
    screen.value = detail.status === 'DRAFT' ? 'editor' : 'detail';
    const path = pathForSubmission(detail.id, detail.status);
    setLocation(path, historyMode === 'none' && window.location.pathname !== path ? 'replace' : historyMode);
  } catch (error) {
    showError(error, 'Diese Einsendung konnte nicht geladen werden.');
    if (historyMode !== 'push') showHub('all', 'replace');
  } finally {
    busy.value = false;
  }
}

function applyDetail(detail: SubmissionDetail): void {
  selectedDetail.value = { ...detail, auditEvents: detail.auditEvents ?? [] };
  upsertSummary(detail);
  hydratingDraft = true;
  draftTitle.value = detail.title ?? '';
  draftParts.value = detail.parts.length ? detail.parts.map((part) => part.content) : [''];
  draftEmbedColor.value = detail.embedColor || defaultDiscordEmbedColor;
  uploads.value.forEach(releaseUploadPreview);
  uploads.value = [];
  draftVersion = 0;
  // Details originate from the server, so the freshly opened draft is already
  // persisted before the person changes anything in this editor session.
  savedDraftVersion = 0;
  saveState.value = 'saved';
  // A technically complete draft is still not sent until the person actively reviews it in this editor session.
  reviewConfirmed.value = false;
  hydratingDraft = false;
  serverPreview.value = null;
  void loadPreview(detail.id);
}

function upsertSummary(submission: Submission): void {
  const index = submissions.value.findIndex((item) => item.id === submission.id);
  if (index === -1) submissions.value = [submission, ...submissions.value];
  else submissions.value.splice(index, 1, submission);
}

function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveState.value = 'saving';
  saveTimer = setTimeout(() => { void saveDraft(); }, 700);
}

async function saveDraft(): Promise<boolean> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = undefined;
  while (true) {
    const detail = selectedDetail.value;
    if (!detail || detail.status !== 'DRAFT') return false;
    if (saveInFlight) {
      if (!await saveInFlight) return false;
      continue;
    }
    if (savedDraftVersion === draftVersion && saveState.value === 'saved') return true;

    const version = draftVersion;
    const title = draftTitle.value;
    const parts = [...draftParts.value];
    const embedColor = draftEmbedColor.value;
    saveState.value = 'saving';
    saveInFlight = (async () => {
      try {
        const saved = await api.updateDraft(detail.id, title, parts, embedColor);
        if (selectedDetail.value?.id === detail.id) {
          selectedDetail.value = { ...saved, auditEvents: saved.auditEvents ?? [] };
          upsertSummary(saved);
          savedDraftVersion = version;
          saveState.value = 'saved';
          await loadPreview(saved.id);
        }
        return true;
      } catch (error) {
        saveState.value = 'error';
        showError(error, 'Deine Änderungen konnten nicht gespeichert werden. Deine Eingaben bleiben hier erhalten.');
        return false;
      }
    })();
    try {
      if (!await saveInFlight) return false;
    } finally {
      saveInFlight = undefined;
    }
  }
}

function addTextPart(): void { draftParts.value.push(''); }

function removeTextPart(index: number): void {
  if (draftParts.value.length === 1) {
    draftParts.value[0] = '';
    return;
  }
  draftParts.value.splice(index, 1);
}

async function loadPreview(id: string): Promise<void> {
  try {
    const preview = await api.preview(id);
    if (selectedDetail.value?.id === id) serverPreview.value = preview;
  } catch {
    if (selectedDetail.value?.id === id) serverPreview.value = null;
  }
}

function attachmentPreviewUrl(attachment: Attachment): string {
  if (attachment.previewUrl) return attachment.previewUrl;
  const submissionID = selectedDetail.value?.id;
  return submissionID ? `/api/submissions/${encodeURIComponent(submissionID)}/uploads/${encodeURIComponent(attachment.id)}` : '';
}

function releaseUploadPreview(upload: UploadState): void {
  if (upload.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(upload.previewUrl);
}

function dismissFailedUpload(upload: UploadState): void {
  if (upload.state !== 'failed') return;
  releaseUploadPreview(upload);
  uploads.value = uploads.value.filter((candidate) => candidate.id !== upload.id);
}

function startAttachmentDrag(event: DragEvent, attachmentID: string): void {
  if (attachmentInteractionsDisabled.value) {
    event.preventDefault();
    return;
  }
  draggedAttachmentID.value = attachmentID;
  event.dataTransfer?.setData('text/plain', attachmentID);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
}

function finishAttachmentDrag(): void {
  draggedAttachmentID.value = null;
  attachmentDropTargetID.value = null;
}

function noteAttachmentDragOver(attachmentID: string): void {
  if (!attachmentInteractionsDisabled.value && draggedAttachmentID.value !== attachmentID) {
    attachmentDropTargetID.value = attachmentID;
  }
}

async function dropAttachment(event: DragEvent, targetID: string): Promise<void> {
  event.preventDefault();
  const sourceID = draggedAttachmentID.value ?? event.dataTransfer?.getData('text/plain');
  if (!sourceID || sourceID === targetID || attachmentInteractionsDisabled.value) {
    finishAttachmentDrag();
    return;
  }

  const submissionID = selectedDetail.value?.id;
  if (!submissionID) return;
  let originalAttachments: Attachment[] | undefined;
  attachmentOrderSaving.value = true;
  try {
    if (!await saveDraft() || selectedDetail.value?.id !== submissionID) return;
    const detail = selectedDetail.value;
    const sourceIndex = detail.attachments.findIndex((attachment) => attachment.id === sourceID);
    const targetIndex = detail.attachments.findIndex((attachment) => attachment.id === targetID);
    if (sourceIndex === -1 || targetIndex === -1) return;

    originalAttachments = [...detail.attachments];
    const attachments = [...detail.attachments];
    const [movedAttachment] = attachments.splice(sourceIndex, 1);
    attachments.splice(targetIndex, 0, movedAttachment!);
    selectedDetail.value = { ...detail, attachments };

    const saved = await api.reorderAttachments(submissionID, attachments.map((attachment) => attachment.id));
    if (selectedDetail.value?.id === submissionID) {
      selectedDetail.value = { ...saved, auditEvents: saved.auditEvents ?? [] };
      upsertSummary(saved);
      reviewConfirmed.value = false;
      await loadPreview(submissionID);
    }
  } catch (error) {
    if (originalAttachments && selectedDetail.value?.id === submissionID) {
      selectedDetail.value = { ...selectedDetail.value, attachments: originalAttachments };
    }
    showError(error, 'Die Bildreihenfolge konnte nicht gespeichert werden.');
  } finally {
    attachmentOrderSaving.value = false;
    finishAttachmentDrag();
  }
}

async function handleFiles(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = '';
  if (!selectedDetail.value || !editable.value || files.length === 0) return;
  if (busy.value || hasPendingUploads.value) {
    feedback.value = 'Bitte warte, bis der laufende Upload abgeschlossen ist.';
    return;
  }
  const imageFiles = files.filter(isSupportedImageUpload);
  for (const file of files.filter((candidate) => !isSupportedImageUpload(candidate))) {
    uploads.value.push({
      id: `${file.name}-${file.lastModified}-${uploads.value.length}`,
      name: file.name,
      progress: 0,
      state: 'failed',
      error: 'Bitte wähle ein Bild im Format JPEG, PNG, WebP, GIF oder AVIF.'
    });
  }
  if (imageFiles.length === 0) return;
  let plannedCount = selectedDetail.value.attachments.length;
  let plannedBytes = attachmentBytes.value;
  const acceptedFiles: File[] = [];
  for (const file of imageFiles) {
    let error = '';
    if (plannedCount >= discordLimits.maxAttachments) {
      error = `Eine Discord-Nachricht kann höchstens ${discordLimits.maxAttachments} Bilder enthalten.`;
    } else if (file.size > discordLimits.maxAttachmentBytes) {
      error = `Dieses Bild ist größer als ${formatBinaryMegabytes(discordLimits.maxAttachmentBytes)}.`;
    } else if (plannedBytes + file.size > discordLimits.maxTotalAttachmentBytes) {
      error = `Alle Bilder zusammen dürfen höchstens ${formatBinaryMegabytes(discordLimits.maxTotalAttachmentBytes)} groß sein.`;
    }
    if (error) {
      uploads.value.push({
        id: `${file.name}-${file.lastModified}-${uploads.value.length}`,
        name: file.name,
        progress: 0,
        state: 'failed',
        error
      });
      continue;
    }
    acceptedFiles.push(file);
    plannedCount += 1;
    plannedBytes += file.size;
  }
  if (acceptedFiles.length === 0) return;
  reviewConfirmed.value = false;
  for (const file of acceptedFiles) {
    const upload: UploadState = {
      id: `${file.name}-${file.lastModified}-${uploads.value.length}`,
      name: file.name,
      previewUrl: URL.createObjectURL(file),
      progress: 0,
      state: 'uploading'
    };
    const submissionID: string = selectedDetail.value!.id;
    saveState.value = 'saving';
    uploads.value.push(upload);
    try {
      const attachment = await api.upload(submissionID, file, (progress) => {
        const activeUpload = uploads.value.find((candidate) => candidate.id === upload.id);
        if (activeUpload) activeUpload.progress = progress;
      });
      const isCurrentDraft = selectedDetail.value?.id === submissionID;
      if (isCurrentDraft) {
        selectedDetail.value.attachments.push(attachment);
        selectedDetail.value.attachmentCount = selectedDetail.value.attachments.length;
        selectedDetail.value.updatedAt = new Date().toISOString();
        upsertSummary(selectedDetail.value);
      }
      // The upload is complete once the API confirms the attachment. Do not
      // keep the editor locked while its optional Discord preview refreshes.
      const activeUpload = uploads.value.find((candidate) => candidate.id === upload.id);
      if (activeUpload) releaseUploadPreview(activeUpload);
      uploads.value = uploads.value.filter((candidate) => candidate.id !== upload.id);
      if (isCurrentDraft && !await saveDraft()) void loadPreview(submissionID);
    } catch (error) {
      const activeUpload = uploads.value.find((candidate) => candidate.id === upload.id);
      if (activeUpload) {
        activeUpload.state = 'failed';
        activeUpload.error = messageFor(error, `„${file.name}“ konnte nicht hochgeladen werden.`);
      }
      if (saveState.value === 'saving' && !saveInFlight && savedDraftVersion === draftVersion) {
        saveState.value = 'saved';
      }
    }
  }
}

function confirmRemoveAttachment(attachment: Attachment): void {
  if (attachmentInteractionsDisabled.value) return;
  const confirmed = window.confirm(`„${attachment.originalName}“ wirklich löschen?`);
  if (confirmed) void removeAttachment(attachment);
}

async function removeAttachment(attachment: Attachment): Promise<void> {
  if (!selectedDetail.value || hasPendingUploads.value || attachmentOrderSaving.value) return;
  busy.value = true;
  try {
    await api.deleteAttachment(selectedDetail.value.id, attachment.id);
    selectedDetail.value.attachments = selectedDetail.value.attachments.filter((item) => item.id !== attachment.id);
    selectedDetail.value.attachmentCount = selectedDetail.value.attachments.length;
    upsertSummary(selectedDetail.value);
    reviewConfirmed.value = false;
    await loadPreview(selectedDetail.value.id);
  } catch (error) {
    showError(error, 'Der Anhang konnte nicht entfernt werden.');
  } finally {
    busy.value = false;
  }
}

async function reviewDraft(): Promise<void> {
  if (!canReview.value) return;
  const saved = await saveDraft();
  if (saved) reviewConfirmed.value = true;
}

async function confirmAndSubmitDraft(): Promise<void> {
  const confirmed = window.confirm(
    'Möchtest du deine Einsendung an das Team senden?\n\nDie Moderatoren der Marmeladenoma werden deine Einsendung lediglich prüfen, ob sie unseren Richtlinien entspricht und anschließend automatisiert veröffentlichen.'
  );
  if (!confirmed) return;
  await submitDraft();
}

async function submitDraft(): Promise<void> {
  const detail = selectedDetail.value;
  if (!detail || !reviewConfirmed.value) return;
  if (hasPendingUploads.value) {
    feedback.value = 'Bitte warte, bis alle Bilder hochgeladen wurden.';
    return;
  }
  busy.value = true;
  feedback.value = '';
  try {
    if (!await saveDraft()) return;
    const result = await api.submit(detail.id, newIdempotencyKey());
    const refreshed = await api.getSubmission(result.submission.id);
    applyDetail(refreshed);
    activeFilter.value = filterForSubmission(refreshed);
    screen.value = 'detail';
    setLocation(pathForSubmission(refreshed.id, refreshed.status), 'replace');
    feedback.value = result.alreadySubmitted
      ? 'Diese Einsendung war bereits unterwegs. Hier ist der aktuelle Status.'
      : 'Deine Einsendung ist jetzt beim Team. Du bekommst zusätzlich eine Empfangsbestätigung per Discord-DM.';
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      await openSubmission(detail.id, 'replace');
      feedback.value = 'Diese Einsendung wurde bereits verarbeitet. Hier ist der aktuelle Status.';
    } else {
      showError(error, 'Die Einsendung konnte gerade nicht übertragen werden.');
    }
  } finally {
    busy.value = false;
  }
}

async function archiveDraft(): Promise<void> {
  const detail = selectedDetail.value;
  if (!detail || !window.confirm('Diesen Entwurf wirklich archivieren? Inhalte werden anschließend nicht weiter bearbeitet.')) return;
  busy.value = true;
  try {
    await api.deleteDraft(detail.id);
    await refreshSubmissions();
    selectedDetail.value = null;
    serverPreview.value = null;
    showHub('archived', 'replace');
  } catch (error) {
    showError(error, 'Der Entwurf konnte nicht archiviert werden.');
  } finally {
    busy.value = false;
  }
}

function backToHub(filter: SubmissionFilter = activeFilter.value): void {
  if (saveState.value === 'saving') void saveDraft();
  showHub(filter, 'push');
  void refreshSubmissions().catch(() => undefined);
}

function showError(error: unknown, fallback: string): void { feedback.value = messageFor(error, fallback); }
function messageFor(error: unknown, fallback: string): string { return error instanceof ApiError ? error.message : fallback; }
</script>

<template>
  <div v-if="loading" class="loading-screen" role="status" aria-live="polite"><LogoMark compact /><span>Dein Märchenland wird geöffnet …</span></div>

  <main v-else-if="screen === 'landing'" class="landing-shell">
    <section class="landing-hero" aria-labelledby="landing-title"><div class="landing-hero__stars" aria-hidden="true"><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span></div><div class="landing-hero__content page-enter"><h1 id="landing-title"><span>Deine Einsendung.</span><em>Unsere Märcheninsel</em></h1><LandingFaq :public-channel-url="publicChannelUrl" /></div><button class="landing-submit-button" type="button" @click="login('/submissions')">Einsendung einreichen <AppIcon name="arrow-right" /></button></section>
    <p v-if="feedback" class="page-feedback page-feedback--landing" role="alert">{{ feedback }}</p>
  </main>

  <div v-else class="portal-shell">
    <div class="portal-stars" aria-hidden="true"><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span><span>✦</span><span>·</span><span>✧</span></div>
    <aside class="sidebar" aria-label="Deine Einsendungen"><a class="brand" href="/submissions" aria-label="Marmeladenoma Märchenland – Übersicht" @click.prevent="backToHub('all')"><img v-if="hasCustomFavicon" class="brand__favicon" :src="faviconUrl" alt="" @error="resetFavicon" /><LogoMark v-else /><span class="brand__copy"><span class="brand__name">Marmeladenoma</span><span class="brand__season">Advents Märchenland</span></span></a><div class="sidebar__label">Deine Einsendungen</div><nav class="side-nav"><button v-for="filter in filters" :key="filter.key" class="side-nav__item" :class="{ 'side-nav__item--active': screen === 'hub' && activeFilter === filter.key }" type="button" :aria-current="screen === 'hub' && activeFilter === filter.key ? 'page' : undefined" @click="setFilter(filter.key)"><span>{{ filter.label }}</span><span class="side-nav__count">{{ filterCount(filter.key) }}</span></button></nav><div class="sidebar__footer"><p>Dieses Advents-Special wurde für den Marmeladenoma-Discord-Server entwickelt. Solltest du technisches Interesse haben oder ein eigenes Advents-Special für deinen Server planen, findest du das vollständige Repository <a href="https://github.com/niklas3852/Maerchen-Bot" target="_blank" rel="noreferrer">hier</a>.</p></div></aside>
    <main class="main-content"><header class="topbar"><button v-if="screen !== 'hub'" class="back-button" type="button" @click="backToHub()"><AppIcon name="arrow-left" /> Übersicht</button><div v-else class="crumbs"><span>Mein Bereich</span><i aria-hidden="true">/</i><strong>{{ activeFilterContent.label }}</strong></div><div v-if="user" class="account"><div class="profile"><img v-if="user.avatarUrl" :src="user.avatarUrl" :alt="''" referrerpolicy="no-referrer" /><span v-else class="profile__avatar">{{ user.tag.slice(0, 1) }}</span><span class="profile__name">{{ user.tag }}</span></div><button class="logout-button" type="button" :disabled="busy" @click="logout">Abmelden</button></div></header>
      <div class="content-wrap"><p v-if="feedback" class="page-feedback" :class="{ 'page-feedback--success': feedback.startsWith('Deine Einsendung') }" role="status">{{ feedback }}</p>

        <section v-if="screen === 'hub'" class="hub page-enter" aria-labelledby="hub-title">
          <div class="welcome" :class="{ 'welcome--overview': activeFilter === 'all' }">
            <div>
              <h1 id="hub-title">{{ activeFilter === 'all' ? `Hallo, ${user?.tag}.` : activeFilterContent.label }}</h1>
              <p v-if="activeFilter === 'published'" class="welcome__copy">
                Herzlichen Glückwunsch, diese Einsendungen von dir wurden in unserem Kanal
                <a v-if="publicChannelUrl" class="welcome__channel-link" :href="publicChannelUrl" target="_blank" rel="noreferrer">Adventsspecial <span aria-hidden="true">↗</span><span class="sr-only"> in Discord öffnen</span></a><strong v-else>Adventsspecial</strong>
                veröffentlicht.
              </p>
              <p v-else class="welcome__copy">{{ activeFilterContent.copy }}</p>
            </div>
            <button class="button button--primary" type="button" :disabled="busy" @click="createDraft"><AppIcon name="plus" /> Neuer Entwurf</button>
          </div>
          <section v-if="activeFilter === 'all'" class="detail-aside welcome-info" aria-labelledby="welcome-info-title">
            <h2 id="welcome-info-title">Herzlich Willkommen beim Adventsspecial der Märcheninsel</h2>
            <p>Mit dem Button „Neuer Entwurf“ startest du eine Einsendung: Gib ihr einen Titel, schreibe deinen Text, füge gerne Bilder hinzu und prüfe sie vor dem Einsenden. Deine Einsendung kann dabei genauso individuell wie du selbst sein – beispielsweise ein Märchen, Gedichte, Zeichnungen, Kurzgeschichten oder auch persönliche Erfahrungen mit der Marmeladenoma, um nur ein paar Beispiele zu nennen. Über die Bereiche links wechselst du zwischen Eingesendetem, Veröffentlichtem und Archiv.</p>
            <p class="welcome-info__closing">Viel Spaß beim Einsenden! 🎄</p>
          </section>
          <div class="hub-list" :class="{ 'hub-list--empty': filteredSubmissions.length === 0 }" role="list" aria-label="Deine Einsendungen"><div v-if="filteredSubmissions.length" class="list-header" aria-hidden="true"><span>Beitrag</span><span>Status</span><span>Zuletzt geändert</span></div><button v-for="submission in filteredSubmissions" :key="submission.id" class="submission-row" type="button" role="listitem" @click="openSubmission(submission.id)"><span class="submission-row__main"><span class="submission-row__title">{{ submission.title || 'Ohne Titel' }}</span><span class="submission-row__excerpt">{{ submission.reference }}</span></span><StatusBadge :tone="presentationFor(submission).tone" :label="presentationFor(submission).label" table /><time class="submission-row__date" :datetime="submission.updatedAt">{{ formatDate(submission.updatedAt) }}</time><AppIcon class="submission-row__arrow" name="arrow-right" /></button><div v-if="filteredSubmissions.length === 0" class="empty-state"><span aria-hidden="true">✦</span><h2>Hier ist noch Platz für deine Ideen.</h2><p>In diesem Status hast du derzeit keine Einsendungen</p></div></div>
        </section>
        <section v-else-if="screen === 'editor' && selectedDetail" class="editor-layout page-enter" aria-label="Entwurf bearbeiten">
          <div class="editor-main">
            <div class="editor-heading"><p class="eyebrow">{{ selectedDetail.reference }}</p></div>
            <p class="editor-intro">Hier speichern wir deinen Entwurf – gespeicherte Änderungen bleiben nur bei dir lokal und werden an niemanden gesendet, bis du sie bewusst einreichst und bestätigst.</p>
            <p class="save-state" :class="`save-state--${saveState}`" aria-live="polite"><span aria-hidden="true">{{ saveState === 'saving' ? '◌' : saveState === 'saved' ? '✓' : saveState === 'error' ? '!' : '•' }}</span>{{ saveState === 'saving' ? 'Speichert …' : saveState === 'saved' ? 'Gespeichert' : saveState === 'error' ? 'Speichern fehlgeschlagen' : 'Noch nicht gespeichert' }}</p>
            <label class="field-label" for="draft-title">Titel <span>max. 180 Zeichen</span></label><input id="draft-title" v-model="draftTitle" class="text-input" maxlength="180" autocomplete="off" placeholder="Gib deiner Einsendung einen Titel" />
            <fieldset class="embed-color-picker"><legend class="field-label">Embed-Farbe <span>für die veröffentlichte Discord-Nachricht</span></legend><div class="embed-color-picker__options" role="radiogroup" aria-label="Embed-Farbe auswählen"><button v-for="color in discordEmbedColors" :key="color.value" class="embed-color-option" :class="{ 'embed-color-option--selected': draftEmbedColor === color.value }" :style="discordSwatchStyle(color.value)" type="button" role="radio" :aria-checked="draftEmbedColor === color.value" :aria-label="`${color.label} auswählen`" @click="draftEmbedColor = color.value"><span class="embed-color-option__swatch" aria-hidden="true"></span><span>{{ color.label }}</span></button></div></fieldset>
            <div class="parts-heading"><label class="field-label" for="draft-part-0">Deine Textteile</label><button class="inline-action" type="button" @click="addTextPart"><AppIcon name="plus" /> Textteil</button></div><div class="text-parts"><div v-for="(_, index) in draftParts" :key="index" class="text-part"><div class="text-part__label"><span>Teil {{ index + 1 }}</span><button v-if="draftParts.length > 1" type="button" @click="removeTextPart(index)">Entfernen</button></div><textarea :id="`draft-part-${index}`" v-model="draftParts[index]" class="text-area" :maxlength="discordLimits.maxTextLength" :rows="index === 0 ? 7 : 4" :placeholder="index === 0 ? 'Schreib einfach los – du kannst jederzeit weitermachen.' : 'Nächster Abschnitt'" /></div></div><p class="character-count" :class="{ 'character-count--warn': totalCharacters > discordLimits.maxTextLength * .9 }">{{ totalCharacters.toLocaleString('de-DE') }} / {{ discordLimits.maxTextLength.toLocaleString('de-DE') }} Zeichen</p>
            <label class="upload-zone" :class="{ 'upload-zone--disabled': busy || hasPendingUploads }" for="files"><span class="upload-zone__icon"><AppIcon name="upload" /></span><span><strong>Bilder hinzufügen</strong><small>{{ imageUploadDescription }} · max. {{ formatBinaryMegabytes(discordLimits.maxAttachmentBytes) }} je Bild · {{ selectedDetail.attachments.length }}/{{ discordLimits.maxAttachments }} Bilder · zusammen {{ formatBinaryMegabytes(attachmentBytes) }}/{{ formatBinaryMegabytes(discordLimits.maxTotalAttachmentBytes) }}</small></span><input id="files" type="file" :accept="imageUploadAccept" multiple :disabled="busy || hasPendingUploads" @change="handleFiles" /></label><TransitionGroup v-if="selectedDetail.attachments.length || uploads.length" tag="ul" name="attachment-postcard" class="attachment-postcards" aria-label="Bilder – Reihenfolge mit Ziehen ändern"><li v-for="(attachment, index) in selectedDetail.attachments" :key="attachment.id" class="attachment-postcard" :class="{ 'attachment-postcard--dragging': draggedAttachmentID === attachment.id, 'attachment-postcard--drop-target': attachmentDropTargetID === attachment.id, 'attachment-postcard--locked': attachmentInteractionsDisabled }" :draggable="!attachmentInteractionsDisabled" @dragstart="startAttachmentDrag($event, attachment.id)" @dragend="finishAttachmentDrag" @dragover.prevent="noteAttachmentDragOver(attachment.id)" @drop="dropAttachment($event, attachment.id)"><div class="attachment-postcard__surface"><img class="attachment-postcard__image" :src="attachmentPreviewUrl(attachment)" :alt="`${attachment.originalName} · Bild ${index + 1}`" /><button class="attachment-postcard__remove" type="button" :disabled="attachmentInteractionsDisabled" :aria-label="`Bild „${attachment.originalName}“ löschen`" title="Bild löschen" @click.stop="confirmRemoveAttachment(attachment)"><span aria-hidden="true">×</span></button></div><span class="sr-only">Bild {{ index + 1 }}. Zum Ändern der Reihenfolge ziehen.</span></li><li v-for="upload in uploads" :key="upload.id" class="attachment-postcard attachment-postcard--upload"><div class="attachment-postcard__surface"><img v-if="upload.previewUrl" class="attachment-postcard__image" :src="upload.previewUrl" :alt="upload.name" /><span v-else class="attachment-postcard__placeholder" aria-hidden="true">✦</span><p><strong>{{ upload.state === 'uploading' ? 'Wird hochgeladen' : 'Upload fehlgeschlagen' }}</strong><small v-if="upload.error" class="upload-error">{{ upload.error }}</small><small v-else>{{ upload.progress }} %</small></p><button v-if="upload.state === 'failed'" class="attachment-postcard__remove" type="button" :aria-label="`Upload „${upload.name}“ ausblenden`" title="Upload ausblenden" @click="dismissFailedUpload(upload)"><span aria-hidden="true">×</span></button></div></li></TransitionGroup><ul v-if="draftErrors.length" class="validation-list" aria-live="polite"><li v-for="error in draftErrors" :key="error">{{ error }}</li></ul><div class="editor-actions"><button class="button button--danger-quiet" type="button" :disabled="busy" @click="archiveDraft">Entwurf archivieren</button><div><button v-if="!reviewConfirmed" class="button button--primary" type="button" :disabled="!canReview" @click="reviewDraft">Zur Bestätigung prüfen <AppIcon name="arrow-right" /></button><button v-else class="button button--primary" type="button" :disabled="busy || hasPendingUploads" @click="confirmAndSubmitDraft">Jetzt einsenden <AppIcon name="arrow-right" /></button></div></div><p v-if="reviewConfirmed" class="ready-note"><span aria-hidden="true">✓</span> Alles sieht bereit aus. Mit dem nächsten Klick gibst du die Einsendung verbindlich an das Team weiter.</p>
          </div>
          <aside class="preview-panel" aria-labelledby="preview-title"><div class="preview-panel__heading"><div><h2 id="preview-title">Discord Vorschau</h2></div></div><p class="preview-panel__note">So sieht dein Beitrag aus, wenn du ihn absendest und er veröffentlicht wird. Die Vorschau aktualisiert sich in Echtzeit mit deinen Texten und Bildern.</p><DiscordPreview v-if="serverPreview" :preview="serverPreview" :avatar-url="discordBotAvatarUrl" /><div v-else class="preview-loading">Vorschau wird vorbereitet …</div></aside>
        </section>
        <section v-else-if="screen === 'detail' && selectedDetail" class="detail-view page-enter" aria-labelledby="detail-title"><div class="detail-hero"><div><p class="eyebrow">{{ selectedDetail.reference }}</p><h1 id="detail-title">{{ selectedDetail.title || 'Ohne Titel' }}</h1><p>{{ selectedDetail.status === 'PUBLISHED' ? 'Dein Beitrag ist nun im öffentlichen Märchenland sichtbar.' : 'Hier siehst du den aktuellen Stand deiner eingesendeten Version.' }}</p></div><StatusBadge :tone="currentPresentation?.tone ?? 'quiet'" :label="currentPresentation?.label ?? selectedDetail.status" /></div><div class="detail-grid"><section><h2>Verlauf</h2><ol class="timeline"><li v-for="entry in timeline" :key="`${entry.label}-${entry.at}`" :class="`timeline__item--${entry.state}`"><span aria-hidden="true"></span><div><strong>{{ entry.label }}</strong><p v-if="entry.detail">{{ entry.detail }}</p><time :datetime="entry.at">{{ formatDate(entry.at) }}</time></div></li></ol></section><aside class="detail-aside"><h2>Deine Einsendung</h2><dl><div><dt>Textteile</dt><dd>{{ selectedDetail.parts.length }}</dd></div><div><dt>Anhänge</dt><dd>{{ selectedDetail.attachments.length }}</dd></div><div><dt>Letzte Änderung</dt><dd>{{ formatDate(selectedDetail.updatedAt) }}</dd></div></dl><p v-if="['APPROVED', 'REJECTED'].includes(selectedDetail.status)" class="discord-note">Du bekommst diese Entscheidung zusätzlich per Discord-DM.</p><a v-if="selectedDetail.publicPostUrl" class="button button--primary" :href="selectedDetail.publicPostUrl" target="_blank" rel="noreferrer">Öffentlichen Beitrag öffnen <span aria-hidden="true">↗</span></a><p v-else-if="selectedDetail.status === 'PUBLISHED'" class="discord-note">Der Link zum öffentlichen Discord-Beitrag wird gerade vorbereitet.</p></aside></div><section class="read-only-content submitted-preview" aria-labelledby="submitted-preview-title"><h2 id="submitted-preview-title">Eingereichte Version</h2><DiscordPreview v-if="serverPreview" :preview="serverPreview" :avatar-url="discordBotAvatarUrl" /><div v-else class="preview-loading">Vorschau wird vorbereitet …</div></section></section>
      </div></main>
  </div>

</template>
