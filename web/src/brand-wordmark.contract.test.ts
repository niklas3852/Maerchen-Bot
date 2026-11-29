import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = existsSync(resolve(process.cwd(), 'src/App.vue')) ? 'src' : 'web/src';
const appSource = readFileSync(resolve(process.cwd(), sourceRoot, 'App.vue'), 'utf8');
const styleSource = readFileSync(resolve(process.cwd(), sourceRoot, 'styles.css'), 'utf8');

describe('Profil-Wortmarke', () => {
  it('setzt nur Marmeladenoma in WindSong', () => {
    expect(appSource).toContain('<span class="brand__name">Marmeladenoma</span><span class="brand__season">Advents Märchenland</span>');
    expect(styleSource).toContain("family=WindSong:wght@400;500");
    expect(styleSource).toContain(".brand__name { font-family: 'WindSong', cursive; font-weight: 500; letter-spacing: 0; }");
  });
});
