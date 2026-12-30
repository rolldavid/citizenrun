import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { RunContext } from '../../lib/runner.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { arCounties, arJudiciary, arProfile, readArkansas } from './ar.ts';
const today = '2026-12-20';
const testCounty = arCounties.find((s) => s.fips === '05001');
if (!testCounty) throw new Error('Missing test county');
const site = testCounty;
const blank = '<td>private@example.org</td>';
function judge(title: string, name: string) {
  return (
    '<tr><td class="views-field-field-position-county-staff">' +
    title +
    '</td><td class="views-field-title">' +
    name +
    '</td>' +
    blank.repeat(4) +
    '<td class="views-field-field-county">Arkansas</td></tr>'
  );
}
const judges =
  '<h1>County Judges &amp; County Clerks</h1><table>' +
  judge('Judge', 'Avery Example') +
  judge('Clerk', 'Other Fixture') +
  '</table>';
const circuit = '<tr><td class="views-field-title">Jordan Sample</td>' + blank.repeat(6) + '</tr>';
const clerks = '<h1>Circuit Clerks</h1><table><caption>Arkansas</caption>' + circuit + '</table>';
const listed = (role: string, name: string) =>
  '<p><strong>' + role + '</strong><br>' + name + '<br>private@example.org</p>';
const html =
  '<title>Arkansas | Association of Arkansas Counties</title><h2>Arkansas County</h2><div class="content-grid">' +
  listed('County Judge', 'Avery Example') +
  listed('County Clerk', 'Other Fixture') +
  listed('County Circuit Clerk', 'Jordan Sample') +
  '</div>';
