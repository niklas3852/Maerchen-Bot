import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = existsSync(resolve(process.cwd(), 'src/App.vue')) ? 'src' : 'web/src';
const appSource = readFileSync(resolve(process.cwd(), sourceRoot, 'App.vue'), 'utf8');
const previewSource = readFileSync(resolve(process.cwd(), sourceRoot, 'components/DiscordPreview.vue'), 'utf8');

describe('eingereichte Discord-Vorschau', () => {
  it('verwendet im Entwurf und auf der Profilseite dieselbe Discord-Komponente', () => {
    expect(appSource).toContain("import DiscordPreview from './components/DiscordPreview.vue';");
    expect(appSource.match(/<DiscordPreview v-if=\"serverPreview\"/g)).toHaveLength(2);
    expect(previewSource).toContain('{{ discordBot.name }}');
    expect(appSource).toMatch(
      /<section class=\"read-only-content submitted-preview\"[\s\S]*?<h2 id=\"submitted-preview-title\">Eingereichte Version<\/h2><DiscordPreview v-if=\"serverPreview\" :preview=\"serverPreview\" :avatar-url=\"discordBotAvatarUrl\" \/>/
    );
  });

  it('zeigt Anhänge und Embed-Details innerhalb der gemeinsamen Discord-Darstellung', () => {
    expect(previewSource).toContain('preview.attachments.filter');
    expect(previewSource).toContain('class="discord-preview__image"');
    expect(previewSource).toContain('class="discord-preview__file"');
    expect(previewSource).toContain('class="discord-embed"');
  });
});
