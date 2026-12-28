import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  HI_HONOLULU_CLERK,
  HI_HONOLULU_CLERK_COUNCIL_URL,
  HI_HONOLULU_CLERK_MAYORS_URL,
  HI_HONOLULU_CLERK_PROSECUTORS_URL,
  hiHonoluluClerkTitle,
  parseHonoluluClerkCouncilHtml,
  parseHonoluluClerkMayorHtml,
  parseHonoluluClerkProsecutorHtml,
  readHonoluluClerk,
} from './hi-honolulu-clerk.ts';
import { HI_HONOLULU_COUNCIL, hiHonoluluCouncilTitle } from './hi-honolulu-council.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-27',
    now: new Date('2026-12-27T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

const MAYOR_HTML = `
  <table>
    <tr><th>TERM</th><th>MAYOR</th><th></th></tr>
    <tr><td>2013 – 2021</td><td>Jordan Mercer</td><td>14th</td></tr>
    <tr><td>2021 – 2029</td><td>Avery Kealoha</td><td>15th</td></tr>
  </table>
`;

const PROSECUTOR_HTML = `
  <body>
    <div class="block"><p>TERM</p><p>PROSECUTING ATTORNEY</p></div>
    <div class="block"><p>2021 – 2025</p><p>Morgan Kaleo</p></div>
    <div class="block"><p>2025 – 2029</p><p>Morgan Kaleo</p></div>
  </body>
`;

const COUNCIL_HTML = `
  <table>
    <tr><th>TERM</th><th>COUNCILMEMBER</th><th>DISTRICT</th><th></th></tr>
    <tr><td>2025 – 2029</td><td>Aloha, Casey</td><td>I</td><td></td></tr>
    <tr><td>2023 – 2027</td><td>Bento, Jordan</td><td>II</td><td></td></tr>
    <tr><td>2025 – 2029</td><td>Chun, Avery</td><td>III</td><td></td></tr>
    <tr><td>2023 – 2027</td><td>Diaz, Taylor</td><td>IV</td><td>Chair 1/2/21 – 11/30/26</td></tr>
    <tr><td>2025 – 2029</td><td>Enos, Robin Y.</td><td>V</td><td></td></tr>
    <tr><td>2023 – 2027</td><td>Fong-Tam, Riley</td><td>VI</td><td>Chair 12/1/26 – Present</td></tr>
    <tr><td>2025 – 2029</td><td>Gomes, Quinn</td><td>VII</td><td></td></tr>
    <tr><td>2023 – 2027</td><td>Higa, Jamie A.</td><td>VIII</td><td></td></tr>
    <tr><td>2025 – 2029</td><td>Ito, Devon</td><td>IX</td><td></td></tr>
  </table>
`;

describe('Honolulu Office of the City Clerk registers adapter', () => {
  it('parses the sitting Mayor, Prosecuting Attorney, and all 9 Councilmembers with Jan 2 term dates', () => {
    const mayor = parseHonoluluClerkMayorHtml(MAYOR_HTML, {
      sourceUrl: HI_HONOLULU_CLERK_MAYORS_URL,
      readOn: '2026-12-27',
    });
    expect(mayor?.holder?.full).toBe('Avery Kealoha');
    expect(mayor?.termStart).toBe('2021-01-02');
    expect(mayor?.termEnd).toBe('2029-01-02');
    expect(hiHonoluluClerkTitle('Honolulu', mayor?.officeTitle ?? '', mayor?.seat ?? null)).toBe(
      'Mayor of the City and County of Honolulu',
    );

    const prosecutor = parseHonoluluClerkProsecutorHtml(PROSECUTOR_HTML, {
      sourceUrl: HI_HONOLULU_CLERK_PROSECUTORS_URL,
      readOn: '2026-12-27',
    });
    expect(prosecutor?.holder?.full).toBe('Morgan Kaleo');
    expect(prosecutor?.termStart).toBe('2025-01-02');
    expect(prosecutor?.termEnd).toBe('2029-01-02');
    expect(
      hiHonoluluClerkTitle('Honolulu', prosecutor?.officeTitle ?? '', prosecutor?.seat ?? null),
    ).toBe('Prosecuting Attorney of the City and County of Honolulu');

    const council = parseHonoluluClerkCouncilHtml(COUNCIL_HTML, {
      sourceUrl: HI_HONOLULU_CLERK_COUNCIL_URL,
      readOn: '2026-12-27',
    });
    expect(council?.rows).toHaveLength(9);
    const chair = council?.rows.find((r) => r.seat === 'District VI');
    expect(chair?.holder?.full).toBe('Riley Fong-Tam');
    expect(chair?.role).toBe('Chair');
    expect(chair?.termStart).toBe('2023-01-02');
    expect(chair?.termEnd).toBe('2027-01-02');
  });

  it('places all 11 Honolulu seats onto Urban Honolulu CDP via the HI consolidated alias', async () => {
    const ctx = mockContext({
      [HI_HONOLULU_CLERK_MAYORS_URL]: { status: 200, body: MAYOR_HTML },
      [HI_HONOLULU_CLERK_PROSECUTORS_URL]: { status: 200, body: PROSECUTOR_HTML },
      [HI_HONOLULU_CLERK_COUNCIL_URL]: { status: 200, body: COUNCIL_HTML },
    });
    const read = await readHonoluluClerk(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(11);

    const unit = {
      source_key: 'census:183701',
      kind: 'city',
      name: 'Urban Honolulu CDP',
      state: 'HI',
    } as BJurisdiction;

    const romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];
    const offices: BodyOffice[] = [
      {
        slug: 'hi-honolulu-mayor',
        jurisdictionKey: 'census:183701',
        officeTypeId: 'mayor',
        seats: 1,
        label: null,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'hi-honolulu-prosecutor',
        jurisdictionKey: 'census:183701',
        officeTypeId: 'district-attorney',
        seats: 1,
        label: null,
        jurisdictionDistrictLabel: false,
      },
      ...romans.map((roman) => ({
        slug: `hi-honolulu-council-${roman.toLowerCase()}`,
        jurisdictionKey: 'census:183701',
        officeTypeId: 'city-council',
        seats: 1,
        label: `District ${roman}`,
        jurisdictionDistrictLabel: false,
      })),
    ];

    const records = new Map<string, { title: string; placeholder: boolean }>([
      [
        'hi-honolulu-mayor',
        { title: 'Mayor of the City and County of Honolulu', placeholder: false },
      ],
      [
        'hi-honolulu-prosecutor',
        { title: 'Prosecuting Attorney of the City and County of Honolulu', placeholder: false },
      ],
      ...romans.map(
        (roman) =>
          [
            `hi-honolulu-council-${roman.toLowerCase()}`,
            { title: `Honolulu City Council Member, District ${roman}`, placeholder: false },
          ] as const,
      ),
    ]);

    const placed = placeDirectoryRows({
      rows: read.rows.map(directoryHolderOf),
      units: [unit],
      offices,
      records,
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });

    expect(placed.holdings).toHaveLength(11);
    expect(placed.listed).toEqual([]);
    expect(placed.holdings.map((h) => h.officeKey).sort()).toEqual(
      [
        'hi-honolulu-council-i',
        'hi-honolulu-council-ii',
        'hi-honolulu-council-iii',
        'hi-honolulu-council-iv',
        'hi-honolulu-council-ix',
        'hi-honolulu-council-v',
        'hi-honolulu-council-vi',
        'hi-honolulu-council-vii',
        'hi-honolulu-council-viii',
        'hi-honolulu-mayor',
        'hi-honolulu-prosecutor',
      ].sort(),
    );

    // Also verifies hi-honolulu-council Arabic district labels map cleanly to Roman template titles.
    expect(hiHonoluluCouncilTitle('Honolulu', 'City Councilmember', 'District 4')).toBe(
      'Honolulu City Council Member, District IV',
    );
    expect(HI_HONOLULU_COUNCIL.key).toBe('hi-honolulu-council');
    expect(HI_HONOLULU_CLERK.key).toBe('hi-honolulu-clerk');
  });
});
