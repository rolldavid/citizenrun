import { txPersonnel } from './tx-courts.ts';
import { readTexasStatutoryJudges, txStatutoryRows, txStatutorySeat } from './tx-statutory.ts';
import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { RunContext } from '../../lib/runner.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  readTexasDistrictJudges,
  txCurrentJudges,
  txDistrictId,
  txPrintedJudges,
} from './tx-district.ts';
const today = '2026-12-20';
const line = (x: number, y: number, str: string) => ({ x, y, str, width: 20 });
const page = [
  line(22, 660, '11'),
  line(55, 660, 'Harris'),
  line(117, 660, 'Avery A. Example'),
  line(22, 620, '12A'),
  line(55, 620, 'Cooke'),
  line(117, 620, 'Other Example'),
  line(324, 660, '21'),
  line(357, 660, 'Lee'),
  line(419, 660, 'Sam Sample'),
  line(357, 650, 'Bastrop'),
];
const header = 'Court Type|Court|County|Name|Title|Address|Phone|AJR';
const single =
  'District|11th District Court|Harris|Avery A. Example|Judge|private@example.org|private|1';
const multi = 'District|21st District Court|Bastrop|Sam Sample|Judge|private|private|2';
function table(...rows: string[]) {
  return (
    '<table id="tblSearchResults">' +
    [header, ...rows]
      .map((r) => '<tr><td>' + r.replaceAll('|', '</td><td>') + '</td></tr>')
      .join('') +
    '</table>'
  );
}
const read = (...lines: string[]) =>
  [...(txCurrentJudges(table(...lines), txPrintedJudges([page]), today)?.values() ?? [])].filter(
    (r) => r !== null,
  );
it('restricts live judges to exact numbered districts and listed counties in the reviewed edition', () => {
  const rows = read(single, multi);
  expect(rows.map((r) => r.seat)).toEqual(['11th District Court', '21st District Court']);
  expect(rows.every((r) => !r.termStart && !r.termEnd && !r.asOf)).toBe(true);
  expect(JSON.stringify(rows)).not.toMatch(/private|example.org/);
  for (const bad of [
    single.replace('11th', '11st'),
    single.replace('District|', 'County|'),
    single.replace('Harris', 'Cooke'),
    single.replace('Judge', 'Associate Judge'),
    single.replace('District Court', 'Criminal District Court'),
    single.replace('A.', 'B.'),
    single.replace('Avery A. Example', 'Vacant'),
  ]) {
    expect(read(bad)).toEqual([]);
  }
  expect(read(single, single.replace('A.', 'B.'))).toEqual([]);
  expect(txPrintedJudges([page, page]).get('11')).toBe(null);
  expect(
    txCurrentJudges(table(single).replace('Name', 'Candidate'), txPrintedJudges([page]), today),
  ).toBe(null);
  expect(txCurrentJudges(table(single) + table(multi), txPrintedJudges([page]), today)).toBe(null);
  expect(txDistrictId('48th District Court')).toBe(null);
  expect(txDistrictId('111th District Court')).toBe('111');
  expect(txDistrictId('003rd District Court')).toBe(null);
  const suffixBook = txPrintedJudges([
    page.map((i) => (i.str === 'Sam Sample' ? { ...i, str: 'Sam Sample, Jr.' } : i)),
  ]);
  const matched = [
    ...(txCurrentJudges(
      table(multi.replace('Sam Sample', 'Sam Sample Jr')),
      suffixBook,
      today,
    )?.values() ?? []),
  ].filter((r) => r !== null);
  expect(matched).toHaveLength(1);
  expect(matched[0]?.holder).toMatchObject({ full: 'Sam Sample Jr', suffix: 'jr' });
  expect(
    [...(txCurrentJudges(table(multi), suffixBook, today)?.values() ?? [])].filter(
      (r) => r !== null,
    ),
  ).toEqual([]);
});
function model() {
  const rows = read(single, multi)
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const state = jurisdiction('state:TX', { state: 'TX', kind: 'state', name: 'Texas' });
  const counties = ['Harris', 'Bastrop'].map((name, i) =>
    jurisdiction('census:99000' + String(i), {
      state: 'TX',
      kind: 'county',
      name: name + ' County',
      census_active: true,
    }),
  );
  const offices = ['11th', '21st'].map((label, i) =>
    office('test-trial-' + String(i), {
      jurisdiction_key: 'state:TX',
      title: 'District Judge, ' + label + ' Judicial District',
      office_type_id: 'trial-judge',
      seats: 1,
      district_key: 'county_union:TX:' + (i ? 'judicial-district-21' : 'harris-county'),
    }),
  );
  const refs = offices.map((o, i) =>
    officeRef(o.slug, {
      jurisdiction_key: 'state:TX',
      office_type_id: o.office_type_id,
      district_key: o.district_key,
      template_key: i ? 'district-judge-21' : 'district-judge-11',
    }),
  );
  return {
    today,
    checkedAt: today + 'T12:00:00.000Z',
    rows,
    units: [state, ...counties],
    refs,
    records: new Map(offices.map((o) => [o.slug, o])),
    offices: offices.map(bodyOfficeOf),
  };
}
it('places only on the exact single-seat state trial court, including multi-county districts', () => {
  const m = model();
  expect(placeDirectoryRows(m).holdings.map((h) => h.officeKey)).toEqual(
    m.offices.map((o) => o.slug),
  );
  for (const change of [
    { jurisdiction_key: 'state:OK' },
    { template_key: 'district-judge-12' },
    { seats: 2 },
    { district_key: 'county_union:TX:judicial-district-2' },
    { office_type_id: 'county-executive' },
    { county_geoid: '48001' },
  ]) {
    expect(
      placeDirectoryRows({ ...m, refs: m.refs.map((r) => ({ ...r, ...change })) }).holdings,
    ).toEqual([]);
  }
  for (const change of [
    { quote: 'Judge' },
    { source_url: 'https://example.org/' },
    { term_start: '2026' },
    { read_on: '2026-12-21' },
    { first: 'Other' },
    { office_title: 'County Judge' },
  ]) {
    expect(
      placeDirectoryRows({ ...m, rows: m.rows.map((r) => ({ ...r, ...change })) }).holdings,
    ).toEqual([]);
  }
  expect(placeDirectoryRows({ ...m, today: '2026-12-28' }).holdings).toHaveLength(2);
  for (const input of [
    { rows: m.rows.concat(m.rows) },
    { refs: m.refs.concat(m.refs) },
    { units: m.units.slice(1) },
    { today: '2028-11-07' },
  ]) {
    expect(placeDirectoryRows({ ...m, ...input }).holdings).toEqual([]);
  }
});
it('stops before fetching after the district court period ends and refuses a changed printed file', async () => {
  expect((await readTexasDistrictJudges({ today: '2028-11-07' } as RunContext)).kind).toBe(
    'not_found',
  );
  const ctx = {
    today,
    fetcher: {
      async stream(
        req: { url: string; transientStream: boolean },
        consume: (b: Uint8Array[]) => Promise<void>,
      ) {
        expect(req.transientStream).toBe(true);
        await consume([Uint8Array.of(2)]);
        return { kind: 'streamed', status: 200, aborted: false, finalUrl: req.url };
      },
    },
  } as unknown as RunContext;
  expect((await readTexasDistrictJudges(ctx)).kind).toBe('format');
});

