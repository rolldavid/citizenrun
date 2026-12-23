import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MO_STLOUIS_OFFICIALS,
  MO_STLOUIS_URL,
  normalizeStLouisRole,
  parseStLouisOfficials,
  readStLouisOfficials,
  stLouisOfficialTitle,
} from './mo-stlouis-officials.ts';

function card(name: string, role: string, phone = '(555) 010-1234', tag: 'h3' | 'h4' = 'h3') {
  return `
    <li>
      <span class="photo-rectangle"></span>
      <${tag} class="h4"><a href="/profile.cfm">${name}</a></${tag}>
      <span class="small">${role}</span>
      <span class="small">${phone}</span>
      <a class="profile-contact" href="/profile.cfm">Contact and Profile</a>
    </li>`;
}

const FIXTURE_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <h2>All Elected Officials</h2>
  <ul class="list-group list-group-flex list-group-flex-profiles-large">
    ${card('Jordan Vance', 'Mayor')}
    ${card('Avery M. Patel', 'Comptroller and CFO')}
    ${card('Morgan Chen', 'Recorder of Deeds and Vital Records Registrar')}
    ${card('Casey Rivera', 'Interim Sheriff')}
  </ul>
  <h3>Board of Aldermen</h3>
  <ul class="list-group list-group-flex list-group-flex-profiles-large">
    ${card('Taylor Brooks', 'President of the Board of Aldermen', '(555) 010-2000', 'h4')}
    ${card('Riley Quinn', 'Ward 01 Alderwoman', '(555) 010-2001', 'h4')}
    ${card('Devon Hayes', 'Ward 02 Alderman', '(555) 010-2002', 'h4')}
    ${card('Skyler Morales', 'Ward 14 Alderman', '(555) 010-2014', 'h4')}
  </ul>
</body>
</html>`;

describe('mo-stlouis-officials', () => {
  it('normalizes printed roles and maps exact St. Louis office titles', () => {
    expect(normalizeStLouisRole('Mayor')).toBe('Mayor');
    expect(normalizeStLouisRole('Comptroller and CFO')).toBe('Comptroller');
    expect(normalizeStLouisRole('President of the Board of Aldermen')).toBe(
      'President of the Board of Aldermen',
    );
    expect(normalizeStLouisRole('Ward 01 Alderwoman')).toBe('Ward 1 Alderperson');
    expect(normalizeStLouisRole('Ward 14 Alderman')).toBe('Ward 14 Alderperson');
    expect(normalizeStLouisRole('Ward 15 Alderman')).toBeNull();
    expect(normalizeStLouisRole('Interim Sheriff')).toBeNull();
    expect(normalizeStLouisRole('Acting Mayor')).toBeNull();

    expect(stLouisOfficialTitle('St. Louis', 'Mayor')).toBe('St. Louis Mayor');
    expect(stLouisOfficialTitle('St. Louis', 'Comptroller')).toBe('St. Louis Comptroller');
    expect(stLouisOfficialTitle('St. Louis', 'President of the Board of Aldermen')).toBe(
      'St. Louis President of the Board of Aldermen',
    );
    expect(stLouisOfficialTitle('St. Louis', 'Ward 1 Alderperson')).toBe(
      'St. Louis Alderperson, Ward 1',
    );
    expect(stLouisOfficialTitle('St. Louis', 'Ward 14 Alderperson')).toBe(
      'St. Louis Alderperson, Ward 14',
    );
    expect(stLouisOfficialTitle('Kansas City', 'Mayor')).toBeNull();
  });

  it('parses sitting officials, drops phone numbers, and excludes interim roles', () => {
    const parsed = parseStLouisOfficials(FIXTURE_HTML, '2026-12-22');
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((row) => [
        row.unit.name,
        row.unit.kind,
        row.officeTitle,
        row.holder?.full,
        row.selection,
      ]),
    ).toEqual([
      ['St. Louis', 'city', 'Comptroller', 'Avery M. Patel', 'elected'],
      ['St. Louis', 'city', 'Mayor', 'Jordan Vance', 'elected'],
      ['St. Louis', 'city', 'President of the Board of Aldermen', 'Taylor Brooks', 'elected'],
      ['St. Louis', 'city', 'Ward 1 Alderperson', 'Riley Quinn', 'elected'],
      ['St. Louis', 'city', 'Ward 14 Alderperson', 'Skyler Morales', 'elected'],
      ['St. Louis', 'city', 'Ward 2 Alderperson', 'Devon Hayes', 'elected'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('profile.cfm');
    }
    expect(parsed?.unread).toContain('Interim Sheriff | Casey Rivera');
  });

  it('fails closed on duplicate seats or missing headings', () => {
    const dupHtml = FIXTURE_HTML.replace('Ward 02 Alderman', 'Ward 01 Alderman');
    const parsed = parseStLouisOfficials(dupHtml, '2026-12-22');
    expect(parsed?.rows.some((r) => r.officeTitle === 'Ward 1 Alderperson')).toBe(false);
    expect(
      parseStLouisOfficials('<html><body><p>changed</p></body></html>', '2026-12-22'),
    ).toBeNull();
    expect(parseStLouisOfficials(FIXTURE_HTML, 'not-a-date')).toBeNull();
  });

  it('reads through the fetcher and maps refusals cleanly', async () => {
    const okCtx = {
      today: '2026-12-22',
      fetcher: {
        fetch: () =>
          Promise.resolve({
            kind: 'ok',
            status: 200,
            finalUrl: MO_STLOUIS_URL,
            cacheKey: 'cache/stlouis.html',
            contentType: 'text/html',
          }),
      },
      bucket: {
        getBytes: () => Promise.resolve(new TextEncoder().encode(FIXTURE_HTML)),
      },
    } as unknown as RunContext;

    const ok = await readStLouisOfficials(okCtx);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.directory).toBe(MO_STLOUIS_OFFICIALS.key);
      expect(ok.rows).toHaveLength(6);
      expect(ok.counts.droppedContact).toBe(0);
    }

    const refusedCtx = {
      today: '2026-12-22',
      fetcher: {
        fetch: () =>
          Promise.resolve({
            kind: 'error',
            status: 403,
            code: 'http_status',
            message: 'forbidden',
          }),
      },
    } as unknown as RunContext;

    expect(await readStLouisOfficials(refusedCtx)).toEqual({
      kind: 'refused',
      directory: MO_STLOUIS_OFFICIALS.key,
      url: MO_STLOUIS_URL,
      status: 403,
    });
  });
});
