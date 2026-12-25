import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  NY_ERIE_SCHOOLS,
  NY_ERIE_SCHOOLS_URL,
  SOURCE_IDS,
  extractNySchoolBoardBlocks,
  normalizeNySchoolDistrictName,
  parseNyErieSchoolsHtml,
  readNyErieSchools,
} from './ny-erie-schools.ts';

const SAMPLE_HTML = `<!doctype html>
<html>
<body>
  <main>
    <div>
      <h3>IROQUOIS CENTRAL SCHOOL DISTRICT</h3>
      <p>2111 Girdle Road<br>Elma, NY 14059<br>(716) 555-0111</p>
      <p>Board of Education</p>
      <p>President: Alex Rivera<br>
      Vice President: Jordan Patel<br>
      Trustees:<br>
      Morgan Chen<br>
      Taylor Brooks<br>
      Casey Morales<br>
      Avery Grant<br>
      Quinn Foster</p>
      <p>Superintendent: Dr. Pat Admin</p>
    </div>

    <div>
      <h3>Kenmore-Town of Tonawanda<br>Union Free School District</h3>
      <p>1500 Colvin Boulevard<br>Buffalo, NY 14223<br>716-555-0122</p>
      <p>President: Dr. Samira Ortiz<br>
      Vice President: Devon Kim<br>
      Members:<br>
      Riley Nguyen<br>
      Jamie Park<br>
      Parker Reed</p>
      <p>District Clerk: Chris Clerk</p>
    </div>

    <div>
      <h3>BUFFALO PUBLIC SCHOOLS</h3>
      <p>65 Niagara Square<br>Buffalo, NY 14202</p>
      <p>President: Elena Vance<br>
      Vice President(s): Marcus Bell &amp; Clara Hayes<br>
      Board Members:<br>
      Marcus Bell<br>
      Owen Price<br>
      Nora Ross<br>
      TBD</p>
      <p>Superintendent: Interim Lead</p>
    </div>

    <div>
      <h3>ERIE 1 BOCES</h3>
      <p>355 Harlem Road<br>West Seneca, NY 14224</p>
      <p>President: Felix Webb<br>
      Vice President: Tessa Long</p>
      <p>District Supt: Boss Person</p>
    </div>

    <div>
      <h3>STARPOINT CENTRAL SCHOOL DISTRICT</h3>
      <p>4363 Mapleton Road<br>Lockport, NY 14094</p>
      <p>President: Victor Cruz<br>
      Vice President: Robin Ellis<br>
      Drew Baker</p>
      <p>Programs<br>Footer Person Name</p>
    </div>
  </main>
</body>
</html>`;

describe('ny-erie-schools', () => {
  it('exports metadata matching the ECASB member-districts directory', () => {
    expect(SOURCE_IDS).toEqual(['ny-erie-schools']);
    expect(NY_ERIE_SCHOOLS.key).toBe('ny-erie-schools');
    expect(NY_ERIE_SCHOOLS.state).toBe('NY');
  });

  it('normalizes ALL-CAPS headings while preserving mixed-case district headings', () => {
    expect(normalizeNySchoolDistrictName('IROQUOIS CENTRAL SCHOOL DISTRICT')).toBe(
      'Iroquois Central School District',
    );
    expect(
      normalizeNySchoolDistrictName('Kenmore-Town of Tonawanda Union Free School District'),
    ).toBe('Kenmore-Town of Tonawanda Union Free School District');
  });

  it('keeps mixed-case Kenmore separate from Iroquois, splits paired vice presidents, deduplicates Buffalo, skips BOCES, and stops at Programs', () => {
    const blocks = extractNySchoolBoardBlocks(SAMPLE_HTML);
    expect(blocks.map((b) => [b.district, b.members.length])).toEqual([
      ['Iroquois Central School District', 7],
      ['Kenmore-Town of Tonawanda Union Free School District', 5],
      ['Buffalo Public Schools', 5],
      ['Erie 1 Boces', 2],
      ['Starpoint Central School District', 3],
    ]);

    const parsed = parseNyErieSchoolsHtml(SAMPLE_HTML, {
      sourceUrl: NY_ERIE_SCHOOLS_URL,
      readOn: '2026-12-24',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    // Iroquois (7) + Kenmore (5) + Buffalo (5 deduplicated, TBD dropped) + Starpoint (3, footer stopped at Programs) = 20 rows.
    // Erie 1 BOCES is skipped.
    expect(parsed.rows).toHaveLength(20);
    expect(parsed.rows.some((r) => /boces/iu.test(r.unit.name))).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full === 'Footer Person Name')).toBe(false);

    const iroquois = parsed.rows.filter((r) => r.unit.name === 'Iroquois Central School District');
    const kenmore = parsed.rows.filter(
      (r) => r.unit.name === 'Kenmore-Town of Tonawanda Union Free School District',
    );
    expect(iroquois).toHaveLength(7);
    expect(kenmore).toHaveLength(5);
    expect(kenmore.find((r) => r.holder?.full === 'Samira Ortiz')).toMatchObject({
      role: 'President',
      officeTitle: 'Board of Education',
      bodyName: 'Board of Education',
      selection: 'elected',
    });

    const buffalo = parsed.rows.filter((r) => r.unit.name === 'Buffalo Public Schools');
    expect(buffalo.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Clara Hayes', 'Vice President'],
      ['Elena Vance', 'President'],
      ['Marcus Bell', 'Vice President'],
      ['Nora Ross', null],
      ['Owen Price', null],
    ]);

    // Zero contact information leaks into quotes or unread lines.
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('555-0111');
    expect(serialized).not.toContain('2111 Girdle Road');
    expect(serialized).not.toContain('1500 Colvin Boulevard');
  });

  it('persists last good boards and preserves them on subsequent fetch failure', async () => {
    const firstRun = scriptedRun((url) =>
      url === NY_ERIE_SCHOOLS_URL
        ? {
            kind: 'body',
            contentType: 'text/html; charset=utf-8',
            body: new TextEncoder().encode(SAMPLE_HTML),
          }
        : undefined,
    );
    const ok = await readNyErieSchools(firstRun.ctx);
    expect(ok.kind).toBe('ok');
    if (ok.kind !== 'ok') return;
    expect(ok.rows).toHaveLength(20);
    expect(ok.counts.documents).toBe(1);
    const originalReadOn = ok.rows[0]?.readOn;

    const failingFetcher: typeof firstRun.ctx.fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 502, reason: 'http_status' }),
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };
    const preserved = await readNyErieSchools({
      ...firstRun.ctx,
      today: '2026-12-25',
      fetcher: failingFetcher,
    });
    expect(preserved.kind).toBe('ok');
    if (preserved.kind !== 'ok') return;
    expect(preserved.rows).toHaveLength(20);
    expect(preserved.rows[0]?.readOn).toBe(originalReadOn);
    expect(preserved.counts.documents).toBe(0);
    expect(preserved.failed).toEqual([NY_ERIE_SCHOOLS_URL]);
  });

  it('returns fetch_error when no prior good board exists', async () => {
    const run = scriptedRun(() => undefined);
    const result = await readNyErieSchools(run.ctx);
    expect(result.kind).toBe('fetch_error');
  });
});
