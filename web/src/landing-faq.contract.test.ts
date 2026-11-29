import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = existsSync(resolve(process.cwd(), 'src/App.vue')) ? 'src' : 'web/src';
const faqSource = readFileSync(resolve(process.cwd(), sourceRoot, 'components/LandingFaq.vue'), 'utf8');
const styleSource = readFileSync(resolve(process.cwd(), sourceRoot, 'styles.css'), 'utf8');

describe('Landing-FAQ', () => {
  it('bindet den konfigurierten öffentlichen Discord-Channel als sicheren Link ein', () => {
    expect(faqSource).toContain('v-if="publicChannelUrl"');
    expect(faqSource).toContain(':href="publicChannelUrl"');
    expect(faqSource).toContain('target="_blank" rel="noreferrer"');
    expect(faqSource).toContain('>🎄 Adventsspecial</a>');
    expect(faqSource).toContain('<strong v-else>🎄 Adventsspecial</strong>');
    expect(faqSource).not.toContain('Announcements⁠🎄adventsspecial');
  });

  it('zeigt den aktualisierten Text zum Advents-Special, Einreichen und Datenschutz', () => {
    expect(faqSource).toContain('alle Einsendungen unserer Samstagsenkel der gesamten Märcheninsel');
    expect(faqSource).toContain('Klicke unten rechts auf');
    expect(faqSource).toContain('Advents-Special 2026 der Marmeladenoma');
    expect(faqSource).toContain('erst nach deinem bewussten Einsenden erhalten die Moderatoren eine Nachricht.');
  });

  it('bleibt zugänglich und verwendet die vollständige Breite für weich animierte Antworten', () => {
    expect(faqSource).toContain(':aria-expanded="openIndex === 0"');
    expect(faqSource).toContain('aria-controls="faq-answer-special"');
    expect(styleSource).toContain('grid-template-rows: 0fr');
    expect(styleSource).toContain('grid-template-rows: 1fr');
    expect(styleSource).toContain('width: min(100%, 860px)');
    expect(styleSource).toContain('max-width: none');
    expect(styleSource).toContain('prefers-reduced-motion: reduce');
  });
});
