import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  holder as makeOfficeholder,
  office as makeOffice,
  officeRef as makeOfficeRef,
  person as makePerson,
} from '../../bundle/testing/rows.ts';
import { readYamlFile } from '../../lib/yaml.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { repoRoot } from '../shared/repo.ts';
import { resolveTermStarts } from '../s10-derive.ts';
import { deriveHolders } from './holders.ts';
import { result as makeResult } from './zz-derive.fixtures.ts';

describe('North Carolina Dec 7 county officers and Jan 1 district attorneys handover', () => {
  it('loads cited Dec 7 county-officer and Jan 1 district-attorney term_start rules from data/templates/nc.yaml and replaces stale outgoing holders', async () => {
    const template = await readYamlFile(
      join(repoRoot(), 'data', 'templates', 'nc.yaml'),
      StateTemplateSchema,
    );

    const daEntries = template.statewide.filter((entry) =>
      entry.key.startsWith('district-attorney-prosecutorial-district-'),
    );
    expect(daEntries.length).toBe(43);
    expect(
      daEntries.some((entry) => entry.key === 'district-attorney-prosecutorial-district-19'),
    ).toBe(true);
    for (const entry of daEntries) {
      expect(entry.term_start).not.toBeNull();
      if (entry.term_start === null) continue;
      expect(termStartDate(entry.term_start.value, 2026, { electionDate: '2026-11-03' })).toBe(
        '2027-01-01',
      );
    }

    const clerkOffice = makeOffice('nc-durham-county-clerk-of-superior-court', {
      title: 'Durham County Clerk of Superior Court',
      office_type_id: 'county-row-other',
      jurisdiction_key: 'census:171094',
      district_key: 'tiger:county:37063',
      seats: 1,
      term_years: 4,
      partisan: true,
    });
    const clerkRef = makeOfficeRef(clerkOffice.slug, {
      template_key: 'clerk-of-superior-court',
      office_type_id: 'county-row-other',
      jurisdiction_key: 'census:171094',
      jurisdiction_kind: 'county',
      district_key: clerkOffice.district_key,
      seats: 1,
      term_years: 4,
      partisan: true,
    });

    const daOffice = makeOffice('nc-district-attorney-prosecutorial-district-10', {
      title: 'District Attorney, Prosecutorial District 10',
      office_type_id: 'district-attorney',
      jurisdiction_key: 'state:NC',
      district_key: 'county_union:NC:district-court-district-10',
      seats: 1,
      term_years: 4,
      partisan: true,
    });
    const daRef = makeOfficeRef(daOffice.slug, {
      template_key: 'district-attorney-prosecutorial-district-10',
      office_type_id: 'district-attorney',
      jurisdiction_key: 'state:NC',
      jurisdiction_kind: 'state',
      district_key: daOffice.district_key,
      seats: 1,
      term_years: 4,
      partisan: true,
    });

    const termStarts = resolveTermStarts([clerkOffice, daOffice], [clerkRef, daRef], template);
    const clerkStart = termStarts.get(clerkOffice.slug);
    const daStart = termStarts.get(daOffice.slug);
    expect(clerkStart).toBeDefined();
    expect(daStart).toBeDefined();
    if (clerkStart === undefined || daStart === undefined) return;
    expect(termStartDate(clerkStart, 2026, { electionDate: '2026-11-03' })).toBe('2026-12-07');
    expect(termStartDate(daStart, 2026, { electionDate: '2026-11-03' })).toBe('2027-01-01');

    const outgoingClerk = makePerson('roster:nc-durham-county-clerk-of-superior-court:outgoing', {
      name: 'Outgoing Clerk',
      first_name: 'Outgoing',
      last_name: 'Clerk',
    });
    const outgoingDa = makePerson(
      'roster:nc-district-attorney-prosecutorial-district-10:outgoing',
      {
        name: 'Outgoing Prosecutor',
        first_name: 'Outgoing',
        last_name: 'Prosecutor',
      },
    );

    const staleHolders = [
      makeOfficeholder(clerkOffice.slug, outgoingClerk.source_key, {
        since: '2022-12-05',
        field_meta: {
          person: {
            source_url: 'https://www.nccourts.gov/',
            quote: 'Outgoing Clerk',
            confidence: 'medium',
            checked_at: '2026-11-20T00:00:00Z',
          },
        },
      }),
      makeOfficeholder(daOffice.slug, outgoingDa.source_key, {
        since: '2023-01-01',
        field_meta: {
          person: {
            source_url: 'https://www.ncdistrictattorney.org/citizens/find-your-da/',
            quote: 'Outgoing Prosecutor',
            confidence: 'medium',
            checked_at: '2026-12-20T00:00:00Z',
          },
        },
      }),
    ];

    const results = [
      makeResult(clerkOffice.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [
          { name: 'Incoming Clerk', party: 'democratic', votes: 80000, winner: true },
          { name: 'Outgoing Clerk', party: 'republican', votes: 60000, winner: false },
        ],
      }),
      makeResult(daOffice.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [
          { name: 'Incoming Prosecutor', party: 'democratic', votes: 190000, winner: true },
          { name: 'Outgoing Prosecutor', party: 'republican', votes: 150000, winner: false },
        ],
      }),
    ];

    const people = new Map([
      [outgoingClerk.source_key, outgoingClerk],
      [outgoingDa.source_key, outgoingDa],
    ]);

    // On Dec 28, 2026: Clerk of Superior Court has taken office (Dec 7), replacing outgoing holder;
    // District Attorney is elect pending Jan 1, 2027.
    const dec28 = deriveHolders({
      today: '2026-12-28',
      state: 'NC',
      offices: [clerkOffice, daOffice],
      termStarts,
      results,
      resultsCheckedAt: '2026-12-01T00:00:00Z',
      datasetOf: () => 'nc-enrs',
      holders: staleHolders,
      people,
    });
    expect(dec28.officeholders.map((h) => [h.office_key, h.since, h.term_end])).toEqual([
      [clerkOffice.slug, '2026-12-07', '2030-12-02'],
    ]);
    expect(dec28.people.map((p) => p.name)).toEqual(['Incoming Clerk']);
    expect(dec28.elects.map((e) => [e.office_key, e.name, e.takes_office_on])).toEqual([
      [daOffice.slug, 'Incoming Prosecutor', '2027-01-01'],
    ]);

    // On Jan 1, 2027: District Attorney also takes office and replaces the pre-Jan-1 holder.
    const jan1 = deriveHolders({
      today: '2027-01-01',
      state: 'NC',
      offices: [clerkOffice, daOffice],
      termStarts,
      results,
      resultsCheckedAt: '2026-12-01T00:00:00Z',
      datasetOf: () => 'nc-enrs',
      holders: staleHolders,
      people,
    });
    expect(jan1.officeholders.map((h) => [h.office_key, h.since, h.term_end])).toEqual([
      [daOffice.slug, '2027-01-01', '2031-01-01'],
      [clerkOffice.slug, '2026-12-07', '2030-12-02'],
    ]);
    expect(jan1.people.map((p) => p.name)).toEqual(['Incoming Prosecutor', 'Incoming Clerk']);
  });

  it('applies first Monday in December to county boards and December windows to cities and schools without printing exact dates for windows', async () => {
    const template = await readYamlFile(
      join(repoRoot(), 'data', 'templates', 'nc.yaml'),
      StateTemplateSchema,
    );

    const countyBoard = makeOffice('nc-pitt-county-board-of-commissioners', {
      title: 'Pitt County Board of Commissioners',
      office_type_id: 'county-commission',
      jurisdiction_key: 'census:171111',
      district_key: 'tiger:county:37147',
      seats: 1,
      term_years: 4,
      partisan: true,
    });
    const countyBoardRef = makeOfficeRef(countyBoard.slug, {
      template_key: 'county-board-of-commissioners',
      office_type_id: 'county-commission',
      jurisdiction_key: 'census:171111',
      jurisdiction_kind: 'county',
      district_key: countyBoard.district_key,
      seats: 1,
      term_years: 4,
      partisan: true,
    });

    const townCouncil = makeOffice('nc-aberdeen-town-board-of-commissioners', {
      title: 'Aberdeen Board of Commissioners',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:110001',
      district_key: 'tiger:place:3700160',
      seats: 1,
      term_years: 4,
      partisan: false,
    });
    const townCouncilRef = makeOfficeRef(townCouncil.slug, {
      template_key: null,
      office_type_id: 'city-council',
      jurisdiction_key: 'census:110001',
      jurisdiction_kind: 'city',
      district_key: townCouncil.district_key,
      seats: 1,
      term_years: 4,
      partisan: false,
    });

    const schoolBoard = makeOffice('nc-asheboro-city-schools-board-of-education', {
      title: 'Asheboro City Schools Board of Education',
      office_type_id: 'school-board',
      jurisdiction_key: 'census:110099',
      district_key: 'tiger:unsd:3700180',
      seats: 1,
      term_years: 4,
      partisan: false,
    });
    const schoolBoardRef = makeOfficeRef(schoolBoard.slug, {
      template_key: null,
      office_type_id: 'school-board',
      jurisdiction_key: 'census:110099',
      jurisdiction_kind: 'school_district',
      district_key: schoolBoard.district_key,
      seats: 1,
      term_years: 4,
      partisan: false,
    });

    // An explicit local-act term_start on office_refs always takes precedence over general law.
    const localActSchool = makeOffice('nc-local-act-schools-board-of-education', {
      title: 'Local Act Schools Board of Education',
      office_type_id: 'school-board',
      jurisdiction_key: 'census:110100',
      district_key: 'tiger:unsd:3700190',
      seats: 1,
      term_years: 4,
      partisan: false,
    });
    const localActSchoolRef = makeOfficeRef(localActSchool.slug, {
      template_key: null,
      office_type_id: 'school-board',
      jurisdiction_key: 'census:110100',
      jurisdiction_kind: 'school_district',
      district_key: localActSchool.district_key,
      seats: 1,
      term_years: 4,
      partisan: false,
      term_start: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
    });

    const termStarts = resolveTermStarts(
      [countyBoard, townCouncil, schoolBoard, localActSchool],
      [countyBoardRef, townCouncilRef, schoolBoardRef, localActSchoolRef],
      template,
    );
    expect(termStarts.get(countyBoard.slug)).toEqual({
      month: 12,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 0,
    });
    expect(termStarts.get(townCouncil.slug)).toEqual({
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
    });
    expect(termStarts.get(schoolBoard.slug)).toEqual({
      kind: 'window',
      not_before: { kind: 'fixed', month: 12, day: 1, year_offset: 0 },
      not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
    });
    expect(termStarts.get(localActSchool.slug)).toEqual({
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });

    const results = [
      makeResult(countyBoard.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [{ name: 'Jordan Pitt', party: 'democratic', votes: 14000, winner: true }],
      }),
      makeResult(townCouncil.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [{ name: 'Casey Moore', party: null, votes: 2100, winner: true }],
      }),
      makeResult(schoolBoard.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [{ name: 'Morgan Lee', party: null, votes: 4300, winner: true }],
      }),
    ];

    // On Dec 15, 2026: county commissioner is seated with exact Dec 7 start; city and school
    // winners remain elect with takes_office_on null until the December window closes.
    const dec15 = deriveHolders({
      today: '2026-12-15',
      state: 'NC',
      offices: [countyBoard, townCouncil, schoolBoard],
      termStarts,
      results,
      resultsCheckedAt: '2026-12-01T00:00:00Z',
      datasetOf: () => 'nc-enrs',
      holders: [],
      people: new Map(),
    });
    expect(dec15.officeholders.map((h) => [h.office_key, h.since, h.term_end])).toEqual([
      [countyBoard.slug, '2026-12-07', '2030-12-02'],
    ]);
    expect(dec15.elects.map((e) => [e.office_key, e.takes_office_on, e.basis])).toEqual([
      [townCouncil.slug, null, 'window_start'],
      [schoolBoard.slug, null, 'window_start'],
    ]);

    // On Jan 5, 2027: all three winners are seated; county board carries exact dates while city
    // and school board leave since and term_end null so no guessed date is printed.
    const jan5 = deriveHolders({
      today: '2027-01-05',
      state: 'NC',
      offices: [countyBoard, townCouncil, schoolBoard],
      termStarts,
      results,
      resultsCheckedAt: '2026-12-01T00:00:00Z',
      datasetOf: () => 'nc-enrs',
      holders: [],
      people: new Map(),
    });
    expect(jan5.officeholders.map((h) => [h.office_key, h.since, h.term_end])).toEqual([
      [townCouncil.slug, null, null],
      [schoolBoard.slug, null, null],
      [countyBoard.slug, '2026-12-07', '2030-12-02'],
    ]);
    expect(jan5.elects).toEqual([]);
  });

  it('loads Jan 1 term_start for NC Superior and District Court numbered seats and seats 2024 and 2026 winners including unexpired replacements', async () => {
    const template = await readYamlFile(
      join(repoRoot(), 'data', 'templates', 'nc.yaml'),
      StateTemplateSchema,
    );

    const dist10aSeat1 = makeOffice('nc-district-court-judge-district-court-district-10a-seat-1', {
      title: 'District Court Judge, District Court District 10A, Seat 1',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:NC',
      district_key: 'parent_fallback:state:NC:district-court-district-10a-seat-1',
      seats: 1,
      term_years: 4,
      partisan: true,
    });
    const dist10aSeat1Ref = makeOfficeRef(dist10aSeat1.slug, {
      template_key: 'district-court-district-10a',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:NC',
      jurisdiction_kind: 'state',
      district_key: dist10aSeat1.district_key,
      seats: 1,
      term_years: 4,
      partisan: true,
    });

    const dist1Seat4 = makeOffice('nc-district-court-judge-district-court-district-1-seat-4', {
      title: 'District Court Judge, District Court District 1, Seat 4',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:NC',
      district_key: 'parent_fallback:state:NC:district-court-district-1-seat-4',
      seats: 1,
      term_years: 4,
      partisan: true,
    });
    const dist1Seat4Ref = makeOfficeRef(dist1Seat4.slug, {
      template_key: 'district-court-district-1',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:NC',
      jurisdiction_kind: 'state',
      district_key: dist1Seat4.district_key,
      seats: 1,
      term_years: 4,
      partisan: true,
    });

    const sup16bSeat2 = makeOffice('nc-superior-court-judge-superior-court-district-16b-seat-2', {
      title: 'Superior Court Judge, Superior Court District 16B, Seat 2',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:NC',
      district_key: 'parent_fallback:state:NC:superior-court-district-16b-seat-2',
      seats: 1,
      term_years: 8,
      partisan: true,
    });
    const sup16bSeat2Ref = makeOfficeRef(sup16bSeat2.slug, {
      template_key: 'superior-court-district-16b',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:NC',
      jurisdiction_kind: 'state',
      district_key: sup16bSeat2.district_key,
      seats: 1,
      term_years: 8,
      partisan: true,
    });

    const offices = [dist10aSeat1, dist1Seat4, sup16bSeat2];
    const refs = [dist10aSeat1Ref, dist1Seat4Ref, sup16bSeat2Ref];
    const termStarts = resolveTermStarts(offices, refs, template);
    for (const office of offices) {
      const rule = termStarts.get(office.slug);
      expect(rule, office.slug).toBeDefined();
      if (rule === undefined) continue;
      expect(termStartDate(rule, 2026, { electionDate: '2026-11-03' })).toBe('2027-01-01');
    }

    const results = [
      makeResult(dist10aSeat1.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [
          { name: 'District 10A Winner', party: 'democratic', votes: 42000, winner: true },
        ],
      }),
      makeResult(dist1Seat4.slug, '2024-11-05', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [{ name: 'Edgar L. Barnes', party: 'republican', votes: 65326, winner: true }],
      }),
      makeResult(dist1Seat4.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [{ name: 'Kyle Jones', party: 'republican', votes: 36926, winner: true }],
      }),
      makeResult(sup16bSeat2.slug, '2026-11-03', {
        certified: true,
        kind: 'general',
        party: null,
        candidates: [{ name: 'Myra Griffin', party: 'democratic', votes: 108257, winner: true }],
      }),
    ];

    // On Dec 27, 2026: 2024 Seat 4 winner remains seated while all three 2026 winners are elect
    // taking office Jan 1, 2027.
    const dec27 = deriveHolders({
      today: '2026-12-27',
      state: 'NC',
      offices,
      termStarts,
      results,
      resultsCheckedAt: '2026-12-01T00:00:00Z',
      datasetOf: () => 'nc-enrs',
      holders: [],
      people: new Map(),
    });
    expect(dec27.officeholders.map((h) => [h.office_key, h.since, h.term_end])).toEqual([
      [dist1Seat4.slug, '2025-01-01', '2029-01-01'],
    ]);
    expect(dec27.elects.map((e) => [e.office_key, e.name, e.takes_office_on])).toEqual([
      [dist1Seat4.slug, 'Kyle Jones', '2027-01-01'],
      [dist10aSeat1.slug, 'District 10A Winner', '2027-01-01'],
      [sup16bSeat2.slug, 'Myra Griffin', '2027-01-01'],
    ]);

    // On Jan 1, 2027: all three 2026 winners are seated (including Kyle Jones replacing the 2024
    // winner on Seat 4 and Myra Griffin for an 8-year Superior Court term to 2035-01-01).
    const jan1 = deriveHolders({
      today: '2027-01-01',
      state: 'NC',
      offices,
      termStarts,
      results,
      resultsCheckedAt: '2026-12-01T00:00:00Z',
      datasetOf: () => 'nc-enrs',
      holders: [],
      people: new Map(),
    });
    expect(jan1.officeholders.map((h) => [h.office_key, h.since, h.term_end])).toEqual([
      [dist1Seat4.slug, '2027-01-01', '2031-01-01'],
      [dist10aSeat1.slug, '2027-01-01', '2031-01-01'],
      [sup16bSeat2.slug, '2027-01-01', '2035-01-01'],
    ]);
    expect(jan1.people.map((p) => p.name)).toEqual([
      'Kyle Jones',
      'District 10A Winner',
      'Myra Griffin',
    ]);
  });
});
