<script setup lang="ts">
import { computed, ref } from 'vue';
import LogoMark from './components/LogoMark.vue';
import StatusBadge from './components/StatusBadge.vue';

type StatusTone = 'draft' | 'review' | 'approved' | 'published' | 'rejected' | 'quiet';
type Filter = 'all' | 'draft' | 'review' | 'published' | 'rejected';

type Submission = {
  id: string;
  title: string;
  excerpt: string;
  status: string;
  tone: StatusTone;
  updated: string;
  reference: string;
  attachmentCount: number;
};

const activeFilter = ref<Filter>('all');
const selectedId = ref('snow-letter');
const title = ref('Ein Brief an den Winter');
const body = ref('Als der erste Schnee fiel, wurde unser Garten ganz still. Unter dem alten Apfelbaum glitzerte etwas Goldenes zwischen den Zweigen …');
const selectedFiles = ref<File[]>([]);
const previewOpen = ref(true);

const submissions = ref<Submission[]>([
  {
    id: 'snow-letter',
    title: 'Ein Brief an den Winter',
    excerpt: 'Eine kleine Geschichte vom ersten Schnee und einem goldenen Fund.',
    status: 'Entwurf',
    tone: 'draft',
    updated: 'Heute, 10:42',
    reference: 'M-2026-8A34F2',
    attachmentCount: 2
  },
  {
    id: 'lantern-song',
    title: 'Lied der Laternen',
    excerpt: 'Gedicht · 3 Textabschnitte · 1 Bild',
    status: 'In Prüfung',
    tone: 'review',
    updated: 'Gestern, 18:16',
    reference: 'M-2026-71C905',
    attachmentCount: 1
  },
  {
    id: 'forest-post',
    title: 'Post aus dem Tannenwald',
    excerpt: 'Foto-Reihe · 4 Bilder',
    status: 'Veröffentlicht',
    tone: 'published',
    updated: '22. November',
    reference: 'M-2026-45D8A1',
    attachmentCount: 4
  },
  {
    id: 'cinnamon',
    title: 'Zimtsterne im Nebel',
    excerpt: 'Kurzer Text · 1 Bild',
    status: 'Angenommen',
    tone: 'approved',
    updated: '19. November',
    reference: 'M-2026-913CDE',
    attachmentCount: 1
  },
  {
    id: 'paper-crown',
    title: 'Die Papierkrone',
    excerpt: 'Geschichte · 2 Textabschnitte',
    status: 'Nicht veröffentlicht',
    tone: 'rejected',
    updated: '16. November',
    reference: 'M-2026-2BEF77',
    attachmentCount: 0
  }
]);

const filteredSubmissions = computed(() => {
  if (activeFilter.value === 'all') return submissions.value;
  return submissions.value.filter((submission) => submission.tone === activeFilter.value);
});

const selectedSubmission = computed(() => submissions.value.find((submission) => submission.id === selectedId.value));

const navItems = computed(() => [
  { key: 'all' as const, label: 'Übersicht', count: submissions.value.length },
  { key: 'draft' as const, label: 'Entwürfe', count: submissions.value.filter((item) => item.tone === 'draft').length },
  { key: 'review' as const, label: 'Eingesendet', count: submissions.value.filter((item) => item.tone === 'review').length },
  { key: 'published' as const, label: 'Veröffentlicht', count: submissions.value.filter((item) => item.tone === 'published').length },
  { key: 'rejected' as const, label: 'Archiv', count: submissions.value.filter((item) => item.tone === 'rejected').length }
]);

function selectFilter(filter: Filter) {
  activeFilter.value = filter;
  const first = filteredSubmissions.value[0];
  if (first) selectedId.value = first.id;
}

function addDraft() {
  const id = `draft-${Date.now()}`;
  submissions.value.unshift({
    id,
    title: 'Ohne Titel',
    excerpt: 'Noch ganz frisch – hier kannst du in Ruhe anfangen.',
    status: 'Entwurf',
    tone: 'draft',
    updated: 'Gerade eben',
    reference: 'M-2026-NEU',
    attachmentCount: 0
  });
  activeFilter.value = 'draft';
  selectedId.value = id;
  title.value = '';
  body.value = '';
  selectedFiles.value = [];
}

function pickFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  selectedFiles.value = Array.from(input.files ?? []);
}

function formatFileCount(count: number) {
  return count === 1 ? '1 Anhang' : `${count} Anhänge`;
}
</script>

