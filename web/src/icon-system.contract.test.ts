import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = 'src';
const appSource = readFileSync(resolve(process.cwd(), sourceRoot, 'App.vue'), 'utf8');
const iconSource = readFileSync(resolve(process.cwd(), sourceRoot, 'components/AppIcon.vue'), 'utf8');
const statusSource = readFileSync(resolve(process.cwd(), sourceRoot, 'components/StatusBadge.vue'), 'utf8');

describe('Portal-Icons', () => {
  it('bündelt die vorgegebenen SVG-Formen in einer zugänglichen Komponente', () => {
    expect(iconSource).toContain("'upload' | 'arrow-right' | 'arrow-left' | 'plus' | 'draft'");
    expect(iconSource).toContain('aria-hidden="true"');
    expect(iconSource).toContain('focusable="false"');
  });

  it('verwendet die SVGs für Upload, Navigation und Aktionsbuttons', () => {
    expect(appSource).toContain('<AppIcon name="upload" />');
    expect(appSource).toContain('<AppIcon name="arrow-left" />');
    expect(appSource).toContain('<AppIcon name="arrow-right" />');
    expect(appSource).toContain('<AppIcon name="plus" />');
  });

  it('entfernt Tabellenpunkte und zeigt das Entwurfszeichen nur bei Entwürfen', () => {
    expect(appSource).toContain('StatusBadge :tone="presentationFor(submission).tone" :label="presentationFor(submission).label" table');
    expect(statusSource).toContain('v-if="table && tone === \'draft\'"');
    expect(statusSource).toContain('v-else-if="!table" class="status-badge__dot"');
  });
});