function read(doc = html, first = judges, second = clerks) {
  const book = arJudiciary(first, second);
  if (!book) throw new Error('Missing fixture');
  return arProfile(doc, site, book, today);
}
function roles(doc = html, first = judges, second = clerks) {
  const r = read(doc, first, second);
  if (r.kind !== 'ok') throw new Error(r.kind);
  return r.rows.map((v) => v.officeTitle);
}
it('reads only standalone confirmed officers and drops all non-office text', () => {
  expect(new Set(arCounties.map((s) => s.fips)).size).toBe(75);
  expect(new Set(arCounties.map((s) => s.url)).size).toBe(75);
  const r = read();
  expect(roles()).toEqual(['County Judge', 'County Circuit Clerk']);
  expect(JSON.stringify(r)).not.toMatch(/private|example.org|Other Fixture/);
  if (r.kind === 'ok')
    expect(r.rows.every((v) => !v.termStart && !v.termEnd && !v.asOf)).toBe(true);
  expect(
    roles(html.replace('County Circuit Clerk', 'County Circuit Clerk / County Clerk')),
  ).toEqual(['County Judge']);
  expect(roles(html.replace('Jordan Sample', 'Jordan A. Sample'))).toEqual(['County Judge']);
  expect(roles(html, judges, clerks.replace('Arkansas', 'Benton'))).toEqual(['County Judge']);
  expect(roles(html, judges, clerks.replace(circuit, circuit + circuit))).toEqual(['County Judge']);
  expect(
    roles(html, judges.replace('</table>', judge('Judge', 'Taylor Test') + '</table>')),
  ).toEqual(['County Circuit Clerk']);
  expect(
    roles(
      html.replace('Avery Example', 'Vacant Position'),
      judges.replace('Avery Example', 'Vacant Position'),
    ),
  ).toEqual(['County Circuit Clerk']);
  expect(read(html.replace('Arkansas County', 'Benton County')).kind).toBe('format');
  expect(read(html + '<a href="/terms">Terms</a>').kind).toBe('terms_refused');
  expect(arJudiciary(judges, clerks.replace('Circuit Clerks', 'County Clerks'))).toBeNull();
});
it('binds exact titles to a single active county and refuses stale, mismatched or duplicated rows', () => {
  const parsed = read();
  if (parsed.kind !== 'ok') throw new Error(parsed.kind);
  const rows = parsed.rows.map(directoryHolderOf).filter((r) => r !== null);
  const unit = jurisdiction('census:990000', {
    name: site.county,
    kind: 'county',
    state: 'AR',
    census_active: true,
  });
  const specs = [
    ['Judge', 'county-executive', 'county-judge'],
    ['Circuit Clerk', 'county-row-other', 'circuit-clerk'],
  ] as const;
  const offices = specs.map(([label, type, key]) =>
    office(key, {
      jurisdiction_key: unit.source_key,
      office_type_id: type,
      title: site.county + ' ' + label,
      seats: 1,
      district_key: 'tiger:county:' + site.fips,
    }),
  );
  const refs = offices.map((o) =>
    officeRef(o.slug, {
      jurisdiction_kind: 'county',
      jurisdiction_key: unit.source_key,
      office_type_id: o.office_type_id,
      template_key: o.slug,
      county_geoid: site.fips,
      district_key: o.district_key,
    }),
  );
  const m = {
    today,
    checkedAt: today + 'T12:00:00.000Z',
    units: [unit],
    rows,
    refs,
    offices: offices.map(bodyOfficeOf),
    records: new Map(offices.map((o) => [o.slug, o])),
  };
  expect(placeDirectoryRows(m).holdings.map((h) => h.officeKey)).toEqual([
    'county-judge',
    'circuit-clerk',
  ]);
  for (const change of [
    { county_geoid: '05003' },
    { seats: 2 },
    { district_key: 'tiger:county:05003' },
    { office_type_id: 'trial-judge' },
    { template_key: 'county-clerk' },
  ]) {
    expect(
      placeDirectoryRows({ ...m, refs: refs.map((r) => ({ ...r, ...change })) }).holdings,
    ).toEqual([]);
  }
  for (const change of [
    { read_on: '2026-12-21' },
    { source_url: 'https://example.org/' },
    { quote: 'Someone Else' },
    { seat: 'District 1' },
    { last: 'Wrong' },
    { office_title: 'County Clerk' },
  ]) {
    expect(
      placeDirectoryRows({ ...m, rows: rows.map((r) => ({ ...r, ...change })) }).holdings,
    ).toEqual([]);
  }
  expect(placeDirectoryRows({ ...m, today: '2026-12-28' }).holdings).toHaveLength(2);
  const heldJan1 = placeDirectoryRows({ ...m, today: '2027-01-01' }).holdings;
  expect(heldJan1).toHaveLength(2);
  expect(heldJan1.every((h) => h.termEndedOn === '2026-12-31')).toBe(true);
  // Incumbents first seen before handover remain held on Jan 5 and expire on Mar 2;
  // newly sworn officers first appearing after Dec 31 are seated as current on Jan 5.
  const jan5Book = arJudiciary(judges, clerks);
  if (!jan5Book) throw new Error('Missing fixture');
  const jan5Parsed = arProfile(html, site, jan5Book, '2027-01-05');
  if (jan5Parsed.kind !== 'ok') throw new Error(jan5Parsed.kind);
  const jan5Rows = jan5Parsed.rows.map(directoryHolderOf).filter((r) => r !== null);
  const currentNewJan5 = placeDirectoryRows({
    ...m,
    rows: jan5Rows,
    today: '2027-01-05',
    checkedAt: '2027-01-05T12:00:00.000Z',
  }).holdings;
  expect(currentNewJan5).toHaveLength(2);
  expect(currentNewJan5.every((h) => h.termEndedOn === undefined)).toBe(true);
  const priorIncumbentJan5Rows = jan5Rows.map((r) => ({ ...r, first_seen_on: '2026-12-28' }));
  const heldJan5 = placeDirectoryRows({
    ...m,
    rows: priorIncumbentJan5Rows,
    today: '2027-01-05',
    checkedAt: '2027-01-05T12:00:00.000Z',
  }).holdings;
  expect(heldJan5).toHaveLength(2);
  expect(heldJan5.every((h) => h.termEndedOn === '2026-12-31')).toBe(true);
  expect(
    placeDirectoryRows({
      ...m,
      rows: priorIncumbentJan5Rows,
      today: '2027-03-02',
      checkedAt: '2027-03-02T12:00:00.000Z',
    }).holdings,
  ).toEqual([]);
  // Newly sworn 2027-2030 officers remain seated past the 60-day post-turnover hold window.
  const currentNewMar2 = placeDirectoryRows({
    ...m,
    rows: jan5Rows,
    today: '2027-03-02',
    checkedAt: '2027-03-02T12:00:00.000Z',
  }).holdings;
  expect(currentNewMar2).toHaveLength(2);
  expect(currentNewMar2.every((h) => h.termEndedOn === undefined)).toBe(true);
  for (const change of [
    { rows: rows.concat(rows) },
    { units: [unit, unit] },
    { refs: refs.concat(refs) },
    { today: '2027-03-02' },
  ])
    expect(placeDirectoryRows({ ...m, ...change }).holdings).toEqual([]);
});
it('shares the two statewide reads per run and keeps reading across the January turnover', async () => {
  let calls = 0;
  const makeCtx = (date: string) =>
    ({
      today: date,
      fetcher: {
        async stream(
          req: { url: string; transientStream: boolean },
          consume: (b: Uint8Array[]) => Promise<void>,
        ) {
          calls++;
          expect(req.transientStream).toBe(true);
          await consume([Buffer.from(calls % 2 === 1 ? judges : clerks)]);
          return { kind: 'streamed', status: 200, aborted: false, finalUrl: req.url };
        },
      },
    }) as unknown as RunContext;
  const ctx = makeCtx(today);
  expect((await readArkansas(ctx, site)).kind).toBe('format');
  expect((await readArkansas(ctx, site)).kind).toBe('format');
  expect(calls).toBe(2);
  expect((await readArkansas(makeCtx('2027-01-01'), site)).kind).toBe('format');
  expect((await readArkansas(makeCtx('2027-01-02'), site)).kind).toBe('format');
  expect((await readArkansas(makeCtx('2027-01-10'), site)).kind).toBe('format');
  expect(calls).toBe(8);
  expect((await readArkansas(makeCtx('2026-12-19'), site)).kind).toBe('not_found');
});