<template>
  <div class="portal-shell">
    <aside class="sidebar" aria-label="Hauptnavigation">
      <div class="sidebar__winter-glow" aria-hidden="true"></div>
      <a class="brand" href="#" aria-label="Marmeladenoma Märchenland – Startseite">
        <LogoMark />
        <span class="brand__copy">
          <span class="brand__name">Marmeladenoma</span>
          <span class="brand__season">Advents-Märchenland</span>
        </span>
      </a>

      <div class="sidebar__label">Dein Märchenland</div>
      <nav class="side-nav">
        <button
          v-for="item in navItems"
          :key="item.key"
          class="side-nav__item"
          :class="{ 'side-nav__item--active': activeFilter === item.key }"
          type="button"
          :aria-current="activeFilter === item.key ? 'page' : undefined"
          @click="selectFilter(item.key)"
        >
          <span>{{ item.label }}</span>
          <span class="side-nav__count">{{ item.count }}</span>
        </button>
      </nav>

      <div class="sidebar__footer">
        <div class="season-seal" aria-hidden="true">✦</div>
        <p>Deine Ideen bleiben bei dir, bis du sie bewusst an das Team schickst.</p>
        <span>Adventszeit 2026</span>
      </div>
    </aside>

    <main class="main-content">
      <header class="topbar">
        <div class="crumbs"><span>Mein Bereich</span><i aria-hidden="true">/</i><strong>Übersicht</strong></div>
        <div class="account">
          <button class="notification-button" type="button" aria-label="Benachrichtigungen">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>
            <span class="notification-button__dot"></span>
          </button>
          <button class="profile" type="button" aria-label="Profil von Ella M.">
            <span class="profile__avatar">E</span>
            <span class="profile__name">Ella M.</span>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
          </button>
        </div>
      </header>

      <div class="content-wrap">
        <section class="welcome page-enter page-enter--one" aria-labelledby="welcome-title">
          <div>
            <p class="eyebrow">Freitag, 28. November</p>
            <h1 id="welcome-title">Guten Morgen, Ella.</h1>
            <p class="welcome__copy">Hier wohnen deine kleinen und großen Ideen – vom ersten Entwurf bis zur Veröffentlichung.</p>
          </div>
          <button class="button button--primary" type="button" @click="addDraft">
            <span aria-hidden="true">+</span> Neue Einsendung
          </button>
        </section>

        <section class="workbench page-enter page-enter--two" aria-label="Einsendungen und Entwurf">
          <div class="submission-list">
            <div class="section-heading">
              <div>
                <p class="eyebrow">Deine Sammlung</p>
                <h2>{{ activeFilter === 'all' ? 'Alle Einsendungen' : navItems.find((item) => item.key === activeFilter)?.label }}</h2>
              </div>
              <span class="section-heading__count">{{ filteredSubmissions.length }} Beiträge</span>
            </div>

            <div class="list-header" aria-hidden="true">
              <span>Beitrag</span><span>Status</span><span>Zuletzt geändert</span>
            </div>

            <div class="submission-rows" role="list">
              <button
                v-for="submission in filteredSubmissions"
                :key="submission.id"
                class="submission-row"
                :class="{ 'submission-row--selected': selectedId === submission.id }"
                type="button"
                role="listitem"
                @click="selectedId = submission.id"
              >
                <span class="submission-row__main">
                  <span class="submission-row__title">{{ submission.title }}</span>
                  <span class="submission-row__excerpt">{{ submission.excerpt }}</span>
                </span>
                <StatusBadge :tone="submission.tone" :label="submission.status" />
                <span class="submission-row__date">{{ submission.updated }}</span>
                <svg class="submission-row__arrow" viewBox="0 0 20 20" aria-hidden="true"><path d="m7 4 6 6-6 6"/></svg>
              </button>
            </div>

            <div class="flow-note">
              <span class="flow-note__star" aria-hidden="true">✦</span>
              <p><strong>So bleibt alles persönlich:</strong> Erst „An das Team senden“ legt deine Einsendung im Discord-Moderationschannel vor.</p>
            </div>
          </div>

          <section v-if="selectedSubmission" class="editor" aria-labelledby="editor-title">
            <div class="editor__header">
              <div>
                <p class="eyebrow">{{ selectedSubmission.reference }}</p>
                <h2 id="editor-title">{{ selectedSubmission.status === 'Entwurf' ? 'Dein Entwurf' : 'Deine Einsendung' }}</h2>
              </div>
              <StatusBadge :tone="selectedSubmission.tone" :label="selectedSubmission.status" />
            </div>

            <template v-if="selectedSubmission.tone === 'draft'">
              <label class="field-label" for="title">Titel</label>
              <input id="title" v-model="title" class="text-input" maxlength="180" placeholder="Gib deinem Beitrag einen Titel" />

              <label class="field-label" for="body">Dein Text</label>
              <textarea id="body" v-model="body" class="text-area" rows="5" placeholder="Schreib einfach los – du kannst jederzeit weitermachen."></textarea>

              <label class="upload-zone" for="files">
                <span class="upload-zone__icon" aria-hidden="true">↟</span>
                <span><strong>Bilder oder PDF hinzufügen</strong><small>JPEG, PNG, WebP, GIF oder PDF · bis 10 MB</small></span>
                <input id="files" type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" multiple @change="pickFiles" />
              </label>

              <div v-if="selectedFiles.length || selectedSubmission.attachmentCount" class="attachment-line">
                <span aria-hidden="true">⌁</span>
                <span>{{ selectedFiles.length ? formatFileCount(selectedFiles.length) : formatFileCount(selectedSubmission.attachmentCount) }}</span>
                <span class="attachment-line__name">{{ selectedFiles[0]?.name ?? 'winterlicher-himmel.jpg' }}</span>
              </div>

              <div class="editor__actions">
                <button class="button button--quiet" type="button" @click="previewOpen = !previewOpen">
                  {{ previewOpen ? 'Vorschau schließen' : 'Vorschau öffnen' }}
                </button>
                <button class="button button--primary" type="button">An das Team senden <span aria-hidden="true">→</span></button>
              </div>
            </template>

            <template v-else>
              <div class="read-only-summary">
                <span class="read-only-summary__symbol" aria-hidden="true">✦</span>
                <p>{{ selectedSubmission.excerpt }}</p>
                <span>Der Inhalt ist nach dem Einsenden geschützt. Den aktuellen Stand findest du hier und zusätzlich per Discord-DM.</span>
              </div>
              <dl class="submission-meta">
                <div><dt>Referenz</dt><dd>{{ selectedSubmission.reference }}</dd></div>
                <div><dt>Anhänge</dt><dd>{{ formatFileCount(selectedSubmission.attachmentCount) }}</dd></div>
                <div><dt>Aktualisiert</dt><dd>{{ selectedSubmission.updated }}</dd></div>
              </dl>
            </template>
          </section>
        </section>

        <section v-if="previewOpen && selectedSubmission?.tone === 'draft'" class="preview-section page-enter page-enter--three" aria-labelledby="preview-title">
          <div class="preview-section__intro">
            <p class="eyebrow">Ein Blick voraus</p>
            <h2 id="preview-title">So wird dein Beitrag für das Team vorbereitet.</h2>
            <p>Die endgültige Moderation und Veröffentlichung passieren weiterhin sicher in Discord.</p>
          </div>
          <div class="discord-preview" aria-label="Vorschau einer Discord-Nachricht">
            <div class="discord-preview__avatar">M</div>
            <div class="discord-preview__body">
              <div class="discord-preview__identity"><strong>Marmeladenoma</strong><span class="bot-label">BOT</span><time>heute um 10:42</time></div>
              <div class="discord-embed">
                <div class="discord-embed__accent"></div>
                <div>
                  <p class="discord-embed__title">🎁 Neue Einsendung · {{ title || 'Ohne Titel' }}</p>
                  <p class="discord-embed__copy">Nimm dir einen ruhigen Moment für diesen Beitrag und entscheide danach mit einem Klick. ✨</p>
                  <div class="discord-embed__fields">
                    <span><b>🔖 Referenz</b>{{ selectedSubmission.reference }}</span>
                    <span><b>📎 Anhänge</b>{{ selectedFiles.length || selectedSubmission.attachmentCount }} Datei{{ (selectedFiles.length || selectedSubmission.attachmentCount) === 1 ? '' : 'en' }}</span>
                  </div>
                  <p v-if="body" class="discord-embed__excerpt">📖 {{ body }}</p>
                </div>
              </div>
              <div class="discord-preview__buttons"><span>✓ Annehmen</span><span>× Ablehnen</span></div>
            </div>
          </div>
        </section>
      </div>
    </main>
  </div>
</template>
