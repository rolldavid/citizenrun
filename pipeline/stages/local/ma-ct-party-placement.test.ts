import { BJurisdictionSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { directoryRow, holderName } from '../../sources/state-local-rosters/types.ts';
import type { BodyOffice } from './bodies.ts';
import { PLACEHOLDER_BODY_MAX_SEATS } from './bodies.ts';
import { directoryHolderOf, mergeRosterHolders, placeDirectoryRows } from '../s09-local.ts';

const TODAY = '2026-12-27';
const CHECKED_AT = `${TODAY}T12:00:00.000Z`;

function makeJurisdiction(
  sourceKey: string,
  kind: BJurisdiction['kind'],
  name: string,
  state: 'MA' | 'CT',
): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: sourceKey,
    kind,
    name,
    state,
    census_id: kind === 'party' ? null : sourceKey.slice('census:'.length),
    parent_key: null,
    population: null,
    website: null,
    timezone: 'America/New_York',
    budget_cents: null,
    budget_year: null,
    census_active: kind === 'party' ? null : true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  });
}

describe('MA and CT party ward and town committee placement and merge guards', () => {
  it('places MA Dem/Rep town, city, and ward chairs and CT Rep town chairs onto kind=party units only', () => {
    const units: BJurisdiction[] = [
      // Public municipalities — chairs must NEVER land on these.
      makeJurisdiction('census:100100', 'township', 'Abington town', 'MA'),
      makeJurisdiction('census:100200', 'township', 'Barnstable town', 'MA'),
      makeJurisdiction('census:128108', 'city', 'Boston city', 'MA'),
      makeJurisdiction('census:101001', 'township', 'East Haven town', 'CT'),
      // County party unit (Barnstable shares name with Barnstable town!).
      makeJurisdiction(
        'party:MA:25001:democratic',
        'party',
        'Barnstable County Democratic Party',
        'MA',
      ),
      // Local party units.
      makeJurisdiction(
        'party:MA:muni:100100:democratic',
        'party',
        'Abington Democratic Town Committee',
        'MA',
      ),
      makeJurisdiction(
        'party:MA:muni:100200:democratic',
        'party',
        'Barnstable Democratic Town Committee',
        'MA',
      ),
      makeJurisdiction(
        'party:MA:muni:100300:republican',
        'party',
        'Foxborough Republican Town Committee',
        'MA',
      ),
      makeJurisdiction(
        'party:MA:muni:100400:republican',
        'party',
        'Amesbury Republican City Committee',
        'MA',
      ),
      makeJurisdiction(
        'party:MA:muni:100500:democratic',
        'party',
        'Fall River Democratic City Committee',
        'MA',
      ),
      makeJurisdiction(
        'party:MA:muni:100600:republican',
        'party',
        'Brockton Republican City Committee',
        'MA',
      ),
      makeJurisdiction(
        'party:MA:ward:128108:w01:democratic',
        'party',
        'Boston Ward 1 Democratic Ward Committee',
        'MA',
      ),
      makeJurisdiction(
        'party:MA:ward:128108:w05:republican',
        'party',
        'Boston Ward 5 Republican Ward Committee',
        'MA',
      ),
      makeJurisdiction(
        'party:CT:town:101001:republican',
        'party',
        'East Haven Republican Town Committee',
        'CT',
      ),
      makeJurisdiction(
        'party:CT:town:101001:democratic',
        'party',
        'East Haven Democratic Town Committee',
        'CT',
      ),
    ];

    const offices: BodyOffice[] = [
      {
        slug: 'ma-abington-select-board',
        jurisdictionKey: 'census:100100',
        officeTypeId: 'township-board',
        seats: 5,
        label: null,
      },
      {
        slug: 'ma-barnstable-county-dem-member',
        jurisdictionKey: 'party:MA:25001:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-abington-dem-member',
        jurisdictionKey: 'party:MA:muni:100100:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-abington-dem-chair',
        jurisdictionKey: 'party:MA:muni:100100:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-barnstable-dem-member',
        jurisdictionKey: 'party:MA:muni:100200:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-barnstable-dem-chair',
        jurisdictionKey: 'party:MA:muni:100200:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-foxborough-rep-member',
        jurisdictionKey: 'party:MA:muni:100300:republican',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-foxborough-rep-chair',
        jurisdictionKey: 'party:MA:muni:100300:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-amesbury-rep-member',
        jurisdictionKey: 'party:MA:muni:100400:republican',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-amesbury-rep-chair',
        jurisdictionKey: 'party:MA:muni:100400:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-fall-river-dem-chair',
        jurisdictionKey: 'party:MA:muni:100500:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-brockton-rep-chair',
        jurisdictionKey: 'party:MA:muni:100600:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-boston-w01-dem-member',
        jurisdictionKey: 'party:MA:ward:128108:w01:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 21,
        label: null,
      },
      {
        slug: 'ma-boston-w01-dem-chair',
        jurisdictionKey: 'party:MA:ward:128108:w01:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ma-boston-w05-rep-member',
        jurisdictionKey: 'party:MA:ward:128108:w05:republican',
        officeTypeId: 'party-precinct-committee',
        seats: 25,
        label: null,
      },
      {
        slug: 'ma-boston-w05-rep-chair',
        jurisdictionKey: 'party:MA:ward:128108:w05:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ct-easthaven-rep-member',
        jurisdictionKey: 'party:CT:town:101001:republican',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ct-easthaven-rep-chair',
        jurisdictionKey: 'party:CT:town:101001:republican',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ct-easthaven-dem-member',
        jurisdictionKey: 'party:CT:town:101001:democratic',
        officeTypeId: 'party-precinct-committee',
        seats: 1,
        label: null,
      },
      {
        slug: 'ct-easthaven-dem-chair',
        jurisdictionKey: 'party:CT:town:101001:democratic',
        officeTypeId: 'party-committee',
        seats: 1,
        label: null,
      },
    ];

    const records = new Map(
      offices.map((o) => {
        const unit = units.find((u) => u.source_key === o.jurisdictionKey);
        const title =
          o.officeTypeId === 'party-committee'
            ? `${unit?.name ?? ''} Chair`
            : o.officeTypeId === 'party-precinct-committee'
              ? `${unit?.name ?? ''} Member`
              : 'Abington town Select Board';
        return [
          o.slug,
          {
            title,
            placeholder: o.seats === 1,
            partisan: o.officeTypeId.startsWith('party-'),
          },
        ] as const;
      }),
    );

    const rawRows = [
      directoryRow({
        directory: 'ma-democratic-local-committee-chairs',
        unit: { state: 'MA', kind: null, name: 'Abington Democratic Committee', county: null },
        officeTitle: 'Democratic Town/Ward Committee Chair',
        seat: 'Abington',
        holder: holderName('Alice Example'),
        party: 'democratic',
        sourceUrl: 'https://www.massdems.org/townandwardcommittees',
        quote: 'Abington … Alice Example … Chair',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ma-democratic-local-committee-chairs',
        unit: { state: 'MA', kind: null, name: 'Barnstable Democratic Committee', county: null },
        officeTitle: 'Democratic Town/Ward Committee Co-Chair',
        seat: 'Barnstable',
        holder: holderName('Bob Cape'),
        party: 'democratic',
        sourceUrl: 'https://www.massdems.org/townandwardcommittees',
        quote: 'Barnstable … Bob Cape … Co-Chair',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ma-democratic-local-committee-chairs',
        unit: { state: 'MA', kind: null, name: 'Boston Democratic Committee', county: null },
        officeTitle: 'Democratic Town/Ward Committee Co-Chair',
        seat: 'Boston — Ward 1',
        holder: holderName('Carol Beacon'),
        party: 'democratic',
        sourceUrl: 'https://www.massdems.org/townandwardcommittees',
        quote: 'Boston … Carol Beacon … Ward 1 Co-Chair',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ma-republican-local-committee-chairs',
        unit: { state: 'MA', kind: null, name: 'Foxboro Republican Committee', county: null },
        officeTitle: 'Republican City/Town/Ward Committee Chair',
        seat: 'Foxboro',
        holder: holderName('David Fox'),
        party: 'republican',
        sourceUrl: 'https://massgop.com/our-party/rtc-chairs/',
        quote: 'Foxboro … David Fox … Chair',
        readOn: TODAY,
      }),
      // Genuine Amesbury Republican City Committee Chair (no ward) -> placed on city chair office.
      directoryRow({
        directory: 'ma-republican-local-committee-chairs',
        unit: {
          state: 'MA',
          kind: null,
          name: 'Amesbury Republican Committee',
          county: null,
        },
        officeTitle: 'Republican City/Town/Ward Committee Chair',
        seat: 'Amesbury',
        holder: holderName('Aaron Citychair'),
        party: 'republican',
        sourceUrl: 'https://massgop.com/our-party/rtc-chairs/',
        quote: 'Amesbury … Aaron Citychair … Chair',
        readOn: TODAY,
      }),
      // Ward committee chair for a city WITHOUT dedicated ward units -> MUST stay UNPLACED.
      directoryRow({
        directory: 'ma-republican-local-committee-chairs',
        unit: {
          state: 'MA',
          kind: null,
          name: 'Amesbury (Ward 1) Republican Committee',
          county: null,
        },
        officeTitle: 'Republican City/Town/Ward Committee Chair',
        seat: 'Amesbury (Ward 1)',
        holder: holderName('Eve Harbor'),
        party: 'republican',
        sourceUrl: 'https://massgop.com/our-party/rtc-chairs/',
        quote: 'Amesbury (Ward 1) … Eve Harbor … Chair',
        readOn: TODAY,
      }),
      // Fall River Democratic Ward 1 Chair (no ward unit) -> MUST stay UNPLACED, never land on city chair.
      directoryRow({
        directory: 'ma-democratic-local-committee-chairs',
        unit: {
          state: 'MA',
          kind: null,
          name: 'Fall River Democratic Committee',
          county: null,
        },
        officeTitle: 'Democratic Town/Ward Committee Chair',
        seat: 'Fall River — Ward 1',
        holder: holderName('Fiona River'),
        party: 'democratic',
        sourceUrl: 'https://www.massdems.org/townandwardcommittees',
        quote: 'Fall River … Fiona River … Ward 1 Chair',
        readOn: TODAY,
      }),
      // Brockton Republican Ward 3 Chair (no ward unit) -> MUST stay UNPLACED, never land on city chair.
      directoryRow({
        directory: 'ma-republican-local-committee-chairs',
        unit: {
          state: 'MA',
          kind: null,
          name: 'Brockton (Ward 3) Republican Committee',
          county: null,
        },
        officeTitle: 'Republican City/Town/Ward Committee Chair',
        seat: 'Brockton (Ward 3)',
        holder: holderName('George Brock'),
        party: 'republican',
        sourceUrl: 'https://massgop.com/our-party/rtc-chairs/',
        quote: 'Brockton (Ward 3) … George Brock … Chair',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ma-republican-local-committee-chairs',
        unit: {
          state: 'MA',
          kind: null,
          name: 'Boston (Ward 5) Republican Committee',
          county: null,
        },
        officeTitle: 'Republican City/Town/Ward Committee Chair',
        seat: 'Boston (Ward 5)',
        holder: holderName('Frank Backbay'),
        party: 'republican',
        sourceUrl: 'https://massgop.com/our-party/rtc-chairs/',
        quote: 'Boston (Ward 5) … Frank Backbay … Chair',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ct-republican-town-committee-chairs',
        unit: {
          state: 'CT',
          kind: null,
          name: 'East Haven Republican Town Committee',
          county: null,
        },
        officeTitle: 'Republican Town Committee Chair',
        seat: 'East Haven',
        holder: holderName('Grace Haven'),
        party: 'republican',
        sourceUrl: 'https://ct.gop/about-your-party/find-your-local-gop/',
        quote: 'East Haven … Grace Haven … Republican Town Committee Chair',
        readOn: TODAY,
      }),
      directoryRow({
        directory: 'ct-town-committee-certificates',
        unit: {
          state: 'CT',
          kind: null,
          name: 'East Haven Democratic Town Committee',
          county: null,
        },
        officeTitle: 'Town Committee Member',
        seat: 'District 1',
        holder: holderName('Henry Member'),
        party: 'democratic',
        termStart: '2026-03-09',
        termEnd: '2028-03-13',
        sourceUrl: 'https://www.easthaven-ct.gov/DocumentCenter/View/831/cert.pdf',
        quote:
          'East Haven … Democratic Town Committee … Certification of Party Endorsement … 2026-2028 … District 1 … Henry Member',
        readOn: TODAY,
      }),
    ];

    const holders = rawRows
      .map((r) => directoryHolderOf(r))
      .filter((h): h is NonNullable<typeof h> => h !== null);
    expect(holders).toHaveLength(rawRows.length);

    const placed = placeDirectoryRows({
      rows: holders,
      units,
      offices,
      records,
      checkedAt: CHECKED_AT,
      today: TODAY,
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ma-abington-dem-chair', 'Alice Example'],
      ['ma-barnstable-dem-chair', 'Bob Cape'],
      ['ma-boston-w01-dem-chair', 'Carol Beacon'],
      ['ma-foxborough-rep-chair', 'David Fox'],
      ['ma-amesbury-rep-chair', 'Aaron Citychair'],
      ['ma-boston-w05-rep-chair', 'Frank Backbay'],
      ['ct-easthaven-rep-chair', 'Grace Haven'],
      ['ct-easthaven-dem-member', 'Henry Member'],
    ]);
    // All 3 ward chairs without dedicated ward units (Amesbury Ward 1, Fall River Ward 1, Brockton Ward 3) stay unplaced.
    expect(placed.counts['unit_unmatched']).toBe(3);
    expect(placed.holdings.some((h) => h.name === 'Eve Harbor')).toBe(false);
    expect(placed.holdings.some((h) => h.name === 'Fiona River')).toBe(false);
    expect(placed.holdings.some((h) => h.name === 'George Brock')).toBe(false);
    expect(placed.holdings.some((h) => h.officeKey === 'ma-fall-river-dem-chair')).toBe(false);
    expect(placed.holdings.some((h) => h.officeKey === 'ma-brockton-rep-chair')).toBe(false);
    expect(placed.counts['office_not_body'] ?? 0).toBe(0);
    expect(placed.holdings.some((h) => h.officeKey === 'ma-abington-select-board')).toBe(false);
  });

  it('allows at most 1 regular chair (+ explicit named co-chairs) on a city committee chair office and rejects multiple regular chairs', () => {
    const cityChairSlug = 'ma-fall-river-democratic-city-committee-chair';
    const coChairSlug = 'ma-barnstable-democratic-town-committee-chair';
    const mixedChairSlug = 'ma-abington-democratic-town-committee-chair';

    const makeChairHolding = (officeKey: string, name: string, coChair: boolean) => {
      const [first = '', last = ''] = name.split(' ');
      return {
        kind: 'directory' as const,
        directory: 'ma-democratic-local-committee-chairs',
        ...(coChair ? { coChair: true as const } : {}),
        officeKey,
        name,
        first,
        middle: null,
        last,
        suffix: null,
        seatLabel: null,
        since: null,
        termEnd: null,
        website: null,
        proof: {
          source_url: 'https://www.massdems.org/townandwardcommittees',
          quote: `${name} … ${coChair ? 'Co-Chair' : 'Chair'}`,
          confidence: 'medium' as const,
          checked_at: CHECKED_AT,
        },
        sinceProof: null,
        termEndProof: null,
      };
    };

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        // 2 regular chairs on Fall River City Committee Chair -> MUST be rejected (0 seated).
        makeChairHolding(cityChairSlug, 'Alice First', false),
        makeChairHolding(cityChairSlug, 'Bob Second', false),
        // 2 explicit named co-chairs on Barnstable -> BOTH seated.
        makeChairHolding(coChairSlug, 'Carol Cochair', true),
        makeChairHolding(coChairSlug, 'Dana Cochair', true),
        // 1 chair + 1 explicit co-chair on Abington -> BOTH seated.
        makeChairHolding(mixedChairSlug, 'Elena Chair', false),
        makeChairHolding(mixedChairSlug, 'Frank Cochair', true),
      ],
      seats: new Map([
        [cityChairSlug, 1],
        [coChairSlug, 1],
        [mixedChairSlug, 1],
      ]),
      partyChairOffices: new Set([cityChairSlug, coChairSlug, mixedChairSlug]),
      derived: [],
    });

    expect(merged.officeholders.filter((h) => h.office_key === cityChairSlug)).toHaveLength(0);
    expect(merged.officeholders.filter((h) => h.office_key === coChairSlug)).toHaveLength(2);
    expect(merged.officeholders.filter((h) => h.office_key === mixedChairSlug)).toHaveLength(2);
  });

  it('seats >45 members on an unsized town/ward party committee while keeping the 45-seat cap on public boards and precinct offices', () => {
    expect(PLACEHOLDER_BODY_MAX_SEATS).toBe(45);

    const partySlug = 'ct-east-haven-democratic-town-committee-member';
    const precinctSlug = 'az-maricopa-county-democratic-precinct-committee';
    const publicSlug = 'ct-sample-city-council';

    const makeHolding = (officeKey: string, directory: string, idx: number) => ({
      kind: 'directory' as const,
      directory,
      officeKey,
      name: `Member${String(idx)} Sample${String(idx)}`,
      first: `Member${String(idx)}`,
      middle: null,
      last: `Sample${String(idx)}`,
      suffix: null,
      seatLabel: `District ${String((idx % 5) + 1)}`,
      since: '2026-03-09',
      termEnd: '2028-03-13',
      website: null,
      proof: {
        source_url: 'https://www.easthaven-ct.gov/DocumentCenter/View/831/cert.pdf',
        quote: `Member${String(idx)} Sample${String(idx)}`,
        confidence: 'medium' as const,
        checked_at: CHECKED_AT,
      },
      sinceProof: null,
      termEndProof: null,
    });

    // 71 East Haven Democratic Town Committee members (> 45) + 50 precinct members (> 45) + 46 public council names (> 45).
    const partyHoldings = Array.from({ length: 71 }, (_, i) =>
      makeHolding(partySlug, 'ct-town-committee-certificates', i + 1),
    );
    const precinctHoldings = Array.from({ length: 50 }, (_, i) =>
      makeHolding(precinctSlug, 'az-maricopa-precinct-committee', i + 1),
    );
    const publicHoldings = Array.from({ length: 46 }, (_, i) =>
      makeHolding(publicSlug, 'ct-sots-register', i + 1),
    );

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [...partyHoldings, ...precinctHoldings, ...publicHoldings],
      seats: new Map([
        [partySlug, 1],
        [precinctSlug, 1],
        [publicSlug, 1],
      ]),
      placeholderBodies: new Set([partySlug, precinctSlug, publicSlug]),
      placeholderPageBodies: new Set([publicSlug]),
      placeholderPartyBodies: new Set([partySlug, precinctSlug]),
      derived: [],
    });

    // All 71 town committee members are seated on the town committee placeholder body.
    expect(merged.officeholders.filter((h) => h.office_key === partySlug)).toHaveLength(71);
    // Precinct offices must NEVER bypass the 45-seat placeholder cap via Batch 12's town/ward pass.
    expect(merged.officeholders.filter((h) => h.office_key === precinctSlug)).toHaveLength(0);
    // The public board with 46 names (> PLACEHOLDER_BODY_MAX_SEATS = 45) stays rejected!
    expect(merged.officeholders.filter((h) => h.office_key === publicSlug)).toHaveLength(0);
  });
});
