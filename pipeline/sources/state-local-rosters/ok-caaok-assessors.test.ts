import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OK_CAAOK_ASSESSORS,
  OK_CAAOK_ASSESSORS_URL,
  okCaaokAssessorTitle,
  parseOkCaaokAssessorsHtml,
  readOkCaaokAssessors,
} from './ok-caaok-assessors.ts';

function mockContext(body: string): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: (req: { url: string }) =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: 'mock:ok-caaok',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Oklahoma CAAOK county assessors adapter', () => {
  it('maps county assessor rows to canonical Oklahoma template titles', () => {
    expect(okCaaokAssessorTitle('Adair County', 'Assessor')).toBe('Adair County Assessor');
    expect(okCaaokAssessorTitle('Adair County', 'Treasurer')).toBeNull();
  });

  it('parses Divi grid cells, canonicalizes Le Flore County, and excludes contact columns', () => {
    const html = `
      <div class="dvmd_tm_tcell dvmd_tm_tdata dvmd_tm_col_0 dvmd_tm_row_1"><div class="dvmd_tm_cdata">LeFlore</div></div>
      <div class="dvmd_tm_tcell dvmd_tm_tdata dvmd_tm_col_1 dvmd_tm_row_1"><div class="dvmd_tm_cdata">PO Box 100, Poteau, OK 74953</div></div>
      <div class="dvmd_tm_tcell dvmd_tm_tdata dvmd_tm_col_2 dvmd_tm_row_1"><div class="dvmd_tm_cdata">Jordan Mercer</div></div>
      <div class="dvmd_tm_tcell dvmd_tm_tdata dvmd_tm_col_3 dvmd_tm_row_1"><div class="dvmd_tm_cdata">mercer@example.gov</div></div>
      <div class="dvmd_tm_tcell dvmd_tm_tdata dvmd_tm_col_4 dvmd_tm_row_1"><div class="dvmd_tm_cdata">918-555-0100</div></div>
      <div class="dvmd_tm_tcell dvmd_tm_tdata dvmd_tm_col_0 dvmd_tm_row_2"><div class="dvmd_tm_cdata">Adair</div></div>
      <div class="dvmd_tm_tcell dvmd_tm_tdata dvmd_tm_col_2 dvmd_tm_row_2"><div class="dvmd_tm_cdata">Taylor Brooks</div></div>
    `;
    const parsed = parseOkCaaokAssessorsHtml(
      html,
      { sourceUrl: OK_CAAOK_ASSESSORS_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adair County', 'Assessor', 'Taylor Brooks'],
      ['Le Flore County', 'Assessor', 'Jordan Mercer'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('PO Box');
    }
  });

  it('fails closed when fewer than minimum expected counties are returned', async () => {
    const html = `<div class="dvmd_tm_tcell dvmd_tm_tdata dvmd_tm_col_0 dvmd_tm_row_1"><div class="dvmd_tm_cdata">Adair</div></div><div class="dvmd_tm_tcell dvmd_tm_tdata dvmd_tm_col_2 dvmd_tm_row_1"><div class="dvmd_tm_cdata">Jordan Mercer</div></div>`;
    const res = await readOkCaaokAssessors(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: OK_CAAOK_ASSESSORS.key,
      url: OK_CAAOK_ASSESSORS_URL,
    });
  });
});
