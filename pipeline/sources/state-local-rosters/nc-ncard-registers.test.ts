import { BResultSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NC_NCARD_PAGES_API_1,
  NC_NCARD_PAGES_API_2,
  NC_NCARD_REGISTERS,
  firstMondayOfDecember,
  ncCertifiedCommissionerWinnersByCounty,
  ncCommissionerTermStart,
  ncNcardRegisterTitle,
  normalizeNcCountyName,
  parseNcNcardPages,
  readNcNcardRegisters,
} from './nc-ncard-registers.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('North Carolina NCARD registers adapter', () => {
  it('requests the modified field in both WordPress REST API URLs and computes December term starts', () => {
    expect(NC_NCARD_PAGES_API_1).toContain('_fields=slug,title,link,content,modified');
    expect(NC_NCARD_PAGES_API_2).toContain('_fields=slug,title,link,content,modified');
    expect(firstMondayOfDecember(2024)).toBe('2024-12-02');
    expect(firstMondayOfDecember(2026)).toBe('2026-12-07');
    expect(ncCommissionerTermStart('2026-12-22')).toBe('2026-12-07');
    expect(ncCommissionerTermStart('2026-12-06')).toBe('2024-12-02');
    expect(ncCommissionerTermStart('2027-02-01')).toBe('2026-12-07');
  });

  it('normalizes county titles and maps canonical Register of Deeds titles', () => {
    expect(normalizeNcCountyName('Alamance County')).toBe('Alamance County');
    expect(normalizeNcCountyName('McDowell')).toBe('McDowell County');
    expect(ncNcardRegisterTitle('Alamance County', 'Register of Deeds')).toBe(
      'Alamance County Register of Deeds',
    );
    expect(ncNcardRegisterTitle('Alamance County', 'Sheriff')).toBeNull();
  });

  it('parses Register of Deeds, validated office URLs, and County Commissioners from fresh pages', () => {
    const pages = [
      {
        slug: 'alamance-county',
        link: 'https://www.ncard.us/find-your-register-of-deeds/alamance-county/',
        title: { rendered: 'Alamance County' },
        modified: '2026-12-08T10:15:00',
        content: {
          rendered: `
            <h2>Honorable Alex Mercer</h2>
            <div class="county-info">
              <strong>Address:</strong> 100 Main St.<br />
              <strong>Phone:</strong> 555.555.0100<br />
              <strong>Website:</strong> <a href="http://www.alamance.example.gov/rod/">www.alamance.example.gov/rod/</a><br />
            </div>
            <aside class="info-right">
              <strong>County Commissioners</strong><br />
              <span class="name">Chair</span> Jordan Vance<br />
              <span class="name">Commissioner</span> Casey Brooks, District 3<br />
              <span class="name">Commissioner</span> Vacant<br />
              <strong>Sheriff</strong><br />
              <span class="name">Taylor Quinn</span>
            </aside>
          `,
        },
      },
    ];

    const parsed = parseNcNcardPages(pages, '2026-12-22', 1);
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.role,
        r.seat,
        r.officePage,
      ]),
    ).toEqual([
      ['Alamance County', 'Board of Commissioners', 'Casey Brooks', null, 'District 3', null],
      ['Alamance County', 'Board of Commissioners', 'Jordan Vance', 'Chair', null, null],
      [
        'Alamance County',
        'Register of Deeds',
        'Alex Mercer',
        null,
        null,
        'https://www.alamance.example.gov/rod/',
      ],
    ]);
  });

  it('keeps old-page commissioners only when they won in 2024 or 2026 and excludes block-vote counties', () => {
    const pages = [
      {
        slug: 'cabarrus-county',
        link: 'https://www.ncard.us/find-your-register-of-deeds/cabarrus-county/',
        title: { rendered: 'Cabarrus County' },
        modified: '2026-09-22T09:00:00',
        content: {
          rendered: `
            <h2>Morgan Reyes</h2>
            <aside class="info-right">
              <strong>County Commissioners</strong><br />
              <span class="name">Chair</span> Avery Chen<br />
              <span class="name">Commissioner</span> Devon Patel<br />
              <span class="name">Commissioner</span> Parker Shaw<br />
            </aside>
          `,
        },
      },
      {
        slug: 'beaufort-county',
        link: 'https://www.ncard.us/find-your-register-of-deeds/beaufort-county/',
        title: { rendered: 'Beaufort County' },
        modified: '2026-12-10T09:00:00',
        content: {
          rendered: `
            <h2>Riley Stone</h2>
            <aside class="info-right">
              <strong>County Commissioners</strong><br />
              <span class="name">Commissioner</span> Quinn Adams<br />
            </aside>
          `,
        },
      },
      {
        slug: 'perquimans-county',
        link: 'https://www.ncard.us/find-your-register-of-deeds/perquimans-county/',
        title: { rendered: 'Perquimans County' },
        modified: '2026-12-09T09:00:00',
        content: {
          rendered: `
            <h2>Skyler Ward</h2>
            <aside class="info-right">
              <strong>County Commissioners</strong><br />
              <span class="name">Commissioner</span> Drew Ortiz<br />
            </aside>
          `,
        },
      },
      {
        slug: 'tyrrell-county',
        link: 'https://www.ncard.us/find-your-register-of-deeds/tyrrell-county/',
        title: { rendered: 'Tyrrell County' },
        modified: '2026-12-08T09:00:00',
        content: {
          rendered: `
            <h2>Jamie Cole</h2>
            <aside class="info-right">
              <strong>County Commissioners</strong><br />
              <span class="name">Commissioner</span> Taylor Lane<br />
            </aside>
          `,
        },
      },
    ];

    const winnersByCounty = ncCertifiedCommissionerWinnersByCounty(
      [
        BResultSchema.parse({
          office_key: 'nc-cabarrus-county-board-of-commissioners',
          election_key: null,
          election_date: '2024-11-05',
          kind: 'general',
          party: null,
          turnout_class: 'presidential_general',
          source_key: 'nc-cabarrus-county-board-of-commissioners|2024-11-05|general|',
          source_url: 'https://dl.ncsbe.gov/example-2024.txt',
          checked_at: '2024-12-01T00:00:00.000Z',
          certified: true,
          candidates: [
            { name: 'Avery Chen', party: 'republican', votes: 12000, winner: true },
            { name: 'Parker Shaw', party: 'democratic', votes: 9000, winner: false },
          ],
          total_votes: 21000,
          winner_votes: 12000,
          margin_votes: 3000,
          contested: true,
        }),
        BResultSchema.parse({
          office_key: 'nc-cabarrus-county-board-of-commissioners',
          election_key: null,
          election_date: '2026-11-03',
          kind: 'general',
          party: null,
          turnout_class: 'midterm_general',
          source_key: 'nc-cabarrus-county-board-of-commissioners|2026-11-03|general|',
          source_url: 'https://dl.ncsbe.gov/example-2026.txt',
          checked_at: '2026-12-01T00:00:00.000Z',
          certified: true,
          candidates: [{ name: 'Devon Patel', party: 'democratic', votes: 14000, winner: true }],
          total_votes: 14000,
          winner_votes: 14000,
          margin_votes: null,
          contested: false,
        }),
      ],
      '2026-12-22',
    );

    const parsed = parseNcNcardPages(pages, '2026-12-22', 1, {
      certifiedCommissionerWinnersByCounty: winnersByCounty,
    });
    expect(parsed).not.toBeNull();
    const rows = (parsed?.rows ?? []).map((r) => [r.unit.name, r.officeTitle, r.holder?.full]);
    // Cabarrus (stale page): keeps 2024 winner Avery Chen and 2026 winner Devon Patel, drops loser Parker Shaw.
    expect(rows).toContainEqual(['Cabarrus County', 'Board of Commissioners', 'Avery Chen']);
    expect(rows).toContainEqual(['Cabarrus County', 'Board of Commissioners', 'Devon Patel']);
    expect(rows).not.toContainEqual(['Cabarrus County', 'Board of Commissioners', 'Parker Shaw']);
    // Beaufort, Perquimans, Tyrrell: Register of Deeds kept, block-vote commissioners excluded.
    expect(rows).toContainEqual(['Beaufort County', 'Register of Deeds', 'Riley Stone']);
    expect(rows).toContainEqual(['Perquimans County', 'Register of Deeds', 'Skyler Ward']);
    expect(rows).toContainEqual(['Tyrrell County', 'Register of Deeds', 'Jamie Cole']);
    expect(
      (parsed?.rows ?? []).filter(
        (r) =>
          r.officeTitle === 'Board of Commissioners' &&
          ['Beaufort County', 'Perquimans County', 'Tyrrell County'].includes(r.unit.name),
      ),
    ).toEqual([]);
  });

  it('reads both WordPress REST pages via fetcher and reports refused on 403', async () => {
    const refused = await readNcNcardRegisters(
      mockContext({ [NC_NCARD_PAGES_API_1]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: NC_NCARD_REGISTERS.key,
      url: NC_NCARD_PAGES_API_1,
      status: 403,
    });

    const makePages = (offset: number, count: number) =>
      Array.from({ length: count }, (_, i) => {
        const idx = offset + i;
        const a = String.fromCharCode(65 + Math.floor(idx / 26));
        const b = String.fromCharCode(65 + (idx % 26));
        return {
          slug: `county${a.toLowerCase()}${b.toLowerCase()}-county`,
          link: `https://www.ncard.us/find-your-register-of-deeds/county${a.toLowerCase()}${b.toLowerCase()}-county/`,
          title: { rendered: `County${a}${b} County` },
          modified: '2026-12-08T10:00:00',
          content: { rendered: '<h2>Morgan Reyes</h2>' },
        };
      });

    const ok = await readNcNcardRegisters(
      mockContext({
        [NC_NCARD_PAGES_API_1]: { status: 200, body: JSON.stringify(makePages(0, 50)) },
        [NC_NCARD_PAGES_API_2]: { status: 200, body: JSON.stringify(makePages(50, 40)) },
      }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.documents).toBe(2);
      expect(ok.counts.holders).toBe(90);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
