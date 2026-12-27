import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  OH_COURTS,
  ohCodeTermEnd,
  ohCourtPeriod,
  ohCourtRows,
  readOhCourts,
} from '../../sources/state-local-rosters/oh-courts.ts';
import { directoryHolderOf, mergeRosterHolders } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { ohOfficeTermEnd, ohSeats } from './oh-courts.ts';

const day = '2026-12-21',
  at = day + 'T16:00:00.000Z',
  now = new Date(at);
const key = OH_COURTS.key;
const court = 'Example Co. Common Pleas Court';
const facts = [
  ['Hon. Casey Sample', court, 'Example County', 'CP1'],
  ['Hon. Sky Fixture', court, 'Example County', 'CP1'],
  ['Hon. Jamie Test', 'First District Court of Appeals', 'Example County', 'CA'],
];
const changes = 'Reviewed directory changes';
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function parse(data = facts, expected = data, bulletin = changes) {
  const rows = data
    .map(
      ([name = '', place = '', county = '', code = '']) =>
        `<tr><td>${name}</td><td>${place}</td><td>private@example.org</td><td>Do not retain</td><td>${county}</td><td>${code}</td></tr>`,
    )
    .join('');
  return ohCourtRows(
    '<table><tr><th>Judge Name</th><th>Court</th><th>Address</th><th>Phone &amp; Fax</th><th>County</th><th>Jurisdiction</th></tr>' +
      rows +
      '</table>',
    '<p>' + bulletin + '</p>',
    day,
    { directory: digest(expected), changes: digest([changes]) },
  );
}
const unit = jurisdiction('census:990101', {
  state: 'OH',
  name: 'Example County',
  kind: 'county',
  census_active: true,
});
const trial = office('oh-test-trial', {
  office_type_id: 'trial-judge',
  title: 'Example County Court of Common Pleas, General Division Judge',
  district_key: 'tiger:county:39001',
  jurisdiction_key: unit.source_key,
  seats: 2,
  body_size: 2,
  partisan: false,
  term_years: 6,
});
const appeal = office('oh-test-appeal', {
  office_type_id: 'state-appellate-judge',
  title: 'Judge of the First District Court of Appeals',
  district_key: 'county_union:OH:first-appellate-district',
  jurisdiction_key: 'state:OH',
  seats: 1,
  body_size: 1,
  partisan: true,
  term_years: 6,
});
const ref = officeRef(trial.slug, {
  template_key: 'common-pleas-general-judge-2',
  office_type_id: trial.office_type_id,
  schedule: 'oh_judicial',
  track_set: 'oh_judicial',
  district_key: trial.district_key,
  jurisdiction_key: trial.jurisdiction_key,
  jurisdiction_kind: 'county',
  county_geoid: '39001',
  term_years: 6,
  seats: 2,
  body_size: 2,
  template_seats: 2,
  partisan: false,
});
const higher = officeRef(appeal.slug, {
  template_key: 'first-district-court-of-appeals-judge',
  office_type_id: appeal.office_type_id,
  schedule: 'oh_judicial',
  track_set: 'oh_court_appeals',
  district_key: appeal.district_key,
  jurisdiction_key: 'state:OH',
  term_years: 6,
  seats: 1,
  body_size: 1,
  template_seats: 1,
  partisan: true,
});
function fixture(data = facts) {
  const rows =
    parse(data)
      ?.map(directoryHolderOf)
      .filter((r) => !!r) ?? [];
  const payload = StoredDirectoriesSchema.parse({
    rows,
    outcomes: { [key]: 'ok' },
    attempted_at: { [key]: at },
  });
  return {
    read: { state: 'OH', source: 'directories' as const, read_at: at, read_on: day, payload },
    now,
    units: [unit],
    refs: [ref, higher],
    records: new Map([
      [trial.slug, trial],
      [appeal.slug, appeal],
    ]),
    blocked: new Set<string>(),
    areas: [
      { id: 'first-appellate-district', name: 'First Appellate District', counties: ['39001'] },
    ],
  };
}
describe('Ohio Judicial Conference directory', () => {
  it('observes transient, same-page reads and stops when refused', async () => {
    const { ctx } = harness({}, now);
    const urls: string[] = [];
    const result = await readOhCourts({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        stream(req) {
          urls.push(req.url);
          expect(req.transientStream).toBe(true);
          expect(req.followRedirect?.('https://other.test')).toBe(false);
          return Promise.resolve({ kind: 'challenge' as const, status: 403 });
        },
      },
    });
    expect(result.kind).toBe('refused');
    expect(urls).toEqual([OH_COURTS.url]);
  });
  it('requires both reviewed documents and keeps only official roles', () => {
    expect(parse()).toHaveLength(3);
    expect(JSON.stringify(parse())).not.toMatch(/@|Do not retain/);
    expect(parse(facts, facts, 'Changed')).toBeNull();
    expect(parse(facts.slice(1), facts)).toBeNull();
    for (const who of [
      'Vacant One',
      'Hon. Retired Sample',
      'Hon. Clerk, Deputy',
      'Hon. New Judge-Elect',
      'Hon. private@example.org',
      'Hon. Sky Fixture',
    ]) {
      const d = facts.map((r, i) => (i === 0 ? [who, ...r.slice(1)] : r));
      expect(parse(d)).toHaveLength(1);
    }
    expect(
      parse([['Hon. Casey Sample', 'Warren Co. Common Pleas Court', 'Warren County', 'CP1']]),
    ).toEqual([]);
    const vanWert = parse([
      ['Hon. Casey Sample, V', 'Van Wert Co. Common Pleas Court', 'Van Wert County', 'CP1'],
      ['Hon. Jamie Test, JR.', 'Third District Court of Appeals', 'Van Wert County', 'CA'],
    ]);
    expect(vanWert?.map((r) => [r.unit.name, r.holder?.full, r.holder?.suffix])).toEqual([
      ['Van Wert County', 'Casey Sample, V', 'v'],
      ['Van Wert County', 'Jamie Test, JR.', 'jr'],
    ]);
    expect(
      parse([['Hon. Casey Sample', 'Van Wert Co. Common Pleas Court', 'Van Wert', 'CP1']]),
    ).toEqual([]);
  });
  it('joins only whole exact groups and confirms a repeat without additional seats', () => {
    const input = fixture(),
      holdings = ohSeats(input);
    expect(holdings.map((h) => h.officeKey)).toEqual([trial.slug, trial.slug, appeal.slug]);
    expect(
      holdings.every((h) => h.since === null && h.termEnd === null && h.proof.checked_at === at),
    ).toBe(true);
    const args = {
      holdings,
      people: [],
      officeholders: [],
      vacancies: [],
      derived: [],
      seats: new Map([
        [trial.slug, 2],
        [appeal.slug, 1],
      ]),
    };
    const first = mergeRosterHolders(args);
    expect(first.counts.roster_new).toBe(3);
    expect(
      mergeRosterHolders({ ...args, people: first.people, officeholders: first.officeholders })
        .counts.roster_new,
    ).toBe(0);
    expect(ohSeats({ ...input, blocked: new Set([trial.slug]) })).toHaveLength(1);
  });
  it('withholds ambiguous, incomplete, misclassified or unverified divisions', () => {
    const input = fixture();
    expect(ohSeats({ ...input, refs: [ref, higher, ref] })).toHaveLength(1);
    expect(ohSeats({ ...input, areas: [] })).toHaveLength(2);
    expect(ohSeats(fixture(facts.slice(1)))).toHaveLength(1);
    expect(
      ohSeats(fixture([...facts, ['Hon. Lee Test', court, 'Example County', 'CP1']])),
    ).toHaveLength(1);
    for (const bad of [
      ['Other County', 'CP1'],
      ['Example County', 'P1'],
      ['Example County', 'CP2'],
    ]) {
      expect(
        ohSeats(fixture(facts.map((r, i) => (i === 0 ? [...r.slice(0, 2), ...bad] : r)))),
      ).toHaveLength(1);
    }
    expect(ohSeats({ ...input, units: [{ ...unit, census_active: false }] })).toHaveLength(0);
    const stale = fixture();
    for (const row of stale.read.payload.rows) row.quote = 'Changed';
    expect(ohSeats(stale)).toHaveLength(0);
  });
  it('does not age forward an old, interrupted or pre-turnover read and respects per-court cycles', () => {
    const input = fixture();
    // Past day 7 within December keeps active courts; future read dates still fail closed.
    expect(ohSeats({ ...input, now: new Date('2026-12-29') })).toHaveLength(3);
    expect(ohSeats({ ...input, now: new Date('2026-12-20') })).toHaveLength(0);
    input.read.read_at = '2026-12-30T10:00:00.000Z';
    input.read.payload.attempted_at = { [key]: input.read.read_at };
    for (const row of input.read.payload.rows) row.read_on = '2026-12-30';
    expect(ohSeats({ ...input, now: new Date('2026-12-31') })).toHaveLength(3);
    // Unmapped common pleas and un-staggered appellate fixtures stay seated without a false 2027 handover.
    const jan2 = ohSeats({ ...input, now: new Date('2027-01-02') });
    expect(jan2.map((h) => h.officeKey)).toEqual([trial.slug, trial.slug, appeal.slug]);
    expect(jan2.every((h) => h.termEndedOn === undefined)).toBe(true);
    input.read.read_at = '2027-02-08T10:00:00.000Z';
    input.read.payload.attempted_at = { [key]: input.read.read_at };
    for (const row of input.read.payload.rows) row.read_on = '2027-02-08';
    const mar2 = ohSeats({ ...input, now: new Date('2027-03-02T12:00:00.000Z') });
    expect(mar2.map((h) => h.officeKey)).toEqual([trial.slug, trial.slug, appeal.slug]);
    expect(mar2.every((h) => h.termEndedOn === undefined)).toBe(true);
    const apr10 = ohSeats({ ...input, now: new Date('2027-04-10T12:00:00.000Z') });
    expect(apr10.map((h) => h.officeKey)).toEqual([trial.slug, trial.slug, appeal.slug]);
    expect(apr10.every((h) => h.termEndedOn === undefined)).toBe(true);
    // Code-level directory periods stay open through 2028-12-31 for per-office cycles (CP1-CP5, DR1, J1, CA),
    // while Probate (P1), Municipal (MC), and County (CC) follow their uniform statutory schedules.
    expect(ohCourtPeriod('2027-01-02', 'CP1')).toBe(true);
    expect(ohCourtPeriod('2027-03-05', 'CP1')).toBe(true);
    expect(ohCourtPeriod('2027-03-05', 'DR1')).toBe(true);
    expect(ohCourtPeriod('2027-03-05', 'J1')).toBe(true);
    expect(ohCourtPeriod('2027-04-10', 'CA')).toBe(true);
    expect(ohCodeTermEnd('CP1')).toBeNull();
    expect(ohCodeTermEnd('CA')).toBeNull();
    expect(ohCodeTermEnd('P1')).toBe('2027-02-08');
    expect(ohCourtPeriod('2027-01-02', 'P1')).toBe(true);
    expect(ohCourtPeriod('2027-02-09', 'P1')).toBe(false);
    expect(ohCourtPeriod('2027-01-02', 'MC')).toBe(true);
    expect(ohCourtPeriod('2027-12-31', 'MC')).toBe(true);
    expect(ohCourtPeriod('2028-01-01', 'MC')).toBe(false);
    expect(ohCourtPeriod('2028-12-31', 'CC')).toBe(true);
    expect(ohCourtPeriod('2029-01-01', 'CC')).toBe(false);
    expect(ohCourtPeriod('2029-01-01', 'CP1')).toBe(false);
    expect(ohCourtPeriod('2029-01-01')).toBe(false);
    // Re-check retained_checks rejection before turnover.
    const held = fixture();
    held.read.read_at = '2026-12-30T10:00:00.000Z';
    held.read.payload.attempted_at = { [key]: held.read.read_at };
    for (const row of held.read.payload.rows) row.read_on = '2026-12-30';
    held.read.payload.retained_checks = { [key]: at };
    expect(ohSeats({ ...held, now: new Date('2026-12-31') })).toHaveLength(0);
  });

  it('keeps mid-term and mixed-cycle Ohio courts seated without a 2027 hold while holding only 2026-only offices', () => {
    const midtermUnit = jurisdiction('census:110680', {
      state: 'OH',
      name: 'Midterm County',
      kind: 'county',
      census_active: true,
    });
    const mixedUnit = jurisdiction('census:110687', {
      state: 'OH',
      name: 'Mixed County',
      kind: 'county',
      census_active: true,
    });
    const upJanUnit = jurisdiction('census:110688', {
      state: 'OH',
      name: 'Upjan County',
      kind: 'county',
      census_active: true,
    });
    const upFebUnit = jurisdiction('census:110686', {
      state: 'OH',
      name: 'Upfeb County',
      kind: 'county',
      census_active: true,
    });

    const midtermOffice = office('oh-midterm-cp', {
      office_type_id: 'trial-judge',
      title: 'Midterm County Court of Common Pleas Judge',
      district_key: 'tiger:county:39011',
      jurisdiction_key: midtermUnit.source_key,
      seats: 1,
      body_size: 1,
      partisan: false,
      term_years: 6,
    });
    const mixedOffice = office('oh-mixed-cp', {
      office_type_id: 'trial-judge',
      title: 'Mixed County Court of Common Pleas, General Division Judge',
      district_key: 'tiger:county:39013',
      jurisdiction_key: mixedUnit.source_key,
      seats: 2,
      body_size: 2,
      partisan: false,
      term_years: 6,
    });
    const upJanOffice = office('oh-up-jan-cp', {
      office_type_id: 'trial-judge',
      title: 'Upjan County Court of Common Pleas, General Division Judge',
      district_key: 'tiger:county:39015',
      jurisdiction_key: upJanUnit.source_key,
      seats: 2,
      body_size: 2,
      partisan: false,
      term_years: 6,
    });
    const upFebOffice = office('oh-up-feb-cp', {
      office_type_id: 'trial-judge',
      title: 'Upfeb County Court of Common Pleas Judge',
      district_key: 'tiger:county:39017',
      jurisdiction_key: upFebUnit.source_key,
      seats: 1,
      body_size: 1,
      partisan: false,
      term_years: 6,
    });
    const probateOffice = office('oh-up-probate', {
      office_type_id: 'trial-judge',
      title: 'Midterm County Court of Common Pleas, Probate Division Judge',
      district_key: 'tiger:county:39011',
      jurisdiction_key: midtermUnit.source_key,
      seats: 1,
      body_size: 1,
      partisan: false,
      term_years: 6,
    });
    const staggeredAppealOffice = office('oh-mixed-appeal', {
      office_type_id: 'state-appellate-judge',
      title: 'Judge of the Second District Court of Appeals',
      district_key: 'county_union:OH:second-appellate-district',
      jurisdiction_key: 'state:OH',
      seats: 2,
      body_size: 2,
      partisan: true,
      term_years: 6,
    });

    const midtermRef = officeRef(midtermOffice.slug, {
      template_key: 'common-pleas-judge-1a',
      office_type_id: 'trial-judge',
      schedule: 'oh_judicial',
      track_set: 'oh_judicial',
      district_key: midtermOffice.district_key,
      jurisdiction_key: midtermUnit.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '39011',
      term_years: 6,
      seats: 1,
      body_size: 1,
      template_seats: 1,
      partisan: false,
      term_start: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
    });
    const mixedRef = officeRef(mixedOffice.slug, {
      template_key: 'common-pleas-general-judge-2',
      office_type_id: 'trial-judge',
      schedule: 'oh_judicial',
      track_set: 'oh_judicial',
      district_key: mixedOffice.district_key,
      jurisdiction_key: mixedUnit.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '39013',
      term_years: 6,
      seats: 2,
      body_size: 2,
      template_seats: 2,
      partisan: false,
    });
    const upJanRef = officeRef(upJanOffice.slug, {
      template_key: 'common-pleas-general-judge-2',
      office_type_id: 'trial-judge',
      schedule: 'oh_judicial',
      track_set: 'oh_judicial',
      district_key: upJanOffice.district_key,
      jurisdiction_key: upJanUnit.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '39015',
      term_years: 6,
      seats: 2,
      body_size: 2,
      template_seats: 2,
      partisan: false,
    });
    const upFebRef = officeRef(upFebOffice.slug, {
      template_key: 'common-pleas-judge-1c',
      office_type_id: 'trial-judge',
      schedule: 'oh_judicial',
      track_set: 'oh_judicial',
      district_key: upFebOffice.district_key,
      jurisdiction_key: upFebUnit.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '39017',
      term_years: 6,
      seats: 1,
      body_size: 1,
      template_seats: 1,
      partisan: false,
      term_start: { month: 2, day: 9, nth_weekday: null, year_offset: 1 },
    });
    const probateRef = officeRef(probateOffice.slug, {
      template_key: 'probate-judge',
      office_type_id: 'trial-judge',
      schedule: 'oh_judicial',
      track_set: 'oh_judicial',
      district_key: probateOffice.district_key,
      jurisdiction_key: midtermUnit.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '39011',
      stagger: [{ group: 'A', seats: 1, every: 6, first: 2026 }],
      term_years: 6,
      seats: 1,
      body_size: 1,
      template_seats: 1,
      partisan: false,
      term_start: { month: 2, day: 9, nth_weekday: null, year_offset: 1 },
    });
    const staggeredAppealRef = officeRef(staggeredAppealOffice.slug, {
      template_key: 'second-district-court-of-appeals-judge',
      office_type_id: 'state-appellate-judge',
      schedule: 'oh_judicial',
      track_set: 'oh_court_appeals',
      district_key: staggeredAppealOffice.district_key,
      jurisdiction_key: 'state:OH',
      stagger: [
        { group: 'A', seats: 1, every: 6, first: 1990 },
        { group: 'B', seats: 1, every: 6, first: 1992 },
      ],
      term_years: 6,
      seats: 2,
      body_size: 2,
      template_seats: 2,
      partisan: true,
    });

    // Verify per-office term-end calculation including custom statutory start dates (R.C. 2301.02).
    expect(ohOfficeTermEnd(midtermRef, 'CP1')).toBeNull();
    expect(ohOfficeTermEnd(mixedRef, 'CP1')).toBeNull();
    expect(ohOfficeTermEnd(staggeredAppealRef, 'CA')).toBeNull();
    expect(ohOfficeTermEnd(upJanRef, 'CP1')).toBe('2026-12-31');
    expect(ohOfficeTermEnd(upFebRef, 'CP1')).toBe('2027-02-08');
    expect(ohOfficeTermEnd(probateRef, 'P1')).toBe('2027-02-08');
    expect(
      ohOfficeTermEnd(
        officeRef('oh-up-apr18', {
          ...upFebRef,
          jurisdiction_key: 'census:172266',
          template_key: 'common-pleas-judge-1c-apr18',
          term_start: { month: 4, day: 18, nth_weekday: null, year_offset: 1 },
        }),
        'CP1',
      ),
    ).toBe('2027-04-17');

    const cycleFacts = [
      ['Hon. Morgan Mid', 'Midterm Co. Common Pleas Court', 'Midterm County', 'CP1'],
      ['Hon. Taylor Mix', 'Mixed Co. Common Pleas Court', 'Mixed County', 'CP1'],
      ['Hon. Riley Mix', 'Mixed Co. Common Pleas Court', 'Mixed County', 'CP1'],
      ['Hon. Casey Jan', 'Upjan Co. Common Pleas Court', 'Upjan County', 'CP1'],
      ['Hon. Jordan Jan', 'Upjan Co. Common Pleas Court', 'Upjan County', 'CP1'],
      ['Hon. Avery Feb', 'Upfeb Co. Common Pleas Court', 'Upfeb County', 'CP1'],
      ['Hon. Quinn Probate', 'Midterm Co. Probate Court', 'Midterm County', 'P1'],
      ['Hon. Blair Appeal', 'Second District Court of Appeals', 'Midterm County', 'CA'],
      ['Hon. Drew Appeal', 'Second District Court of Appeals', 'Mixed County', 'CA'],
    ];

    // Parser must keep CP1 and CA rows even when parsed after March 2 / April 10, 2027.
    const parsedApr = ohCourtRows(
      '<table><tr><th>Judge Name</th><th>Court</th><th>Address</th><th>Phone &amp; Fax</th><th>County</th><th>Jurisdiction</th></tr>' +
        cycleFacts
          .map(
            ([name = '', place = '', county = '', code = '']) =>
              `<tr><td>${name}</td><td>${place}</td><td>100 Court Sq</td><td>555-0100</td><td>${county}</td><td>${code}</td></tr>`,
          )
          .join('') +
        '</table>',
      '<p>' + changes + '</p>',
      '2027-04-10',
      { directory: digest(cycleFacts), changes: digest([changes]) },
    );
    // Parser keeps live CP1, CA, and P1 rows after April 2027 so post-turnover updates and re-elected judges remain readable.
    expect(parsedApr?.some((r) => r.unit.name === 'Midterm County' && r.role === 'CP1')).toBe(true);
    expect(parsedApr?.some((r) => r.unit.name === 'Mixed County' && r.role === 'CP1')).toBe(true);
    expect(parsedApr?.some((r) => r.role === 'CA')).toBe(true);
    expect(parsedApr?.some((r) => r.role === 'P1')).toBe(true);

    const storedRows =
      parse(cycleFacts)
        ?.map(directoryHolderOf)
        .filter((r) => !!r) ?? [];
    const payload = StoredDirectoriesSchema.parse({
      rows: storedRows,
      outcomes: { [key]: 'ok' },
      attempted_at: { [key]: at },
    });
    const cycleInput = {
      read: { state: 'OH', source: 'directories' as const, read_at: at, read_on: day, payload },
      now,
      units: [midtermUnit, mixedUnit, upJanUnit, upFebUnit],
      refs: [midtermRef, mixedRef, upJanRef, upFebRef, probateRef, staggeredAppealRef],
      records: new Map([
        [midtermOffice.slug, midtermOffice],
        [mixedOffice.slug, mixedOffice],
        [upJanOffice.slug, upJanOffice],
        [upFebOffice.slug, upFebOffice],
        [probateOffice.slug, probateOffice],
        [staggeredAppealOffice.slug, staggeredAppealOffice],
      ]),
      blocked: new Set<string>(),
      areas: [
        {
          id: 'second-appellate-district',
          name: 'Second Appellate District',
          counties: ['39011', '39013'],
        },
      ],
    };

    const byKey = (list: ReturnType<typeof ohSeats>) =>
      Object.fromEntries(
        [...new Set(list.map((h) => h.officeKey))].map((slug) => [
          slug,
          list.filter((h) => h.officeKey === slug).map((h) => h.termEndedOn ?? null),
        ]),
      );

    // Jan 2, 2027: ONLY the 2026-only Jan 1 office enters the 60-day hold; mid-term, mixed, Feb 9, probate, and staggered CA stay current.
    expect(byKey(ohSeats({ ...cycleInput, now: new Date('2027-01-02T12:00:00.000Z') }))).toEqual({
      [midtermOffice.slug]: [null],
      [mixedOffice.slug]: [null, null],
      [upJanOffice.slug]: ['2026-12-31', '2026-12-31'],
      [upFebOffice.slug]: [null],
      [probateOffice.slug]: [null],
      [staggeredAppealOffice.slug]: [null, null],
    });

    // Feb 9, 2027: 2026-only Feb 9 common pleas and Probate enter hold; mid-term, mixed, and staggered CA stay current.
    expect(byKey(ohSeats({ ...cycleInput, now: new Date('2027-02-09T12:00:00.000Z') }))).toEqual({
      [midtermOffice.slug]: [null],
      [mixedOffice.slug]: [null, null],
      [upJanOffice.slug]: ['2026-12-31', '2026-12-31'],
      [upFebOffice.slug]: ['2027-02-08'],
      [probateOffice.slug]: ['2027-02-08'],
      [staggeredAppealOffice.slug]: [null, null],
    });

    // Mar 2, 2027 (day 61 after Dec 31): ONLY the 2026-only Jan 1 office expires; mid-term and mixed stay seated cleanly.
    expect(byKey(ohSeats({ ...cycleInput, now: new Date('2027-03-02T12:00:00.000Z') }))).toEqual({
      [midtermOffice.slug]: [null],
      [mixedOffice.slug]: [null, null],
      [upFebOffice.slug]: ['2027-02-08'],
      [probateOffice.slug]: ['2027-02-08'],
      [staggeredAppealOffice.slug]: [null, null],
    });

    // Apr 10, 2027 (day 61 after Feb 8): stale Dec 21 read expires 2026-only Feb 9 and Probate; mid-term, mixed-cycle CP, and staggered CA remain seated cleanly.
    expect(byKey(ohSeats({ ...cycleInput, now: new Date('2027-04-10T12:00:00.000Z') }))).toEqual({
      [midtermOffice.slug]: [null],
      [mixedOffice.slug]: [null, null],
      [staggeredAppealOffice.slug]: [null, null],
    });

    // Fresh reads after handover start days:
    // - A newly appearing judge name is treated as current (unmarked) immediately.
    // - An unchanged prior judge name stays held during the 60-day transition window, and is kept unmarked once a fresh read after day 60 still prints it.
    const parseOnDay = (rowsData: string[][], readDay: string) =>
      ohCourtRows(
        '<table><tr><th>Judge Name</th><th>Court</th><th>Address</th><th>Phone &amp; Fax</th><th>County</th><th>Jurisdiction</th></tr>' +
          rowsData
            .map(
              ([name = '', place = '', county = '', code = '']) =>
                `<tr><td>${name}</td><td>${place}</td><td>100 Court Sq</td><td>555-0100</td><td>${county}</td><td>${code}</td></tr>`,
            )
            .join('') +
          '</table>',
        '<p>' + changes + '</p>',
        readDay,
        { directory: digest(rowsData), changes: digest([changes]) },
      )
        ?.map(directoryHolderOf)
        .filter((r) => !!r) ?? [];

    const freshInputOn = (rowsData: string[][], readDay: string) => {
      const readAt = `${readDay}T12:00:00.000Z`;
      return {
        ...cycleInput,
        now: new Date(readAt),
        priorRows: storedRows,
        read: {
          state: 'OH',
          source: 'directories' as const,
          read_at: readAt,
          read_on: readDay,
          payload: StoredDirectoriesSchema.parse({
            rows: parseOnDay(rowsData, readDay),
            outcomes: { [key]: 'ok' },
            attempted_at: { [key]: readAt },
          }),
        },
      };
    };

    const byNameAndMark = (list: ReturnType<typeof ohSeats>, slug: string) =>
      list.filter((h) => h.officeKey === slug).map((h) => [h.name, h.termEndedOn ?? null] as const);

    // Jan 15, 2027: new judge in the Jan 1 office (Upjan County) is unmarked immediately, while unchanged prior judge remains held.
    const jan15Facts = cycleFacts.map((row) =>
      row[0] === 'Hon. Casey Jan' ? ['Hon. Devon Newjan', ...row.slice(1)] : row,
    );
    const jan15 = ohSeats(freshInputOn(jan15Facts, '2027-01-15'));
    expect(byNameAndMark(jan15, upJanOffice.slug)).toEqual([
      ['Devon Newjan', null],
      ['Jordan Jan', '2026-12-31'],
    ]);

    // Feb 20, 2027: new judges in Feb 9 Common Pleas (Upfeb County) and Probate (P1) are unmarked immediately.
    const feb20NewFacts = jan15Facts.map((row) => {
      if (row[0] === 'Hon. Avery Feb') return ['Hon. Robin Newfeb', ...row.slice(1)];
      if (row[0] === 'Hon. Quinn Probate') return ['Hon. Ellis Newprob', ...row.slice(1)];
      return row;
    });
    const feb20New = ohSeats(freshInputOn(feb20NewFacts, '2027-02-20'));
    expect(byNameAndMark(feb20New, upFebOffice.slug)).toEqual([['Robin Newfeb', null]]);
    expect(byNameAndMark(feb20New, probateOffice.slug)).toEqual([['Ellis Newprob', null]]);

    // Feb 20, 2027: unchanged prior Feb 9 Common Pleas and Probate judges stay held during the 60-day transition window.
    const feb20Same = ohSeats(freshInputOn(jan15Facts, '2027-02-20'));
    expect(byNameAndMark(feb20Same, upFebOffice.slug)).toEqual([['Avery Feb', '2027-02-08']]);
    expect(byNameAndMark(feb20Same, probateOffice.slug)).toEqual([['Quinn Probate', '2027-02-08']]);

    // Mar 2, 2027 (day 61 after Dec 31): a fresh read still printing both the new and continuing Jan 1 judges keeps both unmarked.
    const mar2Fresh = ohSeats(freshInputOn(jan15Facts, '2027-03-02'));
    expect(byNameAndMark(mar2Fresh, upJanOffice.slug)).toEqual([
      ['Devon Newjan', null],
      ['Jordan Jan', null],
    ]);

    // Apr 12, 2027 (day 63 after Feb 8): a fresh read still printing Feb 9 Common Pleas and Probate (P1) keeps both new and continuing names unmarked.
    const apr12New = ohSeats(freshInputOn(feb20NewFacts, '2027-04-12'));
    expect(byNameAndMark(apr12New, upFebOffice.slug)).toEqual([['Robin Newfeb', null]]);
    expect(byNameAndMark(apr12New, probateOffice.slug)).toEqual([['Ellis Newprob', null]]);

    const apr12Same = ohSeats(freshInputOn(jan15Facts, '2027-04-12'));
    expect(byNameAndMark(apr12Same, upFebOffice.slug)).toEqual([['Avery Feb', null]]);
    expect(byNameAndMark(apr12Same, probateOffice.slug)).toEqual([['Quinn Probate', null]]);
  });

  it('accepts full 88-county directory updates, holds only the named county/court, and holds same-name judges across the whole table', () => {
    const bigFacts: string[][] = [];
    // Build 88 counties (total >= 600 rows): county 0 = Lake County (4 judges), county 1 = Adams County (with same-name judge), others = 7 rows each.
    bigFacts.push(
      ['Hon. Shared Name', 'Lake Co. Common Pleas Court', 'Lake County', 'CP1'],
      ['Hon. Lake Two', 'Lake Co. Common Pleas Court', 'Lake County', 'CP1'],
      ['Hon. Lake Three', 'Lake Co. Common Pleas Court', 'Lake County', 'CP1'],
      ['Hon. Lake Four', 'Lake Co. Common Pleas Court', 'Lake County', 'CP1'],
      ['Hon. Shared Name', 'Adams Co. Common Pleas Court', 'Adams County', 'CP1'],
      ['Hon. Adams Two', 'Adams Co. Common Pleas Court', 'Adams County', 'CP1'],
      ['Hon. Notice Target', 'Summit Co. Common Pleas Court', 'Summit County', 'CP1'],
      ['Hon. Summit Two', 'Summit Co. Common Pleas Court', 'Summit County', 'CP1'],
    );
    const wordOf = (n: number) => {
      const letters = 'abcdefghijklmnopqrstuvwxyz';
      return (
        (letters[Math.floor(n / 676) % 26] ?? 'a').toUpperCase() +
        (letters[Math.floor(n / 26) % 26] ?? 'a') +
        (letters[n % 26] ?? 'a')
      );
    };
    for (let c = 3; c < 88; c++) {
      const cname = `County${wordOf(c)} County`;
      const courtName = `County${wordOf(c)} Co. Common Pleas Court`;
      for (let j = 0; j < 7; j++) {
        const idx = c * 10 + j;
        bigFacts.push([`Hon. First${wordOf(idx)} Last${wordOf(idx)}`, courtName, cname, 'CP1']);
      }
    }
    const html =
      '<table><tr><th>Judge Name</th><th>Court</th><th>Address</th><th>Phone &amp; Fax</th><th>County</th><th>Jurisdiction</th></tr>' +
      bigFacts
        .map(
          ([name, place, county, code]) =>
            `<tr><td>${name ?? ''}</td><td>${place ?? ''}</td><td>100 Court Sq</td><td>555-0100</td><td>${county ?? ''}</td><td>${code ?? ''}</td></tr>`,
        )
        .join('') +
      '</table>';

    // Updated notice names Adams County (where Shared Name sits) and Summit County.
    // Whole-table same-name hold must STILL hold all 4 Lake County judges too, while keeping unaffected counties.
    const rows = ohCourtRows(
      html,
      '<p>Update: Adams County judge reassignment and Summit Co. Common Pleas retirement.</p>',
      day,
    );
    expect(rows).not.toBeNull();
    expect(rows?.some((r) => r.unit.name === 'Adams County')).toBe(false);
    expect(rows?.some((r) => r.unit.name === 'Summit County')).toBe(false);
    expect(rows?.some((r) => r.unit.name === 'Lake County')).toBe(false);
    expect(rows?.length).toBe(85 * 7);
  });
});
