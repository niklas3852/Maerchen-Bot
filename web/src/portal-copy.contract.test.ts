import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = existsSync(resolve(process.cwd(), 'src/App.vue')) ? 'src' : 'web/src';
const appSource = readFileSync(resolve(process.cwd(), sourceRoot, 'App.vue'), 'utf8');

describe('Portal-Übersichtstexte', () => {
  it('erklärt die Bereiche mit den aktuellen Texten', () => {
    expect(appSource).toContain('Hier hast du eine Übersicht über alle deine Entwürfe, Einreichungen und Veröffentlichungen.');
    expect(appSource).toContain('Diese Einsendungen hast du bereits eingereicht – sie werden aktuell von den Moderatoren der Marmeladenoma auf unsere Richtlinien geprüft und dann automatisiert veröffentlicht.');
    expect(appSource).toContain('Diese Einsendungen wurden diesmal leider nicht veröffentlicht. Mach dir aber keine Sorgen – vielleicht passt deine nächste Idee besser, wir würden uns freuen, wenn du es nochmal versuchst.');
    expect(appSource).toContain('Hier liegen deine archivierten Entwürfe und vergangenen Einsendungen – du kannst sie nicht mehr bearbeiten, aber noch ansehen.');
  });

  it('verlinkt veröffentlichte Einsendungen sicher mit dem Adventsspecial-Kanal', () => {
    expect(appSource).toContain('Herzlichen Glückwunsch, diese Einsendungen von dir wurden in unserem Kanal');
    expect(appSource).toContain('<a v-if="publicChannelUrl" class="welcome__channel-link" :href="publicChannelUrl" target="_blank" rel="noreferrer">Adventsspecial');
    expect(appSource).toContain('<strong v-else>Adventsspecial</strong>');
  });

  it('begrüßt in der Übersicht mit der neuen Einführung', () => {
    expect(appSource).toContain('Herzlich Willkommen beim Adventsspecial der Märcheninsel');
    expect(appSource).toContain('Deine Einsendung kann dabei genauso individuell wie du selbst sein');
    expect(appSource).toContain('Viel Spaß beim Einsenden! 🎄');
  });

  it('verweist im Footer sicher auf das vollständige Repository', () => {
    expect(appSource).toContain('Solltest du technisches Interesse haben oder ein eigenes Advents-Special für deinen Server planen, findest du das vollständige Repository');
    expect(appSource).toContain('<a href="https://github.com/niklas3852/Maerchen-Bot" target="_blank" rel="noreferrer">hier</a>.');
  });
});
