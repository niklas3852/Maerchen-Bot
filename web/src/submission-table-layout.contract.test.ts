import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = existsSync(resolve(process.cwd(), 'src/styles.css')) ? 'src' : 'web/src';
const styleSource = readFileSync(resolve(process.cwd(), sourceRoot, 'styles.css'), 'utf8');

describe('Einsendungsübersicht', () => {
  it('verwendet für Kopf und Datenzeilen dieselben Spalten', () => {
    expect(styleSource).toContain('--submission-table-columns: minmax(0,1fr) 160px 160px 20px');
    expect(styleSource).toContain('.list-header, .submission-row { grid-template-columns: var(--submission-table-columns); }');
    expect(styleSource).not.toContain('.list-header > span:nth-child(2), .list-header > span:nth-child(3) { padding-left: 14px;');
  });

  it('zeichnet den Kopfabschluss nur einmal und mit derselben Regel wie den Tabellenabschluss', () => {
    expect(styleSource).toContain('.hub-list:not(.hub-list--empty), .hub-list:not(.hub-list--empty) .list-header { border-bottom: var(--submission-table-rule); }');
    expect(styleSource).toContain('.list-header + .submission-row { border-top: 0; }');
  });
});
