import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { entryRows } from './collect.ts';

describe('election-specific 2026 editions', () => {
  it.each([
    ['AK', 10, 16, 'ak-apoc-municipal-candidate-registration'],
    ['CT', 5, 50, 'ct-party-designation'],
    ['NM', 7, 8, null],
    ['PA', 1, 10, 'pa-candidates-affidavit-nomination-paper'],
    ['UT', 11, 20, 'ut-unaffiliated-candidate-packet'],
    ['VT', 5, 27, 'vt-local-candidate-petition'],
  ] as const)(
    'holds exact expired blanks in %s and leaves unrelated originals alone',
    async (state, count, rows, other) => {
      const { entries, maps } = await loadFormsLibrary(state);
      const held = entries.filter((e) => e.past_sha256);
      expect(held).toHaveLength(count);
      expect(held.flatMap((e) => entryRows(state, e))).toHaveLength(rows);
      expect(new Set(held.map((e) => e.past_sha256)).size).toBe(count);
      for (const e of held) {
        expect(e.distribution).toBeUndefined();
        expect(e.field_map).toBeNull();
        expect(maps.has(e.id)).toBe(false);
        const mapped =
          state === 'VT' ||
          (state === 'NM' && ['nm-petition-independent', 'nm-petition-minor-party'].includes(e.id));
        if (mapped) {
          // Keep the reviewed map available for comparison, detached until the new edition is reviewed.
          const file = join(
            import.meta.dirname,
            '../../data/forms',
            state.toLowerCase(),
            e.id + '.fieldmap.yaml',
          );
          expect(readFileSync(file, 'utf8')).toContain('sha256: ' + String(e.past_sha256));
        }
      }
      if (other)
        expect(entries.some((e) => e.id === other && !e.past_sha256 && !e.distribution)).toBe(true);
      if (state === 'VT')
        expect([...maps.keys()].sort()).toEqual([
          'vt-local-candidate-consent',
          'vt-local-candidate-petition',
          'vt-write-in-registration',
        ]);
      if (state === 'PA') {
        expect(held[0]).toMatchObject({
          id: 'pa-nomination-paper',
          kind: 'petition',
          ballot_line: 'independent',
          source_url: expect.stringContaining('nomination-papers-2026/'),
        });
        expect(
          entries.some(
            (e) =>
              e.id === 'pa-candidates-declaration-nomination-paper' &&
              !e.past_sha256 &&
              !e.distribution,
          ),
        ).toBe(true);
      }
      if (state === 'CT') expect([...maps.keys()].sort()).toEqual(['ct-seec-1', 'ct-seec-4']);
      if (state === 'NM') expect(held.length).toBe(entries.length);
    },
  );
});
