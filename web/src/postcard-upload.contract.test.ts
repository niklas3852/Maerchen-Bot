import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = existsSync(resolve(process.cwd(), 'src/App.vue')) ? 'src' : 'web/src';
const appSource = readFileSync(resolve(process.cwd(), sourceRoot, 'App.vue'), 'utf8');
const styleSource = readFileSync(resolve(process.cwd(), sourceRoot, 'styles.css'), 'utf8');

describe('Postkarten-Bildupload', () => {
  it('ersetzt die Dateiliste durch verschiebbare Bildpostkarten', () => {
    expect(appSource).toContain('class="attachment-postcards"');
    expect(appSource).toContain('name="attachment-postcard"');
    expect(appSource).toContain('@dragstart="startAttachmentDrag($event, attachment.id)"');
    expect(appSource).toContain('@drop="dropAttachment($event, attachment.id)"');
    expect(appSource).not.toContain('class="attachment-list"');
    expect(styleSource).toContain('grid-template-columns: repeat(5, minmax(0, 1fr))');
    expect(styleSource).toContain('--postcard-tilt');
    expect(styleSource).toContain('.attachment-postcard-move { transition: transform 340ms cubic-bezier(.22,.8,.3,1); }');
  });

  it('bestätigt das Löschen nativ und passt das Raster auf kleinen Bildschirmen an', () => {
    expect(appSource).toContain('window.confirm(`„${attachment.originalName}“ wirklich löschen?`)');
    expect(appSource).toContain('class="attachment-postcard__remove"');
    expect(styleSource).toContain('@media (max-width: 720px) { .attachment-postcards { grid-template-columns: repeat(3, minmax(0, 1fr)); } }');
    expect(styleSource).toContain('@media (max-width: 460px) { .attachment-postcards { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; } }');
  });

  it('ersetzt erfolgreiche Upload-Karten per stabiler ID und hält Interaktionen ruhig', () => {
    expect(appSource).toContain('uploads.value = uploads.value.filter((candidate) => candidate.id !== upload.id);');
    expect(appSource).toContain("'attachment-postcard--drop-target': attachmentDropTargetID === attachment.id");
    expect(appSource).toContain('@dragover.prevent="noteAttachmentDragOver(attachment.id)"');
    expect(styleSource).toContain('.attachment-postcard__surface');
    expect(styleSource).toContain('border-radius: 13px');
    expect(styleSource).toContain('@media (hover: hover) and (pointer: fine)');
  });

  it('zentriert das Löschkreuz optisch innerhalb der runden Schaltfläche', () => {
    expect(appSource).toContain('<span aria-hidden="true">×</span>');
    expect(styleSource).toContain('display: inline-flex; align-items: center; justify-content: center;');
    expect(styleSource).toContain('.attachment-postcard__remove > span');
  });
});
