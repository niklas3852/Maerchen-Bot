<script setup lang="ts">
import { ref } from 'vue';

defineProps<{
  publicChannelUrl?: string;
}>();

const openIndex = ref<number | null>(null);

function toggle(index: number): void {
  openIndex.value = openIndex.value === index ? null : index;
}
</script>

<template>
  <section class="landing-faq" aria-label="Häufige Fragen">
    <article class="landing-faq__item" :class="{ 'landing-faq__item--open': openIndex === 0 }">
      <h2><button id="faq-question-special" class="landing-faq__question" type="button" :aria-expanded="openIndex === 0" aria-controls="faq-answer-special" @click="toggle(0)"><span>Was ist das Advents-Special der Marmeladenoma?</span><span class="landing-faq__indicator" aria-hidden="true">+</span></button></h2>
      <div id="faq-answer-special" class="landing-faq__answer" role="region" aria-labelledby="faq-question-special"><div class="landing-faq__answer-inner"><p>Seit 2020 sammeln wir im Advent die lieben Einsendungen unserer Samstagsenkel und halten sie im <a v-if="publicChannelUrl" class="landing-faq__channel-link" :href="publicChannelUrl" target="_blank" rel="noreferrer">Announcements⁠🎄adventsspecial <span aria-hidden="true">↗</span><span class="sr-only"> in Discord öffnen</span></a><strong v-else>Announcements⁠🎄adventsspecial</strong> für alle fest. Deine Idee darf dabei genauso individuell sein wie du: ein Märchen, eine Kurzgeschichte, eine persönliche Erinnerung oder etwas ganz anderes, das du gern teilen möchtest. Hauptsache, es bringt ein bisschen Freude in die Adventszeit. ✨</p></div></div>
    </article>

    <article class="landing-faq__item" :class="{ 'landing-faq__item--open': openIndex === 1 }">
      <h2><button id="faq-question-submit" class="landing-faq__question" type="button" :aria-expanded="openIndex === 1" aria-controls="faq-answer-submit" @click="toggle(1)"><span>Wie kann ich selbst einen Beitrag veröffentlichen?</span><span class="landing-faq__indicator" aria-hidden="true">+</span></button></h2>
      <div id="faq-answer-submit" class="landing-faq__answer" role="region" aria-labelledby="faq-question-submit"><div class="landing-faq__answer-inner"><p>Ganz einfach: Klicke auf <strong>„Einsendung einreichen“</strong>, melde dich mit deinem Discord-Konto an und erstelle einen neuen Entwurf. Dort kannst du deiner Idee einen Titel geben, deinen Text schreiben und bei Bedarf Bilder hinzufügen. Wenn alles passt, prüfst du deine Einsendung noch einmal und sendest sie anschließend an das Team. Wir schauen liebevoll darüber – und nach der Freigabe findet dein Beitrag seinen Platz im Advents-Special. 🎄</p></div></div>
    </article>

    <article class="landing-faq__item" :class="{ 'landing-faq__item--open': openIndex === 2 }">
      <h2><button id="faq-question-privacy" class="landing-faq__question" type="button" :aria-expanded="openIndex === 2" aria-controls="faq-answer-privacy" @click="toggle(2)"><span>Wie speichert ihr meine Daten?</span><span class="landing-faq__indicator" aria-hidden="true">+</span></button></h2>
      <div id="faq-answer-privacy" class="landing-faq__answer" role="region" aria-labelledby="faq-question-privacy"><div class="landing-faq__answer-inner"><p>Damit dein Entwurf auch morgen noch auf dich wartet, speichern wir nur das Nötigste: deine Discord-ID und deinen angezeigten Namen zur Zuordnung sowie deine Einsendung mit Titel, Text, Bildern und Bearbeitungsstand. Stell es dir wie zwei verschlossene Schränke vor: Die Angaben zu deiner Einsendung liegen in einer geschützten Datenbank; Bilder liegen getrennt davon in einem privaten Dateispeicher. Andere Community-Mitglieder können deine Entwürfe nicht sehen – erst nach deinem bewussten Einsenden erhält das Team sie zur Prüfung. Ein Bild wird nur veröffentlicht, wenn dein Beitrag freigegeben wurde. 🗝️</p><p>Für die Anmeldung bekommen dein Browser und der Server einen kurzen, signierten Zugangsausweis (ein Cookie). Er ist nicht über JavaScript auslesbar und wird beim Abmelden gelöscht. Dein Discord-Passwort und dein Discord-Zugriffstoken speichern wir nicht. Hochgeladene Bilder werden vor der Moderation geprüft. Kurz gesagt: so wenig Daten wie möglich, getrennt aufbewahrt und nur dort zugänglich, wo sie für dein Adventsabenteuer gebraucht werden. ✨</p></div></div>
    </article>
  </section>
</template>