const lawOne =
  'County|County Court at Law No. 1|Harris|Jordan Sample|Judge|private@example.org|private|1';
const lawTwo =
  'County|County Court at Law No. 2|Harris|Morgan Example|Judge|private@example.org|private|1';
function indexed(county = 'Harris') {
  return (
    txPersonnel(
      [
        [
          line(285, 732, 'Harris'),
          line(254, 710, 'County Seat: Example'),
          line(35, 670, 'County Court at Law No. 1'),
          line(184, 670, 'Jordan Sample'),
        ],
        [
          line(287, 732, county),
          line(35, 653, 'County Court at Law No. 2'),
          line(184, 653, 'Morgan Example'),
        ],
      ],
      (s) => txStatutorySeat(s) !== null,
    )?.courts ?? []
  );
}
it('requires the same county, regular judge, court label and full name for each seat in the two directories', async () => {
  const data = txStatutoryRows(table(lawOne, lawTwo), indexed(), today);
  expect(data?.rows).toHaveLength(2);
  expect(JSON.stringify(data)).not.toContain('private');
  expect(indexed('Other')).toHaveLength(1);
  expect(txStatutoryRows(table(lawOne, lawTwo), indexed('Other'), today)?.rows).toEqual([]);
  for (const second of [
    lawOne,
    lawTwo.replace('Harris', 'Dallas'),
    lawTwo.replace('Morgan', 'Avery'),
    lawTwo.replace('Judge', 'Associate Judge'),
    lawTwo.replace('County Court at Law', 'County Court'),
    lawTwo.replace('No. 2', 'No. 2 & Probate Court'),
  ]) {
    expect(txStatutoryRows(table(lawOne, second), indexed(), today)?.rows).toEqual([]);
  }
  expect((await readTexasStatutoryJudges({ today: '2028-11-07' } as RunContext)).kind).toBe(
    'not_found',
  );
});
it('binds only complete sets of distinct statutory seats on a matching county-wide trial office', () => {
  const data = txStatutoryRows(table(lawOne, lawTwo), indexed(), today);
  const rows = (data?.rows ?? []).map(directoryHolderOf).filter((r) => r !== null);
  const o = office('test-law', {
    jurisdiction_key: 'state:TX',
    title: 'Harris County Court at Law Judge',
    office_type_id: 'trial-judge',
    seats: 2,
    district_key: 'county_union:TX:harris-county',
  });
  const ref = officeRef(o.slug, {
    jurisdiction_key: o.jurisdiction_key,
    office_type_id: o.office_type_id,
    district_key: o.district_key,
    seats: o.seats,
    template_key: 'county-court-at-law-harris',
  });
  const m = {
    ...model(),
    rows,
    offices: [bodyOfficeOf(o)],
    refs: [ref],
    records: new Map([[o.slug, o]]),
  };
  expect(placeDirectoryRows(m).holdings.map((h) => h.seatLabel)).toEqual([
    'County Court at Law No. 1',
    'County Court at Law No. 2',
  ]);
  for (const input of [
    { rows: rows.slice(0, 1) },
    { rows: rows.slice(0, 1).concat(rows.slice(0, 1)) },
    { refs: [{ ...ref, seats: 1 }] },
    { refs: [{ ...ref, district_key: 'county_union:TX:dallas-county' }] },
    { refs: [{ ...ref, template_key: 'probate-court-harris' }] },
    { refs: [ref, ref] },
    { records: new Map([[o.slug, { ...o, placeholder: true }]]) },
  ]) {
    expect(placeDirectoryRows({ ...m, ...input }).holdings).toEqual([]);
  }
});
