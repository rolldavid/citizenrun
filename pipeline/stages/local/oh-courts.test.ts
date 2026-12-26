import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  OH_COURTS,
  ohCourtPeriod,
  ohCourtRows,
  readOhCourts,
} from '../../sources/state-local-rosters/oh-courts.ts';
import { directoryHolderOf, mergeRosterHolders } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { ohSeats } from './oh-courts.ts';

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
    // Common Pleas (CP1) enters the 60-day term hold on 2027-01-01 while Court of Appeals (CA) stays current until Feb 9.
    const jan2 = ohSeats({ ...input, now: new Date('2027-01-02') });
    expect(jan2.map((h) => h.officeKey)).toEqual([trial.slug, trial.slug, appeal.slug]);
    expect(
      jan2.filter((h) => h.officeKey === trial.slug).every((h) => h.termEndedOn === '2026-12-31'),
    ).toBe(true);
    expect(jan2.find((h) => h.officeKey === appeal.slug)?.termEndedOn).toBeUndefined();
    input.read.read_at = '2027-02-08T10:00:00.000Z';
    input.read.payload.attempted_at = { [key]: input.read.read_at };
    for (const row of input.read.payload.rows) row.read_on = '2027-02-08';
    const feb8 = ohSeats({ ...input, now: new Date('2027-02-08T12:00:00.000Z') });
    expect(feb8.find((h) => h.officeKey === appeal.slug)?.termEndedOn).toBeUndefined();
    expect(
      feb8.filter((h) => h.officeKey === trial.slug).every((h) => h.termEndedOn === '2026-12-31'),
    ).toBe(true);
    const feb9 = ohSeats({ ...input, now: new Date('2027-02-09T12:00:00.000Z') });
    expect(feb9.find((h) => h.officeKey === appeal.slug)?.termEndedOn).toBe('2027-02-08');
    // CP1 expires after 60 days (2027-03-02); CA stays held through 2027-04-09 and expires 2027-04-10.
    const mar2 = ohSeats({ ...input, now: new Date('2027-03-02T12:00:00.000Z') });
    expect(mar2.map((h) => h.officeKey)).toEqual([appeal.slug]);
    expect(mar2[0]?.termEndedOn).toBe('2027-02-08');
    expect(ohSeats({ ...input, now: new Date('2027-04-10T12:00:00.000Z') })).toHaveLength(0);
    // Municipal (MC), County (CC), and Probate (P1) follow their own statutory schedules.
    expect(ohCourtPeriod('2027-01-02', 'CP1')).toBe(false);
    expect(ohCourtPeriod('2027-01-02', 'DR1')).toBe(false);
    expect(ohCourtPeriod('2027-01-02', 'J1')).toBe(false);
    expect(ohCourtPeriod('2027-01-02', 'CA')).toBe(true);
    expect(ohCourtPeriod('2027-01-02', 'P1')).toBe(true);
    expect(ohCourtPeriod('2027-02-09', 'P1')).toBe(false);
    expect(ohCourtPeriod('2027-01-02', 'MC')).toBe(true);
    expect(ohCourtPeriod('2027-12-31', 'MC')).toBe(true);
    expect(ohCourtPeriod('2028-01-01', 'MC')).toBe(false);
    expect(ohCourtPeriod('2028-12-31', 'CC')).toBe(true);
    expect(ohCourtPeriod('2029-01-01', 'CC')).toBe(false);
    expect(ohCourtPeriod('2029-01-01')).toBe(false);
    // Re-check retained_checks rejection before turnover.
    const held = fixture();
    held.read.read_at = '2026-12-30T10:00:00.000Z';
    held.read.payload.attempted_at = { [key]: held.read.read_at };
    for (const row of held.read.payload.rows) row.read_on = '2026-12-30';
    held.read.payload.retained_checks = { [key]: at };
    expect(ohSeats({ ...held, now: new Date('2026-12-31') })).toHaveLength(0);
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
