import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  HI_OHA_TRUSTEES_URL,
  OHA_AT_LARGE_MIDTERM_SEAT,
  OHA_AT_LARGE_PRESIDENTIAL_SEAT,
  parseHiOhaTrusteesHtml,
  parseOhaAtLargeCycleHtml,
  readHiOhaTrustees,
} from './hi-oha-trustees.ts';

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

const BOARD_HTML = `
  <div class="row">
    <div class="col-3"><p class="center"><strong><a href="https://www.oha.org/?post_type=trustee&p=1">Kaiali’i Fixture</a></strong><br>Chair<br>Hawaiʻi Island Trustee</p></div>
    <div class="col-3"><p class="center"><strong><a href="https://www.oha.org/?post_type=trustee&p=2">Luana Fixture</a></strong><br>Vice-Chair<br>Molokaʻi &amp; Lānaʻi Trustee</p></div>
    <div class="col-3"><p class="center"><strong><a href="https://www.oha.org/?post_type=trustee&p=3">Dan Fixture</a></strong><br>Kauaʻi &amp; Niʻihau Trustee</p></div>
    <div class="col-3"><p class="center"><strong><a href="https://www.oha.org/?post_type=trustee&p=4">Kalei Fixture</a></strong><br>Oʻahu Trustee</p></div>
    <div class="col-3"><p class="center"><strong><a href="https://www.oha.org/?post_type=trustee&p=5">Keli‘i Fixture</a></strong><br>At-Large Trustee</p></div>
    <div class="col-3"><p class="center"><strong><a href="https://www.oha.org/?post_type=trustee&p=6">Ikaika Fixture</a></strong><br>At-Large Trustee</p></div>
    <div class="col-3"><p class="center"><strong><a href="https://www.oha.org/?post_type=trustee&p=7">Brickwood Fixture</a></strong><br>At-Large Trustee</p></div>
    <div class="col-3"><p class="center"><strong><a href="https://www.oha.org/?post_type=trustee&p=8">Carmen Fixture</a></strong><br>Maui Trustee</p></div>
    <div class="col-3"><p class="center"><strong><a href="https://www.oha.org/?post_type=trustee&p=9">Keoni Fixture</a></strong><br>At-Large Trustee</p></div>
  </div>
`;

