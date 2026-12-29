import { describe, expect, it } from 'vitest';
import { BJurisdictionSchema, BOfficeSchema, redact } from '@citizenrun/shared';
import type { HolderRow } from '../../extract/stage6-files.ts';
import { officeRef } from '../../bundle/testing/rows.ts';
import {
  applyVerifiedBoardSizes,
  loadVerifiedBoardSizes,
  verifiedBoardSizesForState,
} from '../expand/board-sizes.ts';
import { mergeRosterHolders, rosterPageHoldings } from '../s09-local.ts';
import type { RosterHolding } from '../s09-local.ts';
import { overfullRosterHoldLogFields, splitLogOfficeSlug } from './overfull-hold.ts';
import { schoolBoardOffice } from './school-boards.ts';

function pageHolderRow(officeKey: string, name: string, url: string): HolderRow {
  return {
    name,
    office_key: officeKey,
    checked_at: '2026-12-26T12:00:00.000Z',
    unit_sha256: 'b'.repeat(64),
    quote: `${name} Board Member`,
    url,
    evidence_kind: 'page',
  };
}

function makeHolding(
  officeKey: string,
  kind: 'directory' | 'body_page' | 'roster_page',
  fullName: string,
  url: string,
  directory?: string,
): RosterHolding {
  const [first = fullName, last = 'Member'] = fullName.split(' ');
  return {
    kind,
    ...(directory === undefined ? {} : { directory }),
    officeKey,
    name: fullName,
    first,
    middle: null,
    last,
    suffix: null,
    seatLabel: null,
    since: null,
    termEnd: null,
    proof: {
      source_url: url,
      quote: `${fullName} — Member`,
      confidence: 'medium',
      checked_at: '2026-12-26T12:00:00.000Z',
    },
    sinceProof: null,
    termEndProof: null,
    website: null,
  };
}

