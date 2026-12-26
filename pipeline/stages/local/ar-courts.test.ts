import { expect, it } from 'vitest';
import { office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import { arCounties } from '../../sources/state-local-rosters/ar.ts';
import {
  AR_CIRCUITS,
  circuitRows,
  circuitJudge,
  readCircuitJudges,
} from '../../sources/state-local-rosters/ar-courts.ts';
import { directoryHolderOf, mergeRosterHolders } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { arCircuitOfficeTermEnd, arCircuitSeats } from './ar-courts.ts';

const day = '2026-12-21',
  at = day + 'T12:00:00.000Z',
  key = AR_CIRCUITS.key;
const names = [
  'River Sample',
  'Reese Test',
  'Bailey Example',
  'Skylar Fiction',
  'Jess Trial',
  'Parker Fixture',
  'Rae Example',
  'Quinn Test',
];
const area = {
  id: 'court-circuit-4',
  name: 'Fourth Judicial Circuit',
  counties: ['05087', '05143'],
};

function model(separate: boolean) {
  const slug = 'circuit-judge-district-4' + (separate ? '-division-6' : '');
  const seats = separate ? 1 : 7;
  const fields = {
    office_type_id: 'trial-judge',
    jurisdiction_key: 'state:AR',
    district_key: 'county_union:AR:' + area.id,
    seats,
    body_size: seats,
    term_years: 6,
    partisan: false,
  };
  return {
    record: office(slug, {
      ...fields,
      title: 'Circuit Judge, ' + area.name + (separate ? ', Division 6' : ''),
    }),
    ref: officeRef(slug, {
      ...fields,
      template_key: slug,
      jurisdiction_kind: 'state',
      origin: 's04-expand',
      schedule: 'ar_court_judicial',
      track_set: 'ar_court_judicial',
      template_seats: seats,
      stagger: separate
        ? []
        : [
            { group: 'A', seats: 6, every: 6, first: 2026 },
            { group: 'B', seats: 1, every: 6, first: 2022 },
          ],
    }),
  };
}
const area3 = {
  id: 'court-circuit-3',
  name: 'Third Judicial Circuit',
  counties: ['05067', '05075', '05121', '05135'],
};
const uniform2026 = (() => {
  const slug = 'circuit-judge-district-3';
  const fields = {
    office_type_id: 'trial-judge',
    jurisdiction_key: 'state:AR',
    district_key: 'county_union:AR:' + area3.id,
    seats: 3,
    body_size: 3,
    term_years: 6,
    partisan: false,
  };
  return {
    record: office(slug, {
      ...fields,
      title: 'Circuit Judge, ' + area3.name,
    }),
    ref: officeRef(slug, {
      ...fields,
      template_key: slug,
      jurisdiction_kind: 'state',
      origin: 's04-expand',
      schedule: 'ar_court_judicial',
      track_set: 'ar_court_judicial',
      template_seats: 3,
      stagger: [{ group: 'A', seats: 3, every: 6, first: 2026 }],
    }),
  };
})();
const regular = model(false),
  split = model(true);
function sample() {
  const rows = ['Madison', 'Washington'].flatMap((county) =>
    names.map((name, i) => {
      const row = circuitJudge(county, area.name, 'Division ' + String(i + 1), name, day);
      const stored = row && directoryHolderOf(row);
      if (!stored) throw Error('bad fixture');
      return stored;
    }),
  );
  const payload = StoredDirectoriesSchema.parse({
    rows,
    outcomes: { [key]: 'ok' },
    attempted_at: { [key]: at },
  });
  return {
    read: { state: 'AR', source: 'directories' as const, read_on: day, read_at: at, payload },
    now: new Date(at),
    refs: [regular.ref, split.ref],
    records: new Map([regular, split].map((x) => [x.record.slug, x.record])),
    areas: [area],
    blocked: new Set<string>(),
  };
}

it('requires current statewide county coverage and keeps no contact columns', () => {
  const headers = [
    'Name',
    'Address',
    'City',
    'Zip Code',
    'Phone',
    'Fax Number',
    'Judicial Circuit',
    'Division',
  ];
  const table = (county: string) =>
    '<table><caption>' +
    county +
    '</caption><thead><tr>' +
    headers.map((h) => '<th>' + h + '</th>').join('') +
    '</tr></thead><tbody><tr><td class="views-field-title">Hon. Alex "Zed" Example, Jr.</td>' +
    '<td>hidden@example.org</td>'.repeat(5) +
    '<td class="views-field-field-judicial-circuit">Fourth Judicial Circuit</td>' +
    '<td class="views-field-field-judicial-division">Division 1</td></tr></tbody></table>';
  const html = '<h1>Circuit Judges</h1>' + arCounties.map((c) => table(c.name)).join('');
  const rows = circuitRows(html, day);
  expect(rows).toHaveLength(75);
  expect(rows?.[0]?.quote).toContain('Hon. Alex "Zed" Example, Jr.');
  expect(JSON.stringify(rows)).not.toContain('@');
  for (const bad of [
    html.slice(0, -8),
    html.replace('Circuit Judges', 'Former Circuit Judges'),
    html.replace('views-field-title', 'other'),
    html.replace('Hon. Alex', 'Candidate Alex'),
    html.replace('<tbody><tr>', '<tbody><tr hidden>'),
    html.replace('Division</th>', 'Section</th>'),
    html + table('Madison'),
  ])
    expect(circuitRows(bad, day)).toBeNull();
  expect(circuitRows(html, '2026-12-31')).toHaveLength(75);
  expect(circuitRows(html, '2027-01-01')).toHaveLength(75);
  const htmlDiv6 = html.replaceAll('Division 1', 'Division 6');
  expect(circuitRows(htmlDiv6, '2026-12-31')).toHaveLength(75);
  expect(circuitRows(htmlDiv6, '2027-01-01')).toHaveLength(75);
  expect(circuitRows(htmlDiv6, '2027-01-02')).toHaveLength(75);
  expect(circuitRows(htmlDiv6, '2031-01-01')).toBeNull();
  for (const bad of [
    'Former Judge',
    'Acting Officer',
    'Candidate Sample',
    'Retired Sample',
    'Pending Assignment',
    'Vacant Seat',
    'Test @example.net',
    'Judge Elect',
  ])
    expect(circuitJudge('Madison', area.name, 'Division 1', bad, day)).toBeNull();
  expect(
    circuitJudge('Madison', area.name, 'Division 1', 'River Sample, V', day)?.holder,
  ).toMatchObject({ full: 'River Sample, V', suffix: 'v' });
});
it('streams the direct source without redirects and respects refusals', async () => {
  const { ctx } = harness({}, new Date(at));
  const result = await readCircuitJudges({
    ...ctx,
    fetcher: {
      ...ctx.fetcher,
      stream(request) {
        expect(request.url).toBe(AR_CIRCUITS.url);
        expect(request.transientStream).toBe(true);
        expect(request.followRedirect?.(AR_CIRCUITS.url + '/other')).toBe(false);
        return Promise.resolve({ kind: 'challenge' as const, status: 403 });
      },
    },
  });
  expect(result.kind).toBe('refused');
});
it('requires county agreement and keeps each division once, including separately modeled seats', () => {
  const input = sample();
  const holdings = arCircuitSeats(input);
  const full = sample();
  delete full.read.payload.attempted_at;
  expect(arCircuitSeats(full)).toEqual(holdings);
  expect(holdings).toHaveLength(8);
  expect(holdings.filter((h) => h.officeKey === split.record.slug).map((h) => h.seatLabel)).toEqual(
    ['Division 6'],
  );
  expect(holdings.every((h) => !h.since && !h.termEnd && h.proof.checked_at === at)).toBe(true);
  const merged = mergeRosterHolders({
    officeholders: [],
    people: [],
    holdings,
    derived: [],
    seats: new Map(input.refs.map((r) => [r.slug, r.seats])),
  });
  expect(merged.officeholders).toHaveLength(8);
  expect(arCircuitSeats({ ...input, blocked: new Set([split.ref.slug]) })).toHaveLength(7);
  expect(
    arCircuitSeats({ ...input, blocked: new Set(merged.officeholders.map((h) => h.office_key)) }),
  ).toEqual([]);
});
it('holds missing, duplicated, changed or contested circuit assignments', () => {
  const input = sample();
  const rows = input.read.payload.rows;
  const first = rows[0],
    second = rows[1];
  if (!first || !second) throw Error('bad fixture');
  const changed = circuitJudge(first.unit_name, area.name, 'Division 1', 'Different Example', day);
  const other = changed && directoryHolderOf(changed);
  if (!other) throw Error('bad fixture');
  const replacements = [
    other,
    { ...first, name: 'Different Example' },
    { ...first, source_url: AR_CIRCUITS.url + '/archive' },
    { ...first, quote: 'Other evidence' },
    { ...first, role: 'elect' },
    { ...first, seat: 'Division 8' },
    { ...first, roster_party: 'republican' as const },
    { ...first, term_start: day },
    second,
  ];
  for (const substitute of [
    rows.slice(1),
    rows.slice(0, 8),
    [...rows, first],
    ...replacements.map((r) => [r, ...rows.slice(1)]),
  ]) {
    expect(
      arCircuitSeats({
        ...input,
        read: { ...input.read, payload: { ...input.read.payload, rows: substitute } },
      }),
    ).toEqual([]);
  }
  for (const refs of [
    [regular.ref],
    [regular.ref, regular.ref, split.ref],
    [{ ...regular.ref, partisan: true }, split.ref],
    [regular.ref, { ...split.ref, template_key: 'other' }],
  ])
    expect(arCircuitSeats({ ...input, refs })).toEqual([]);
  expect(arCircuitSeats({ ...input, areas: [{ ...area, counties: ['05087', '05089'] }] })).toEqual(
    [],
  );
});
it('never re-dates a failed pass, holds uniform 2026 circuits on Jan 1, and keeps mixed and 2024 circuits unmarked', () => {
  expect(arCircuitOfficeTermEnd(uniform2026.ref)).toBe('2026-12-31');
  expect(arCircuitOfficeTermEnd(regular.ref)).toBeNull();
  expect(arCircuitOfficeTermEnd(split.ref)).toBeNull();
  expect(
    arCircuitOfficeTermEnd({
      ...uniform2026.ref,
      stagger: [{ group: 'A', seats: 3, every: 6, first: 2022 }],
    }),
  ).toBe('2028-12-31');
  expect(
    arCircuitOfficeTermEnd({
      ...uniform2026.ref,
      stagger: [{ group: 'A', seats: 3, every: 6, first: 2024 }],
    }),
  ).toBe('2030-12-31');

  const input = sample(),
    { read } = input;
  expect(arCircuitSeats({ ...input, now: new Date('2026-12-20') })).toEqual([]);
  // Mixed circuit (Fourth Judicial Circuit) and separate Division 6 stay current without marks on Jan 1 and Mar 2.
  expect(arCircuitSeats({ ...input, now: new Date('2026-12-29') })).toHaveLength(8);
  const mixedJan1 = arCircuitSeats({ ...input, now: new Date('2027-01-01') });
  expect(mixedJan1).toHaveLength(8);
  expect(mixedJan1.every((h) => h.termEndedOn === undefined)).toBe(true);
  const mixedMar2 = arCircuitSeats({ ...input, now: new Date('2027-03-02T12:00:00.000Z') });
  expect(mixedMar2).toHaveLength(8);
  expect(mixedMar2.every((h) => h.termEndedOn === undefined)).toBe(true);

  const carried = arCircuitSeats({
    ...input,
    now: new Date('2026-12-29T12:00:00.000Z'),
    read: {
      ...read,
      read_at: '2026-12-29T06:00:00.000Z',
      payload: {
        ...read.payload,
        outcomes: { [key]: 'fetch_error' },
        attempted_at: { [key]: '2026-12-29T06:00:00.000Z' },
        retained_checks: { [key]: at },
      },
    },
  });
  expect(carried).toHaveLength(8);
  expect(carried.every((h) => h.carried === true && h.proof.checked_at === at)).toBe(true);

  // Combine a uniform 2026-cycle circuit (Third Judicial Circuit) with the mixed Fourth Judicial Circuit.
  const thirdNames = ['Morgan Third', 'Taylor Third', 'Casey Third'];
  const thirdRows = ['Jackson', 'Lawrence', 'Randolph', 'Sharp'].flatMap((county) =>
    thirdNames.map((name, i) => {
      const row = circuitJudge(county, area3.name, 'Division ' + String(i + 1), name, '2026-12-30');
      const stored = row && directoryHolderOf(row);
      if (!stored) throw Error('bad fixture');
      return stored;
    }),
  );
  const lateDec = sample();
  lateDec.read.read_on = '2026-12-30';
  lateDec.read.read_at = '2026-12-30T12:00:00.000Z';
  lateDec.read.payload.attempted_at = { [key]: lateDec.read.read_at };
  for (const row of lateDec.read.payload.rows) row.read_on = '2026-12-30';
  lateDec.read.payload.rows.push(...thirdRows);
  lateDec.refs.push(uniform2026.ref);
  lateDec.records.set(uniform2026.record.slug, uniform2026.record);
  lateDec.areas.push(area3);

  // Dec 31: all 11 seats (8 in mixed District 4 + 3 in uniform-2026 District 3) are current and unmarked.
  const dec31 = arCircuitSeats({ ...lateDec, now: new Date('2026-12-31T12:00:00.000Z') });
  expect(dec31).toHaveLength(11);
  expect(dec31.every((h) => h.termEndedOn === undefined)).toBe(true);

  // Jan 1 & Jan 2: ONLY uniform-2026 District 3 enters the 60-day hold; mixed District 4 and Division 6 stay unmarked.
  for (const checkDay of ['2027-01-01T12:00:00.000Z', '2027-01-02T12:00:00.000Z']) {
    const seats = arCircuitSeats({ ...lateDec, now: new Date(checkDay) });
    expect(seats).toHaveLength(11);
    expect(
      seats
        .filter((h) => h.officeKey === uniform2026.record.slug)
        .every((h) => h.termEndedOn === '2026-12-31'),
    ).toBe(true);
    expect(
      seats
        .filter((h) => h.officeKey !== uniform2026.record.slug)
        .every((h) => h.termEndedOn === undefined),
    ).toBe(true);
  }

  // On day 61 (2027-03-02), uniform-2026 District 3 expires while mixed District 4 and Division 6 remain seated.
  const mar2 = arCircuitSeats({ ...lateDec, now: new Date('2027-03-02T12:00:00.000Z') });
  expect(mar2).toHaveLength(8);
  expect(mar2.some((h) => h.officeKey === uniform2026.record.slug)).toBe(false);
  expect(mar2.every((h) => h.termEndedOn === undefined)).toBe(true);
  for (const change of [
    { outcomes: { [key]: 'fetch_error' } },
    { attempted_at: {} },
    { retained_checks: { [key]: at } },
  ])
    expect(
      arCircuitSeats({ ...input, read: { ...read, payload: { ...read.payload, ...change } } }),
    ).toEqual([]);
});