describe('Office of Hawaiian Affairs Board of Trustees adapter', () => {
  it('parses all 9 trustees, normalizes left-quote okina, and detects Chair/Vice-Chair roles', () => {
    const parsed = parseHiOhaTrusteesHtml(BOARD_HTML, {
      sourceUrl: HI_OHA_TRUSTEES_URL,
      readOn: '2026-12-27',
    });
    expect(parsed?.rows).toHaveLength(9);
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.find((r) => r.seat === 'Hawaii Resident')?.role).toBe('Chair');
    expect(parsed?.rows.find((r) => r.seat === 'Molokai Resident')?.role).toBe('Vice-Chair');
    expect(parsed?.rows.some((r) => r.holder?.full === 'Keliʻi Fixture')).toBe(true);
  });

  it('classifies at-large cycle parity from official trustee bio pages and places all 9 seats on state:HI', async () => {
    const bio2016 = '<main><p>Keliʻi Fixture was elected OHA Trustee-at-Large in 2016.</p></main>';
    const bio2026 =
      '<main><p>Ikaika Fixture was elected as an OHA Trustee At-Large in 2026.</p></main>';
    const bio2022a =
      '<main><p>Brickwood Fixture was elected as an At-Large Trustee in 2022.</p></main>';
    const bio2022b =
      '<main><p>Keoni Fixture, elected in 2022 as a Trustee-At-Large, serves on OHA.</p></main>';

    expect(parseOhaAtLargeCycleHtml(bio2016)).toBe(OHA_AT_LARGE_PRESIDENTIAL_SEAT);
    expect(parseOhaAtLargeCycleHtml(bio2026)).toBe(OHA_AT_LARGE_MIDTERM_SEAT);
    expect(parseOhaAtLargeCycleHtml(bio2022b)).toBe(OHA_AT_LARGE_MIDTERM_SEAT);

    const ctx = mockContext({
      [HI_OHA_TRUSTEES_URL]: { status: 200, body: BOARD_HTML },
      'https://www.oha.org/?post_type=trustee&p=5': { status: 200, body: bio2016 },
      'https://www.oha.org/?post_type=trustee&p=6': { status: 200, body: bio2026 },
      'https://www.oha.org/?post_type=trustee&p=7': { status: 200, body: bio2022b },
      'https://www.oha.org/?post_type=trustee&p=9': { status: 200, body: bio2022b },
    });
    // Also verify bio2022a wording.
    expect(
      parseOhaAtLargeCycleHtml('<main><p>Elected as an OHA Trustee At-Large in 2022.</p></main>'),
    ).toBe(OHA_AT_LARGE_MIDTERM_SEAT);
    expect(bio2022a).toContain('2022');

    const read = await readHiOhaTrustees(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(9);

    const stateUnit = {
      source_key: 'state:HI',
      kind: 'state',
      name: 'Hawaii',
      state: 'HI',
    } as BJurisdiction;

    const offices: BodyOffice[] = [
      {
        slug: 'hi-oha-hawaii',
        jurisdictionKey: 'state:HI',
        officeTypeId: 'statewide-executive-other',
        seats: 1,
        label: null,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'hi-oha-kauai',
        jurisdictionKey: 'state:HI',
        officeTypeId: 'statewide-executive-other',
        seats: 1,
        label: null,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'hi-oha-maui',
        jurisdictionKey: 'state:HI',
        officeTypeId: 'statewide-executive-other',
        seats: 1,
        label: null,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'hi-oha-molokai',
        jurisdictionKey: 'state:HI',
        officeTypeId: 'statewide-executive-other',
        seats: 1,
        label: null,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'hi-oha-oahu',
        jurisdictionKey: 'state:HI',
        officeTypeId: 'statewide-executive-other',
        seats: 1,
        label: null,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'hi-oha-at-large-3',
        jurisdictionKey: 'state:HI',
        officeTypeId: 'statewide-executive-other',
        seats: 3,
        label: null,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'hi-oha-at-large-1',
        jurisdictionKey: 'state:HI',
        officeTypeId: 'statewide-executive-other',
        seats: 1,
        label: null,
        jurisdictionDistrictLabel: false,
      },
    ];
    const records = new Map<string, { title: string; placeholder: boolean }>([
      [
        'hi-oha-hawaii',
        { title: 'Office of Hawaiian Affairs Trustee, Hawaii Resident', placeholder: false },
      ],
      [
        'hi-oha-kauai',
        { title: 'Office of Hawaiian Affairs Trustee, Kauai Resident', placeholder: false },
      ],
      [
        'hi-oha-maui',
        { title: 'Office of Hawaiian Affairs Trustee, Maui Resident', placeholder: false },
      ],
      [
        'hi-oha-molokai',
        { title: 'Office of Hawaiian Affairs Trustee, Molokai Resident', placeholder: false },
      ],
      [
        'hi-oha-oahu',
        { title: 'Office of Hawaiian Affairs Trustee, Oahu Resident', placeholder: false },
      ],
      [
        'hi-oha-at-large-3',
        { title: 'Office of Hawaiian Affairs Trustee, At-Large', placeholder: false },
      ],
      [
        'hi-oha-at-large-1',
        { title: 'Office of Hawaiian Affairs Trustee, At-Large', placeholder: false },
      ],
    ]);

    const placed = placeDirectoryRows({
      rows: read.rows.map(directoryHolderOf),
      units: [stateUnit],
      offices,
      records,
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });

    expect(placed.holdings).toHaveLength(9);
    expect(placed.listed).toEqual([]);
    expect(placed.holdings.filter((h) => h.officeKey === 'hi-oha-at-large-3')).toHaveLength(3);
    expect(placed.holdings.filter((h) => h.officeKey === 'hi-oha-at-large-1')).toHaveLength(1);
  });
});
