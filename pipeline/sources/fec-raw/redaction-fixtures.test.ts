// TEST-pipeline-parsers rule 3: every committed record that could name an individual contributor
// is a redacted copy.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isEarmarkText } from '@citizenrun/shared/funding';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { OTH_FIELDS } from '../fec/oth.ts';
import { PAS2_FIELDS } from '../fec/pas2.ts';
import { recordTypeOf, splitFields, splitLines } from './lines.ts';
import { fieldsFor, loadFecMapping } from './mapping.ts';
import { EARMARK_FORM, FIXTURE_ID, fieldClass } from './redact.ts';

const RAW_DIR = join(import.meta.dirname, '__fixtures__');
const BULK_DIR = join(import.meta.dirname, '..', 'fec', '__fixtures__');
const mapping = loadFecMapping(repoRoot());

const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  last: ['Fixture'],
  first: ['Person'],
  otherName: [],
  street: ['123 Fixture St'],
  city: ['Testville'],
  state: ['ZZ'],
  zip: ['00000'],
  work: ['Fixture'],
  contact: [],
};

const EARMARK_WITH_NAME = new RegExp(`^${EARMARK_FORM} FOR \\S`);

describe('the redacted raw filings', () => {
  it('every .fec file has a sidecar with originalSha256 and transformations', async () => {
    const names = (await readdir(RAW_DIR)).filter((name) => name.endsWith('.fec'));
    expect(names.length).toBeGreaterThanOrEqual(8);
    for (const name of names) {
      expect(name.endsWith('.redacted.fec'), name).toBe(true);
      const { meta } = await readSavedSample(join(RAW_DIR, name));
      expect(meta.originalSha256, name).toMatch(/^[0-9a-f]{64}$/);
      expect(meta.transformations?.length ?? 0, name).toBeGreaterThan(0);
      expect(meta.url).toMatch(/^https:\/\/docquery\.fec\.gov\/dcdev\/posted\/\d+\.fec$/);
    }
  });

  it('every personal field holds a fixture value or nothing, and every text is empty or the earmark form', async () => {
    for (const name of (await readdir(RAW_DIR)).filter((entry) => entry.endsWith('.fec'))) {
      const bytes = await readFile(join(RAW_DIR, name));
      const lines = splitLines(bytes);
      const version = splitFields(lines[0]?.text ?? '')[2] ?? '';
      for (const line of lines.slice(1)) {
        const fields = splitFields(line.text);
        const names = fieldsFor(mapping, fields[0] ?? '', version);
        expect(names, `${name} line ${String(line.n)}`).not.toBeNull();
        const isSa11ai = recordTypeOf(fields) === 'SA11AI';
        fields.forEach((value, at) => {
          const field = names?.[at];
          if (field === undefined || value === '') return;
          const cls = fieldClass(field);
          const where = `${name} line ${String(line.n)} ${field}`;
          if (cls in ALLOWED) {
            expect(ALLOWED[cls], where).toContain(value);
          } else if (cls === 'memo' || cls === 'purpose') {
            const ok =
              value === EARMARK_FORM ||
              (isSa11ai && cls === 'memo' && EARMARK_WITH_NAME.test(value));
            expect(ok, where).toBe(true);
          } else if (cls === 'id') {
            expect(value, where).toMatch(FIXTURE_ID);
          }
        });
      }
    }
  });
});

describe('the redacted bulk excerpts', () => {
  for (const [file, columns] of [
    ['oth26.excerpt.txt', OTH_FIELDS],
    ['pas226.excerpt.txt', PAS2_FIELDS],
  ] as const) {
    it(`${file}: every excerpt row's MEMO_TEXT is empty, a committee's own non-earmark text or EARMARK OF FIXTURE PERSON, and no earmark row keeps its original SUB_ID, IMAGE_NUM or TRAN_ID`, async () => {
      const { bytes, meta } = await readSavedSample(join(BULK_DIR, file));
      expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(meta.transformations?.join('\n')).toMatch(/EARMARK OF FIXTURE PERSON/);
      const at = (name: string) => (columns as readonly string[]).indexOf(name);
      let earmarks = 0;
      for (const line of Buffer.from(bytes).toString('utf8').split('\n')) {
        if (line === '') continue;
        const fields = line.split('|');
        expect(fields).toHaveLength(columns.length);
        expect(['COM', 'PAC', 'PTY', 'CCM', 'ORG']).toContain(fields[at('ENTITY_TP')]);
        const memo = fields[at('MEMO_TEXT')] ?? '';
        if (memo === EARMARK_FORM) {
          earmarks += 1;
          for (const id of ['SUB_ID', 'IMAGE_NUM', 'TRAN_ID']) {
            expect(fields[at(id)], id).toMatch(FIXTURE_ID);
          }
        } else {
          // A committee's own note, never an earmark naming a donor.
          expect(isEarmarkText(memo, null), memo).toBe(false);
        }
      }
      expect(earmarks).toBeGreaterThan(0);
    });
  }
});