describe('overfull roster list holds', () => {
  it('holds all names from an overfull stage-6 roster page and emits one zero-PII diagnostic line', () => {
    const slug = 'ca-fixture-unified-school-district-governing-board-member';
    const ref = officeRef(slug, {
      jurisdiction_kind: 'school_district',
      jurisdiction_key: 'census:178377',
      district_key: 'tiger:unsd:0638010',
      office_type_id: 'school-board',
      seats: 5,
      body_size: 5,
    });
    const sixNames = [
      'Avery Quill',
      'Blake Marrow',
      'Casey Birch',
      'Dana Elm',
      'Emery Pine',
      'Finley Oak',
    ];
    const url = 'https://www.fixture-schools.example.gov/board';

    const extracted = rosterPageHoldings(
      sixNames.map((n) => pageHolderRow(slug, n, url)),
      new Map([[slug, ref]]),
    );

    // Overfull list is held rather than seated or silently discarded.
    expect(extracted.holdings).toEqual([]);
    expect(extracted.listed).toHaveLength(6);
    expect(extracted.listed.map((r) => r.name).sort()).toEqual([...sixNames].sort());
    expect(
      extracted.listed.every(
        (r) =>
          r.office_key === slug &&
          r.unit_key === 'census:178377' &&
          r.reason === 'over_seats' &&
          r.source === 'roster_page',
      ),
    ).toBe(true);
    expect(extracted.counts['roster_page_ambiguous']).toBe(6);
    expect(extracted.counts['roster_page_overfull_held']).toBe(1);
    // Exactly one diagnostic line per overfull office, containing no personal names or URLs.
    expect(extracted.overfullHolds).toHaveLength(1);
    expect(extracted.overfullHolds[0]).toEqual({
      officeKey: slug,
      seats: 5,
      listedCount: 6,
      heldCount: 6,
      stage: 'roster_page',
      sourceKinds: ['roster_page'],
      line: `overfull_roster_hold office=${slug} seats=5 listed=6 held=6 stage=roster_page sources=roster_page`,
    });
    expect(extracted.overfullHolds[0]?.line).not.toMatch(/Quill|Marrow|https:/u);
  });

  it('holds all names from an overfull directory or page list during merge and emits one diagnostic line', () => {
    const slug = 'ia-fixture-community-school-district-board-of-directors';
    const sixNames = [
      'Avery Quill',
      'Blake Marrow',
      'Casey Birch',
      'Dana Elm',
      'Emery Pine',
      'Finley Oak',
    ];
    const url = 'https://electionresults.iowa.gov/IA/';

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 5]]),
      holdings: sixNames.map((n) =>
        makeHolding(slug, 'directory', n, url, 'ia-clarity-school-boards'),
      ),
      derived: [],
    });

    expect(merged.officeholders).toEqual([]);
    expect(merged.listed).toHaveLength(6);
    expect(merged.listed.map((r) => r.name).sort()).toEqual([...sixNames].sort());
    expect(merged.counts['roster_over_seats']).toBe(6);
    expect(merged.counts['roster_over_seats_held_offices']).toBe(1);
    expect(merged.overfullHolds).toHaveLength(1);
    expect(merged.overfullHolds[0]).toEqual({
      officeKey: slug,
      seats: 5,
      listedCount: 6,
      heldCount: 6,
      stage: 'roster_merge',
      sourceKinds: ['directory'],
      line: `overfull_roster_hold office=${slug} seats=5 listed=6 held=6 stage=roster_merge sources=directory`,
    });
  });

  it('seats all seven members cleanly once verified school board sizes replace IA, MN, and CA template defaults', async () => {
    const file = await loadVerifiedBoardSizes();
    const sevenNames = [
      'Avery Quill',
      'Blake Marrow',
      'Casey Birch',
      'Dana Elm',
      'Emery Pine',
      'Finley Oak',
      'Glenn Cedar',
    ];

    const cases = [
      {
        state: 'IA',
        unitKey: 'census:194883',
        unitName: 'Bettendorf Community School District',
        districtKey: 'tiger:unsd:1904950',
        slug: 'ia-bettendorf-community-school-district-board-of-directors',
        title: 'Bettendorf Community School District Board of Directors',
        defaultSeats: 5,
        directory: 'ia-clarity-school-boards',
        url: 'https://electionresults.iowa.gov/IA/',
      },
      {
        state: 'MN',
        unitKey: 'census:202038',
        unitName: 'Aitkin Public School District',
        districtKey: 'tiger:unsd:2702760',
        slug: 'mn-aitkin-public-school-district-school-board',
        title: 'Aitkin Public School District School Board',
        defaultSeats: 6,
        directory: 'mn-sos-school-boards',
        url: 'https://electionresultsfiles.sos.mn.gov/20261103/sdrace.txt',
      },
      {
        state: 'CA',
        unitKey: 'census:178377',
        unitName: 'Stockton Unified School District',
        districtKey: 'tiger:unsd:0638010',
        slug: 'ca-stockton-unified-school-district-governing-board-member',
        title: 'Stockton Unified School District Governing Board Member',
        defaultSeats: 5,
        directory: 'ca-ceda-school-boards',
        url: 'https://elections.cdn.sos.ca.gov/county-city-school-district-election-results/2024/school-district.pdf',
      },
    ] as const;

    for (const tc of cases) {
      const unit = BJurisdictionSchema.parse({
        source_key: tc.unitKey,
        state: tc.state,
        kind: 'school_district',
        name: tc.unitName,
        parent_key: null,
        census_id: tc.unitKey.slice('census:'.length),
        census_active: true,
        timezone: 'America/Chicago',
        website: 'https://fixture.example.gov/',
        population: null,
        budget_cents: null,
        budget_year: null,
        label_lng: -93.0,
        label_lat: 42.0,
        field_meta: {},
      });
      const office = BOfficeSchema.parse({
        source_key: tc.slug,
        slug: tc.slug,
        jurisdiction_key: tc.unitKey,
        district_key: tc.districtKey,
        office_type_id: 'school-board',
        title: tc.title,
        placeholder: false,
        seats: tc.defaultSeats,
        body_size: tc.defaultSeats,
        seats_up_next: null,
        vacant_seats_up_next: null,
        term_years: 4,
        term_limit_terms: null,
        partisan: false,
        party_selection: null,
        electorate: null,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_change_note: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: null,
        field_meta: {},
      });
      const ref = officeRef(tc.slug, {
        jurisdiction_kind: 'school_district',
        jurisdiction_key: tc.unitKey,
        district_key: tc.districtKey,
        office_type_id: 'school-board',
        template_key: 'school-board',
        seats: tc.defaultSeats,
        body_size: tc.defaultSeats,
        template_seats: tc.defaultSeats,
      });

      const sized = applyVerifiedBoardSizes({
        data: verifiedBoardSizesForState(file, tc.state),
        checkedAt: '2026-12-27T00:00:00.000Z',
        today: '2026-12-27',
        offices: [office],
        officeRefs: [ref],
        officePowers: [],
      });
      expect(sized.sized, tc.slug).toBe(1);
      const updatedOffice = sized.offices[0];
      const updatedRef = sized.officeRefs[0];
      expect(updatedOffice?.seats, tc.slug).toBe(7);
      expect(updatedRef?.seats, tc.slug).toBe(7);
      expect(updatedRef?.template_seats, tc.slug).toBe(7);
      // Whole-board school matcher accepts the upgraded 7-seat board.
      expect(
        updatedRef && schoolBoardOffice(tc.state, updatedRef, updatedOffice, unit),
        tc.slug,
      ).toBe(true);

      // Merging all 7 names seats every member cleanly with 0 holds and 0 over_seats.
      const merged = mergeRosterHolders({
        people: [],
        officeholders: [],
        seats: new Map([[tc.slug, updatedOffice?.seats ?? 0]]),
        holdings: sevenNames.map((n) => makeHolding(tc.slug, 'directory', n, tc.url, tc.directory)),
        derived: [],
      });
      expect(merged.officeholders, tc.slug).toHaveLength(7);
      expect(merged.counts['roster_over_seats'], tc.slug).toBe(0);
      expect(merged.overfullHolds, tc.slug).toEqual([]);
    }
  });

  it('splits long overfull office slugs into parts so structured log redaction never hides them as [opaque]', () => {
    const longSlug =
      'ct-fixture-regional-consolidated-school-district-governing-board-of-education-member';
    expect(longSlug.length).toBeGreaterThan(40);
    const parts = splitLogOfficeSlug(longSlug);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    expect(parts.every((part) => part.length <= 36)).toBe(true);
    expect(parts.join('')).toBe(longSlug);

    const logPayload = overfullRosterHoldLogFields('CT', {
      officeKey: longSlug,
      seats: 5,
      listedCount: 6,
      heldCount: 6,
      stage: 'roster_page',
      sourceKinds: ['roster_page'],
      line: `overfull_roster_hold office=${longSlug} seats=5 listed=6 held=6 stage=roster_page sources=roster_page`,
    });
    const redacted = redact(logPayload) as Record<string, unknown>;
    expect(JSON.stringify(redacted)).not.toContain('[opaque]');
    expect(redacted['office_parts']).toEqual(parts);
    expect((redacted['office_parts'] as string[]).join('')).toBe(longSlug);
    expect(String(redacted['line'])).toContain('ct-fixture-regional');
    expect(String(redacted['line'])).toContain('-education-member');
  });
});
