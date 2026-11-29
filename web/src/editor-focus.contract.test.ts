import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = existsSync(resolve(process.cwd(), 'src/styles.css')) ? 'src' : 'web/src';
const styleSource = readFileSync(resolve(process.cwd(), sourceRoot, 'styles.css'), 'utf8');

describe('Entwurfsfelder', () => {
  it('verwenden beim Fokus dieselbe grüne Markenfarbe wie der gespeicherte Status – ohne Glow', () => {
    expect(styleSource).toContain('.save-state--saved { color: var(--pine-700); }');
    expect(styleSource).toContain('.text-input:focus, .text-area:focus { border-color: var(--pine-700); outline: 0; box-shadow: none; }');
    expect(styleSource).not.toContain('border-color: var(--berry-500); outline: 0; box-shadow: 0 0 0 3px rgba(196,59,91,.12);');
  });
});
