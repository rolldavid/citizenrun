import type { BJurisdiction, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { officeRef as makeOfficeRef } from '../../bundle/testing/rows.ts';
import type { HolderRow } from '../../extract/stage6-files.ts';
import { directoryHolderOf, placeDirectoryRows, rosterPageHoldings } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { BodyOffice } from './bodies.ts';
import {
  buildSlugIdentityIndex,
  buildWinnerSeatIndex,
  officeSeatDisplayLabel,
  parseSlugRegistryIdentity,
  remapLostOfficeRow,
  wardFromWinner,
} from './lost-office-remap.ts';

function officeRef(
  slug: string,
  overrides: Partial<OfficeRefRow> & {
    readonly identity: string;
    readonly jurisdiction_key: string;
    readonly district_key: string;
    readonly office_type_id: string;
  },
): OfficeRefRow {
  return makeOfficeRef(slug, {
    origin: 's04-expand',
    template_key: null,
    jurisdiction_kind: 'county',
    county_geoid: '37119',
    party: null,
    party_selection: null,
    partisan: true,
    seats: 1,
    body_size: 7,
    term_years: 4,
    term_start: null,
    schedule: null,
    track_set: null,
    stagger_group: null,
    ...overrides,
  });
}

function certifiedResult(
  officeKey: string,
  winners: readonly string[],
  overrides: Partial<BResult> = {},
): BResult {
  return {
    source_key: `res:${officeKey}:${overrides.election_date ?? '2024-11-05'}`,
    office_key: officeKey,
    election_key: null,
    election_date: '2024-11-05',
    kind: 'general',
    party: null,
    turnout_class: 'presidential_general',
    total_votes: 10000,
    winner_votes: 6000,
    margin_votes: 2000,
    contested: true,
    yes_votes: null,
    no_votes: null,
    retained: null,
    candidates: winners.map((name) => ({ name, party: null, votes: 6000, winner: true })),
    certified: true,
    source_url: 'https://s3.amazonaws.com/dl.ncsbe.gov/ENRS/2024_11_05/results_pct_20241105.zip',
    checked_at: '2026-12-26T00:00:00.000Z',
    takes_office_on: null,
    takes_office_basis: null,
    ...overrides,
  };
}

function holderRow(officeKey: string, name: string, overrides: Partial<HolderRow> = {}): HolderRow {
  return {
    office_key: officeKey,
    name,
    unit_sha256: 'a'.repeat(64),
    url: 'https://www.mecknc.gov/bocc',
    quote: `${name} Commissioner`,
    evidence_kind: 'page',
    checked_at: '2026-12-20T12:00:00.000Z',
    ...overrides,
  };
}

describe('parseSlugRegistryIdentity and buildSlugIdentityIndex', () => {
  it('parses contest, placeholder, and template identities and flags conflicting duplicates as ambiguous', () => {
    expect(
      parseSlugRegistryIdentity('contest:NC|census:370119|county-commission|district-04'),
    ).toEqual({
      unitKey: 'census:370119',
      officeTypeId: 'county-commission',
      templateKey: null,
      isPlaceholder: false,
      seatLabel: 'district-04',
    });
    expect(parseSlugRegistryIdentity('census:370119|placeholder|tiger:county:37119')).toEqual({
      unitKey: 'census:370119',
      officeTypeId: null,
      templateKey: null,
      isPlaceholder: true,
      seatLabel: null,
    });
    expect(
      parseSlugRegistryIdentity('census:370201|city-council|parent_fallback:census:370201:ward-02'),
    ).toEqual({
      unitKey: 'census:370201',
      officeTypeId: 'city-council',
      templateKey: 'city-council',
      isPlaceholder: false,
      seatLabel: 'ward-02',
    });

    const registry = new Map<string, string>([
      ['contest:NC|census:370119|county-commission|district-04', 'nc-meck-dist-04'],
      ['contest:NC|census:370119|county-commission|district-4', 'nc-meck-dist-04'],
      ['census:370001|placeholder|tiger:place:3700001', 'nc-colliding-slug'],
      ['census:370002|placeholder|tiger:place:3700002', 'nc-colliding-slug'],
    ]);
    const index = buildSlugIdentityIndex(registry);
    expect(index.get('nc-meck-dist-04')).toMatchObject({
      unitKey: 'census:370119',
      officeTypeId: 'county-commission',
    });
    expect(index.get('nc-colliding-slug')).toBe('ambiguous');
  });
});

describe('remapLostOfficeRow and wardFromWinner', () => {
  const meckUnit = 'census:370119';
  const wakeUnit = 'census:370183';
  const meckD1 = officeRef('nc-mecklenburg-county-board-of-commissioners-district-1', {
    identity: 'contest:NC|census:370119|county-commission|district-1',
    jurisdiction_key: meckUnit,
    district_key: 'parent_fallback:census:370119:district-1',
    office_type_id: 'county-commission',
  });
  const meckD4 = officeRef('nc-mecklenburg-county-board-of-commissioners-district-4', {
    identity: 'contest:NC|census:370119|county-commission|district-4',
    jurisdiction_key: meckUnit,
    district_key: 'parent_fallback:census:370119:district-4',
    office_type_id: 'county-commission',
  });
  const meckD10 = officeRef('nc-mecklenburg-county-board-of-commissioners-district-10', {
    identity: 'contest:NC|census:370119|county-commission|district-10',
    jurisdiction_key: meckUnit,
    district_key: 'parent_fallback:census:370119:district-10',
    office_type_id: 'county-commission',
  });
  const meckWard4 = officeRef('nc-mecklenburg-county-board-of-commissioners-ward-4', {
    identity: 'contest:NC|census:370119|county-commission|ward-4',
    jurisdiction_key: meckUnit,
    district_key: 'parent_fallback:census:370119:ward-4',
    office_type_id: 'county-commission',
  });
  const meckAtLarge = officeRef('nc-mecklenburg-county-board-of-commissioners-at-large', {
    identity: 'contest:NC|census:370119|county-commission|all',
    jurisdiction_key: meckUnit,
    district_key: 'tiger:county:37119',
    office_type_id: 'county-commission',
    seats: 3,
  });
  const wakeD4 = officeRef('nc-wake-county-board-of-commissioners-district-4', {
    identity: 'contest:NC|census:370183|county-commission|district-4',
    jurisdiction_key: wakeUnit,
    district_key: 'parent_fallback:census:370183:district-4',
    office_type_id: 'county-commission',
    county_geoid: '37183',
  });

  const allRefs = [meckD1, meckD4, meckD10, meckWard4, meckAtLarge, wakeD4];
  const refs = new Map(allRefs.map((r) => [r.slug, r]));
  const refsByUnit = new Map<string, OfficeRefRow[]>([
    [meckUnit, [meckD1, meckD4, meckD10, meckWard4, meckAtLarge]],
    [wakeUnit, [wakeD4]],
  ]);

  const slugRegistry = new Map<string, string>([
    ['census:370119|placeholder|tiger:county:37119', 'nc-mecklenburg-county-board-old'],
    [
      'contest:NC|census:370119|county-commission|district-04',
      'nc-mecklenburg-county-board-of-commissioners-district-04',
    ],
  ]);
  const slugIndex = buildSlugIdentityIndex(slugRegistry);

  const winnerSeats = buildWinnerSeatIndex(
    [
      certifiedResult(meckD1.slug, ['Avery Quill']),
      certifiedResult(meckD4.slug, ['Blake Marrow', 'John Smith Sr.']),
      // Re-elected to same seat across two cycles: still unique (1 distinct office).
      certifiedResult(meckD4.slug, ['Blake Marrow'], { election_date: '2020-11-03' }),
      // Won two distinct seats across cycles: must be refused as ambiguous.
      certifiedResult(meckD1.slug, ['Casey Multi'], { election_date: '2020-11-03' }),
      certifiedResult(meckAtLarge.slug, ['Casey Multi'], { election_date: '2024-11-05' }),
      // Primary-only win must NOT assign a ward.
      certifiedResult(meckD10.slug, ['Dana Primary'], { kind: 'primary' }),
      // Uncertified win must NOT assign a ward.
      certifiedResult(meckD10.slug, ['Emery Uncert'], { certified: false }),
      // Winner in a different county (Wake) must NEVER leak into Mecklenburg.
      certifiedResult(wakeD4.slug, ['Finley Wake']),
    ],
    refs,
    slugIndex,
  );

  it('remaps a retired padded slug (`district-04`) to its folded current seat (`district-4`) without crossing Ward 4 or District 10', () => {
    const remapped = remapLostOfficeRow({
      row: holderRow('nc-mecklenburg-county-board-of-commissioners-district-04', 'Blake Marrow'),
      slugIndex,
      refs,
      refsByUnit,
      winnerSeats,
    });
    expect(remapped).toEqual({
      ref: meckD4,
      seatLabel: 'District 4',
      viaWinnerWard: false,
    });
  });

  it('remaps a retired whole-body placeholder to a split board using printed seat_label with leading-zero folding', () => {
    const d4 = remapLostOfficeRow({
      row: holderRow('nc-mecklenburg-county-board-old', 'Morgan Seated', {
        seat_label: 'District 04',
      }),
      slugIndex,
      refs,
      refsByUnit,
      winnerSeats,
    });
    expect(d4).toEqual({
      ref: meckD4,
      seatLabel: 'District 04',
      viaWinnerWard: false,
    });

    const w4 = remapLostOfficeRow({
      row: holderRow('nc-mecklenburg-county-board-old', 'Morgan Ward', {
        seat_label: 'Ward 04',
      }),
      slugIndex,
      refs,
      refsByUnit,
      winnerSeats,
    });
    expect(w4?.ref.slug).toBe(meckWard4.slug);

    const d10 = remapLostOfficeRow({
      row: holderRow('nc-mecklenburg-county-board-old', 'Morgan Ten', {
        seat_label: 'District 10',
      }),
      slugIndex,
      refs,
      refsByUnit,
      winnerSeats,
    });
    expect(d10?.ref.slug).toBe(meckD10.slug);
  });

  it('recovers the ward from certified winners when a remapped row has no seat_label, and refuses ambiguous, appointed, cross-county, primary, and suffix-mismatched names', () => {
    const uniqueWinner = remapLostOfficeRow({
      row: holderRow('nc-mecklenburg-county-board-old', 'Blake A. Marrow'),
      slugIndex,
      refs,
      refsByUnit,
      winnerSeats,
    });
    expect(uniqueWinner).toEqual({
      ref: meckD4,
      seatLabel: 'District 4',
      viaWinnerWard: true,
    });

    // Appointed successor (no certified win) stays unplaced.
    expect(
      remapLostOfficeRow({
        row: holderRow('nc-mecklenburg-county-board-old', 'Harper Appointed'),
        slugIndex,
        refs,
        refsByUnit,
        winnerSeats,
      }),
    ).toBeNull();

    // Person who won two distinct offices on the same board is refused.
    expect(
      remapLostOfficeRow({
        row: holderRow('nc-mecklenburg-county-board-old', 'Casey Multi'),
        slugIndex,
        refs,
        refsByUnit,
        winnerSeats,
      }),
    ).toBeNull();

    // Primary-only and uncertified winners are refused.
    expect(
      remapLostOfficeRow({
        row: holderRow('nc-mecklenburg-county-board-old', 'Dana Primary'),
        slugIndex,
        refs,
        refsByUnit,
        winnerSeats,
      }),
    ).toBeNull();
    expect(
      remapLostOfficeRow({
        row: holderRow('nc-mecklenburg-county-board-old', 'Emery Uncert'),
        slugIndex,
        refs,
        refsByUnit,
        winnerSeats,
      }),
    ).toBeNull();

    // Winner in another county (Wake) is never matched into Mecklenburg.
    expect(
      remapLostOfficeRow({
        row: holderRow('nc-mecklenburg-county-board-old', 'Finley Wake'),
        slugIndex,
        refs,
        refsByUnit,
        winnerSeats,
      }),
    ).toBeNull();

    // Generational suffix mismatch (Jr. vs Sr.) is refused.
    expect(
      wardFromWinner({
        name: 'John Smith Jr.',
        offices: [meckD1, meckD4].map((r) => ({
          slug: r.slug,
          jurisdictionKey: r.jurisdiction_key,
          districtKey: r.district_key,
        })),
        winnerSeats,
      }),
    ).toBeNull();
    expect(
      wardFromWinner({
        name: 'John Smith Sr.',
        offices: [meckD1, meckD4].map((r) => ({
          slug: r.slug,
          jurisdictionKey: r.jurisdiction_key,
          districtKey: r.district_key,
        })),
        winnerSeats,
      }),
    ).toEqual({ slug: meckD4.slug, seatLabel: 'District 4' });
  });

  it('formats district keys cleanly for display', () => {
    expect(
      officeSeatDisplayLabel({
        jurisdictionKey: meckUnit,
        districtKey: 'parent_fallback:census:370119:district-04',
      }),
    ).toBe('District 4');
    expect(
      officeSeatDisplayLabel({
        jurisdictionKey: 'census:370201',
        districtKey: 'ward:3722920:at-large-ward-01',
      }),
    ).toBe('At-Large Ward 1');
    expect(
      officeSeatDisplayLabel({
        jurisdictionKey: meckUnit,
        districtKey: 'tiger:county:37119',
      }),
    ).toBeNull();
  });

  it('integrates with rosterPageHoldings to remap retired keys and split skip counters', () => {
    const stateSlug = 'nc-governor';
    const refsWithState = new Map<string, OfficeRefRow>([
      ...refs,
      [
        stateSlug,
        officeRef(stateSlug, {
          identity: 'state:NC|governor|state:NC',
          origin: 's02-known',
          jurisdiction_kind: 'state',
          jurisdiction_key: 'state:NC',
          district_key: 'state:NC',
          office_type_id: 'governor',
          seats: 1,
          body_size: null,
        }),
      ],
    ]);
    const out = rosterPageHoldings(
      [
        // Retired placeholder + certified winner -> remapped to District 1 with ward label.
        holderRow('nc-mecklenburg-county-board-old', 'Avery Quill'),
        // Retired padded slug -> remapped to District 4.
        holderRow('nc-mecklenburg-county-board-of-commissioners-district-04', 'Blake Marrow'),
        // Unknown retired slug -> office_gone.
        holderRow('nc-unknown-retired-slug', 'Casey Gone'),
        // State / non-s04-expand ref -> other_origin.
        holderRow(stateSlug, 'Dana Governor'),
        // Scanned evidence -> scan.
        holderRow(meckD4.slug, 'Emery Scanned', { evidence_kind: 'scanned' }),
      ],
      refsWithState,
      undefined,
      { slugRegistry, winnerSeats },
    );
    expect(out.holdings.map((h) => [h.officeKey, h.name, h.seatLabel]).sort()).toEqual([
      [meckD1.slug, 'Avery Quill', 'District 1'],
      [meckD4.slug, 'Blake Marrow', 'District 4'],
    ]);
    expect(out.counts).toMatchObject({
      roster_page_remapped: 2,
      roster_page_remapped_winner_ward: 1,
      roster_page_skipped: 3,
      roster_page_skipped_office_gone: 1,
      roster_page_skipped_other_origin: 1,
      roster_page_skipped_scan: 1,
    });
  });

  it('integrates with placeDirectoryRows to place unlabelled county commissioners by certified winner ward', () => {
    const units: readonly BJurisdiction[] = [
      {
        source_key: meckUnit,
        kind: 'county',
        name: 'Mecklenburg County',
        state: 'NC',
        census_id: '370119',
        parent_key: null,
        population: null,
        website: null,
        timezone: null,
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
    ];
    const offices: readonly BodyOffice[] = [
      {
        slug: meckD1.slug,
        jurisdictionKey: meckUnit,
        officeTypeId: 'county-commission',
        title: 'Mecklenburg County Board of Commissioners, District 1',
        label: 'District 1',
        seats: 1,
      },
      {
        slug: meckD4.slug,
        jurisdictionKey: meckUnit,
        officeTypeId: 'county-commission',
        title: 'Mecklenburg County Board of Commissioners, District 4',
        label: 'District 4',
        seats: 1,
      },
    ];
    const records = new Map([
      [
        meckD1.slug,
        {
          title: 'Mecklenburg County Board of Commissioners, District 1',
          placeholder: false,
          district_key: meckD1.district_key,
        },
      ],
      [
        meckD4.slug,
        {
          title: 'Mecklenburg County Board of Commissioners, District 4',
          placeholder: false,
          district_key: meckD4.district_key,
        },
      ],
    ]);
    const makeRow = (full: string, first: string, last: string) => {
      const h = directoryHolderOf({
        directory: 'nc-ncacc-commissioners',
        unit: { state: 'NC', name: 'Mecklenburg County', kind: 'county', county: null },
        bodyName: 'Board of Commissioners',
        officeTitle: 'Commissioner',
        seat: null,
        holder: { full, first, middle: null, last, suffix: null, nickname: null },
        role: null,
        party: null,
        termStart: null,
        termEnd: null,
        termYears: null,
        staggered: null,
        selection: null,
        electionMonth: null,
        electionYears: [],
        seatsByYear: null,
        electionMethod: null,
        electedFrom: null,
        formOfGovernment: null,
        bodySize: null,
        meetingSchedule: null,
        bodyPage: null,
        officePage: null,
        unitSite: null,
        asOf: null,
        sourceUrl: 'https://www.ncacc.org/counties/mecklenburg',
        quote: `${full}, Commissioner`,
        readOn: '2026-12-23',
      });
      if (h === null) throw new Error('expected valid directory holder');
      return h;
    };
    const placed = placeDirectoryRows({
      rows: [
        makeRow('Blake Marrow', 'Blake', 'Marrow'),
        makeRow('Harper Appointed', 'Harper', 'Appointed'),
      ],
      units,
      offices,
      records,
      winnerSeats,
      checkedAt: '2026-12-23T10:00:00.000Z',
      today: '2026-12-23',
    });
    expect(placed.holdings).toHaveLength(1);
    expect(placed.holdings[0]).toMatchObject({
      officeKey: meckD4.slug,
      name: 'Blake Marrow',
      seatLabel: 'District 4',
    });
    expect(placed.counts['winner_ward_placed']).toBe(1);
    expect(placed.listed.map((l) => [l.name, l.reason])).toEqual([
      ['Harper Appointed', 'seat_unknown'],
    ]);
  });
});
