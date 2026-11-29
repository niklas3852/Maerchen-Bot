import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = existsSync(resolve(process.cwd(), 'src/App.vue')) ? 'src' : 'web/src';
const appSource = readFileSync(resolve(process.cwd(), sourceRoot, 'App.vue'), 'utf8');
const styleSource = readFileSync(resolve(process.cwd(), sourceRoot, 'styles.css'), 'utf8');

describe('Postkarten-Bildupload', () => {
  it('ersetzt die Dateiliste durch verschiebbare Bildpostkarten', () => {
    expect(appSource).toContain('class="attachment-postcards"');
    expect(appSource).toContain('@dragstart="startAttachmentDrag($event, attachment.id)"');
    expect(appSource).toContain('@drop="dropAttachment($event, attachment.id)"');
    expect(appSource).not.toContain('class="attachment-list"');
    expect(styleSource).toContain('grid-template-columns: repeat(5, minmax(0, 1fr))');
    expect(styleSource).toContain('--postcard-tilt');
  });

  it('bestätigt das Löschen nativ und passt das Raster auf kleinen Bildschirmen an', () => {
    expect(appSource).toContain('window.confirm(`„${attachment.originalName}“ wirklich löschen?`)');
    expect(appSource).toContain('class="attachment-postcard__remove"');
    expect(styleSource).toContain('@media (max-width: 720px) { .attachment-postcards { grid-template-columns: repeat(3, minmax(0, 1fr)); } }');
    expect(styleSource).toContain('@media (max-width: 460px) { .attachment-postcards { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; } }');
  });
});
