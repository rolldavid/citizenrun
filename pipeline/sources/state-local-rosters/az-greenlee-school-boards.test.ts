import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  AZ_GREENLEE_SCHOOL_BOARDS,
  AZ_GREENLEE_SCHOOL_BOARDS_URL,
  SOURCE_IDS,
  parseAzGreenleeSchoolBoardsText,
  readAzGreenleeSchoolBoards,
} from './az-greenlee-school-boards.ts';

function mockCtx(body: Uint8Array, contentType = 'application/pdf'): RunContext {
  return {
    now: new Date('2026-12-29T08:00:00Z'),
    today: '2026-12-29',
    bucket: {
      getJson: () => Promise.resolve(null),
      putJson: () => Promise.resolve(),
      getBytes: () => Promise.resolve(body),
    },
    log: { info: () => {}, warn: () => {}, error: () => {} },
    fetcher: {
      fetch: () =>
        Promise.resolve({
          kind: 'ok',
          status: 200,
          cacheKey: 'greenlee-fixture',
          finalUrl: AZ_GREENLEE_SCHOOL_BOARDS_URL,
          contentType,
        }),
    },
  } as unknown as RunContext;
}

describe('az-greenlee-school-boards', () => {
  it('parses bulleted Greenlee members with Must run in 2028+, drops expired 2026 rows, and skips Eagle None', () => {
    const pdfText = [
      'SCHOOL BOARDS',
      'Morenci Unified School District',
      '• Clara Ellis',
      'Must run in 2028',
      '• Owen Mercer',
      'Must run in 2026',
      'Duncan Unified School District',
      '• Jonah Halstead',
      'Must run in 2028',
      'Blue Elementary School District',
      '• Paige Sutton',
      'Must run in 2028',
      'Eagle School Board: None',
    ].join('\n');

    const parsed = parseAzGreenleeSchoolBoardsText(pdfText, {
      sourceUrl: AZ_GREENLEE_SCHOOL_BOARDS_URL,
      readOn: '2026-12-29',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.skippedExpired).toBe(1);
    expect(parsed.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['Blue Elementary School District', 'Paige Sutton', '2028-12-31'],
      ['Duncan Unified School District', 'Jonah Halstead', '2028-12-31'],
      ['Morenci Unified School District', 'Clara Ellis', '2028-12-31'],
    ]);
  });

  it('registers SOURCE_IDS and reads PDF via readAzGreenleeSchoolBoards', async () => {
    expect(SOURCE_IDS).toEqual(['az-greenlee-school-boards']);
    expect(AZ_GREENLEE_SCHOOL_BOARDS.key).toBe('az-greenlee-school-boards');

    const res = await readAzGreenleeSchoolBoards(
      mockCtx(new TextEncoder().encode('%PDF-1.4 fixture')),
      {
        extractPdf: () =>
          Promise.resolve(
            ['Clifton Unified School District', '• Quinn Dawson', 'Must run in 2028'].join('\n'),
          ),
      },
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({
      unit: { state: 'AZ', county: 'Greenlee', name: 'Clifton Unified School District' },
      termEnd: '2028-12-31',
    });
    expect(res.rows[0]?.holder?.full).toBe('Quinn Dawson');
  });
});
