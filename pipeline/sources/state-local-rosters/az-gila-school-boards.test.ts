import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  AZ_GILA_SCHOOL_BOARDS,
  AZ_GILA_SCHOOL_BOARDS_URL,
  SOURCE_IDS,
  parseAzGilaSchoolBoardsHtml,
  readAzGilaSchoolBoards,
} from './az-gila-school-boards.ts';
import { containsPii } from './unopposed-winners.ts';

function mockCtx(body: string, status = 200): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    now: new Date('2026-12-29T08:00:00Z'),
    today: '2026-12-29',
    bucket: {
      getJson: () => Promise.resolve(null),
      putJson: () => Promise.resolve(),
      getBytes: () => Promise.resolve(bytes),
    },
    log: { info: () => {}, warn: () => {}, error: () => {} },
    fetcher: {
      fetch: () =>
        Promise.resolve({
          kind: 'ok',
          status,
          cacheKey: 'gila-fixture',
          finalUrl: AZ_GILA_SCHOOL_BOARDS_URL,
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('az-gila-school-boards', () => {
  it('strips private phones, emails, and addresses while keeping only name, district, and active post-2026 term year', () => {
    const html = `
      <html><body>
        <h3>Globe Unified School District #1</h3>
        <p>Elena Vance, President - Dec. 2028<br>
        555-555-0192 | <a href="mailto:elena.personal@example.test">elena.personal@example.test</a> | 412 Pine Ridge Rd, Globe, AZ 85501</p>
        <p>Marcus Reed, Member - Dec. 2026<br>555-555-0193 | marcus@example.test</p>
        <h3>Pine Strawberry Elementary School District</h3>
        <table>
          <tr><td>Nora Calder</td><td>Clerk</td><td>Dec. 2030</td><td>555-555-0194</td><td>nora@example.test</td></tr>
        </table>
        <h3>CVIT - Cobre Valley Institute of Technology</h3>
        <p>Devon Brooks, Member - Dec. 2028 (tel: 555-555-0195)</p>
        <h3>Gila Community College</h3>
        <p>Tessa Sterling, Member - Dec. 2030</p>
      </body></html>
    `;

    const parsed = parseAzGilaSchoolBoardsHtml(html, {
      sourceUrl: AZ_GILA_SCHOOL_BOARDS_URL,
      readOn: '2026-12-29',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.strippedPiiCount).toBeGreaterThanOrEqual(4);
    expect(parsed.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd, r.bodyName])).toEqual([
      [
        'Cobre Valley Institute of Technology District',
        'Devon Brooks',
        '2028-12-31',
        'Governing Board',
      ],
      [
        'Gila Community College District',
        'Tessa Sterling',
        '2030-12-31',
        'District Governing Board',
      ],
      ['Globe Unified School District', 'Elena Vance', '2028-12-31', 'Governing Board'],
      [
        'Pine Strawberry Elementary School District',
        'Nora Calder',
        '2030-12-31',
        'Governing Board',
      ],
    ]);

    for (const row of parsed.rows) {
      expect(containsPii(row.quote)).toBe(false);
      expect(row.quote).not.toContain('555-555');
      expect(row.quote).not.toContain('@example.test');
      expect(row.quote).not.toContain('Pine Ridge');
    }
  });

  it('registers SOURCE_IDS and reads end-to-end via readAzGilaSchoolBoards', async () => {
    expect(SOURCE_IDS).toEqual(['az-gila-school-boards']);
    expect(AZ_GILA_SCHOOL_BOARDS.key).toBe('az-gila-school-boards');

    const html = `
      <html><body>
        <h3>Miami Unified School District</h3>
        <p>Rowan Mercer, Member - Dec. 2028 | 555-555-0144 | rowan@example.test</p>
      </body></html>
    `;
    const res = await readAzGilaSchoolBoards(mockCtx(html));
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.holder?.full).toBe('Rowan Mercer');
    expect(res.rows[0]?.unit.county).toBe('Gila');
    expect(res.rows[0]?.quote).not.toContain('555-555');
    expect(res.rows[0]?.quote).not.toContain('rowan@example.test');
  });
});
