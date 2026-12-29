import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { RunContext } from '../../lib/runner.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  TX_COURTS,
  txCourtPeriod,
  txDistrictCourtPeriod,
  txStatutoryCourtPeriod,
  txCourtName,
  txElected,
  txPersonnel,
  txClerkNames,
  txConfirmed,
  readTexasCountyCourts,
} from './tx-courts.ts';
const today = '2026-12-20',
  checkedAt = today + 'T15:00:00.000Z';
const line = (x: number, y: number, str: string) => ({ x, y, str, width: 20 });
function courts() {
  const page = [
    line(287, 721, 'Anderson'),
    line(244, 699, 'County Seat: Example'),
    line(35, 652, 'County Court'),
    line(184, 652, 'Alex Sample'),
    line(35, 642, 'County Court at Law'),
    line(184, 642, 'Other Judge'),
    line(35, 620, 'County Clerk'),
    line(184, 619, 'Avery Example'),
    line(290, 620, 'private@example.org'),
    line(35, 605, 'District Clerk'),
    line(184, 605, 'Riley Fixture'),
  ];
  const personnel = txPersonnel([page])?.result ?? [];
  const index = txClerkNames([
    [
      line(54, 725, 'Example, Avery'),
      line(156, 725, 'Co Clk, Anderson'),
      line(342, 516, 'Fixture, Riley'),
      line(444, 516, 'Dist Clk, Anderson'),
    ],
  ]);
  return { personnel, index };
}
function html(role: string, name: string) {
  const badge = role === 'County Judge' ? 'County judge' : 'County clerk';
  return (
    '<h1>Election Officials, Voter Registrars, and Office Holders</h1><select><option value="' +
    badge +
    '">' +
    badge +
    ' (254)</option></select>' +
    ['Anderson County', 'Andrews County', 'Sample County', 'Fixture County']
      .map(
        (county) =>
          '<div class="election-official-page"><div class="card"><div class="ctop"><span class="badge">' +
          badge +
          '</span></div><h3 class="official-county">' +
          county +
          '</h3><p class="official-name">' +
          name +
          '</p><div class="official-title">' +
          role +
          '</div><div class="official-address">private@example.org</div></div></div>',
      )
      .join('')
  );
}
function current() {
  const judge = txElected(html('County Judge', 'Alex Sample'), 'County Judge', 5);
  const clerk = txElected(html('County Clerk', 'Avery Example'), 'County Clerk', 5);
  if (!judge?.[0] || !clerk?.[0]) throw Error('fixture');
  return [judge[0], clerk[0]] as const;
}
it('uses only exact county and title matches and leaves contact data and term dates out', () => {
  const { personnel, index } = courts();
  const entries = txConfirmed(personnel, index, current(), today);
  expect(entries.map((e) => e.officeTitle)).toEqual([
    'County Judge',
    'County Clerk',
    'District Clerk',
  ]);
  expect(entries[0]?.sourceUrl).toContain('?role=County%20judge&page=5');
  expect(entries[2]?.sourceUrl).toContain('personnel-by-county.pdf#page=1');
  expect(entries.every((e) => !e.asOf && !e.termStart && !e.termEnd)).toBe(true);
  expect(JSON.stringify(entries)).not.toMatch(/private|example.org|at Law|Other/);
  const [judge, clerk] = current();
  for (const changed of [
    { ...clerk, county: 'Other County' },
    { ...clerk, holder: null },
    { ...clerk, holder: txCourtName('Avery B. Example') },
  ]) {
    expect(
      txConfirmed(personnel, index, [judge, changed], today).map((e) => e.officeTitle),
    ).toEqual(['County Judge']);
  }
  expect(txConfirmed(personnel, index, [judge, clerk, clerk], today)).toHaveLength(1);
  const combined = personnel.map((r) =>
    r.role === 'District Clerk' ? { ...r, holder: clerk.holder } : r,
  );
  expect(txConfirmed(combined, index, current(), today)).toHaveLength(1);
  expect(txConfirmed(personnel, [], current(), today)).toHaveLength(1);
  expect(txConfirmed(personnel, index, [judge, judge, clerk], today)).toHaveLength(2);
  const suffixedPersonnel = personnel.map((r) =>
    r.role === 'District Clerk' ? { ...r, holder: txCourtName('Riley Fixture Jr.') } : r,
  );
  const suffixedIndex = txClerkNames([
    [
      line(54, 725, 'Example, Avery'),
      line(156, 725, 'Co Clk, Anderson'),
      line(342, 516, 'Fixture, Riley, JR.'),
      line(444, 516, 'Dist Clk, Anderson'),
    ],
  ]);
  expect(txConfirmed(suffixedPersonnel, suffixedIndex, current(), today)).toHaveLength(3);
  const badIndex = txClerkNames([
    [line(342, 516, 'Fixture, Riley, Deputy'), line(444, 516, 'Dist Clk, Anderson')],
  ]);
  expect(badIndex[0]?.holder).toBeNull();
  expect(txConfirmed(personnel, suffixedIndex, current(), today)).toHaveLength(2);
});
it('rejects incomplete pages, joint roles, missing headers and ambiguous names', () => {
  const joint = html('District & County Clerk', 'Avery Example');
  expect(txElected(joint, 'County Clerk', 5)?.every((r) => r.holder === null)).toBe(true);
  expect(txElected(joint, 'County Clerk', 0)).toBeNull();
  expect(txElected(joint, 'County Judge', 5)).toBeNull();
  expect(txElected(joint.replace('(254)', '(251)'), 'County Clerk', 5)).toBeNull();
  expect(txPersonnel([[line(263, 701, 'County Seat: Sample')]])).toBeNull();
  expect(
    txPersonnel([[line(35, 605, 'District Clerk'), line(184, 605, 'Riley Fixture')]])?.result,
  ).toEqual([]);
  for (const value of [
    'Interim Officer',
    'Vacant Seat',
    'County Judge',
    'Private Name 42',
    'Alex Test, Avery Sample',
    'Sample @example.org',
  ])
    expect(txCourtName(value)).toBeNull();
});
function model() {
  const { personnel, index } = courts();
  const rows = txConfirmed(personnel, index, current(), today)
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const unit = jurisdiction('census:990001', {
    state: 'TX',
    kind: 'county',
    name: 'Anderson County',
    census_active: true,
  });
  const offices = (
    [
      ['Judge', 'county-executive'],
      ['Clerk', 'county-clerk'],
      ['District Clerk', 'county-row-other'],
    ] as const
  ).map(([suffix, type], i) =>
    office('test-office-' + String(i), {
      title: unit.name + ' ' + suffix,
      office_type_id: type,
      district_key: 'tiger:county:48001',
      seats: 1,
      jurisdiction_key: unit.source_key,
    }),
  );
  const refs = offices.map((r, i) =>
    officeRef(r.slug, {
      jurisdiction_key: r.jurisdiction_key,
      jurisdiction_kind: 'county',
      office_type_id: r.office_type_id,
      template_key: ['county-judge', 'county-clerk', 'district-clerk'][i] ?? null,
      county_geoid: '48001',
      district_key: r.district_key,
      seats: 1,
    }),
  );
  return {
    rows,
    refs,
    units: [unit],
    offices: offices.map(bodyOfficeOf),
    records: new Map(offices.map((o) => [o.slug, o])),
    today,
    checkedAt,
  };
}
it('requires the active county, matching FIPS boundary, title, source and capacity and stops on turnover', () => {
  const m = model();
  expect(placeDirectoryRows(m).holdings.map((h) => h.officeKey)).toEqual(
    m.offices.map((o) => o.slug),
  );
  for (const change of [
    { county_geoid: '48003', district_key: 'tiger:county:48003' },
    { county_geoid: null },
    { seats: 2 },
    { template_key: 'other' },
    { office_type_id: 'trial-judge' },
  ]) {
    const refs = m.refs.map((r, i) => (i ? r : { ...r, ...change }));
    expect(placeDirectoryRows({ ...m, refs }).holdings.length).toBeLessThan(3);
  }
  for (const change of [
    { source_url: 'https://example.org/' },
    { read_on: '2026-12-21' },
    { first: 'Other' },
    { term_end: '2028' },
    { quote: 'Other' },
  ]) {
    const rows = m.rows.map((r) => ({ ...r, ...change }));
    expect(placeDirectoryRows({ ...m, rows }).holdings).toEqual([]);
  }
  expect(placeDirectoryRows({ ...m, rows: [...m.rows, ...m.rows] }).holdings).toEqual([]);
  expect(placeDirectoryRows({ ...m, refs: [] }).holdings).toEqual([]);
  expect(placeDirectoryRows({ ...m, today: '2026-12-28' }).holdings).toHaveLength(3);
  const heldJan1 = placeDirectoryRows({ ...m, today: '2027-01-01' }).holdings;
  expect(heldJan1).toHaveLength(3);
  expect(heldJan1.every((h) => h.termEndedOn === '2026-12-31')).toBe(true);
  // Incumbents first seen before handover remain held on Jan 5 and expire on Mar 2;
  // newly sworn officers first appearing after Dec 31 are seated as current on Jan 5.
  const jan5Rows = txConfirmed(courts().personnel, courts().index, current(), '2027-01-05')
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const currentNewJan5 = placeDirectoryRows({
    ...m,
    rows: jan5Rows,
    today: '2027-01-05',
    checkedAt: '2027-01-05T15:00:00.000Z',
  }).holdings;
  expect(currentNewJan5).toHaveLength(3);
  expect(currentNewJan5.every((h) => h.termEndedOn === undefined)).toBe(true);
  const priorIncumbentJan5Rows = jan5Rows.map((r) => ({ ...r, first_seen_on: '2026-12-28' }));
  const heldJan5 = placeDirectoryRows({
    ...m,
    rows: priorIncumbentJan5Rows,
    today: '2027-01-05',
    checkedAt: '2027-01-05T15:00:00.000Z',
  }).holdings;
  expect(heldJan5).toHaveLength(3);
  expect(heldJan5.every((h) => h.termEndedOn === '2026-12-31')).toBe(true);
  expect(
    placeDirectoryRows({
      ...m,
      rows: priorIncumbentJan5Rows,
      today: '2027-03-02',
      checkedAt: '2027-03-02T15:00:00.000Z',
    }).holdings,
  ).toEqual([]);
  expect(placeDirectoryRows({ ...m, today: '2027-03-02' }).holdings).toEqual([]);
});
it('accepts a clerks PDF served one byte longer and keeps reading past January 1', async () => {
  expect(txCourtPeriod('2026-12-31')).toBe(true);
  expect(txCourtPeriod('2027-01-01')).toBe(true);
  expect(txCourtPeriod('2027-01-10')).toBe(true);
  expect(txCourtPeriod('2026-12-19')).toBe(false);
  expect(txDistrictCourtPeriod('2027-01-01')).toBe(true);
  expect(txDistrictCourtPeriod('2028-11-06')).toBe(true);
  expect(txDistrictCourtPeriod('2028-11-07')).toBe(false);
  expect(txStatutoryCourtPeriod('2027-01-01')).toBe(true);
  expect(txStatutoryCourtPeriod('2028-11-06')).toBe(true);
  expect(txStatutoryCourtPeriod('2028-11-07')).toBe(false);
  expect((await readTexasCountyCourts({ today: '2026-12-19' } as RunContext)).kind).toBe(
    'not_found',
  );
  const badCtx = {
    today,
    fetcher: {
      async stream(
        req: { url: string; transientStream: boolean },
        consume: (b: Uint8Array[]) => Promise<void>,
      ) {
        expect(req.transientStream).toBe(true);
        await consume([Uint8Array.of(3)]);
        return { kind: 'streamed', status: 200, finalUrl: req.url, aborted: false };
      },
    },
  } as unknown as RunContext;
  expect(await readTexasCountyCourts(badCtx)).toMatchObject({
    kind: 'format',
    directory: TX_COURTS,
  });

  // Build a complete 254-county fixture and serve the clerks PDF both at base length and 1 byte longer.
  const countyNames = Array.from({ length: 254 }, (_, i) => {
    const a = String.fromCharCode(65 + Math.floor(i / 26));
    const b = String.fromCharCode(65 + (i % 26));
    return `Sample${a}${b}`;
  });
  const personnelPages = [
    countyNames.flatMap((c, i) => {
      const baseY = 10000 - i * 35;
      return [
        line(220, baseY + 22, c),
        line(220, baseY, `County Seat: ${c}`),
        line(35, baseY - 10, 'County Court'),
        line(184, baseY - 10, 'Alex Sample'),
        line(35, baseY - 20, 'County Clerk'),
        line(184, baseY - 20, 'Avery Example'),
        line(35, baseY - 30, 'District Clerk'),
        line(184, baseY - 30, 'Riley Fixture'),
      ];
    }),
  ];
  const clerkPages = [
    countyNames.flatMap((c, i) => [
      line(54, 10000 - i * 10, 'Example, Avery'),
      line(156, 10000 - i * 10, `Co Clk, ${c}`),
      line(342, 10000 - i * 10, 'Fixture, Riley'),
      line(444, 10000 - i * 10, `Dist Clk, ${c}`),
    ]),
  ];
  const sosHtml = (role: 'County Judge' | 'County Clerk', pageNum: number) => {
    const badge = role === 'County Judge' ? 'County judge' : 'County clerk';
    const slice = countyNames.slice(pageNum * 50, pageNum === 5 ? 254 : (pageNum + 1) * 50);
    const holder = role === 'County Judge' ? 'Alex Sample' : 'Avery Example';
    return (
      `<h1>Election Officials, Voter Registrars, and Office Holders</h1><select><option value="${badge}">${badge} (254)</option></select>` +
      slice
        .map(
          (c) =>
            `<div class="election-official-page"><div class="card"><div class="ctop"><span class="badge">${badge}</span></div><h3 class="official-county">${c} County</h3><p class="official-name">${holder}</p><div class="official-title">${role}</div></div></div>`,
        )
        .join('')
    );
  };
  const runWithClerksSuffix = async (date: string, suffix: string) => {
    const personnelToken = Buffer.from('%PDF-personnel');
    const clerksToken = Buffer.from('%PDF-clerks' + suffix);
    const ctx = {
      today: date,
      log: { info: () => undefined, warn: () => undefined },
      fetcher: {
        async stream(
          req: { url: string; transientStream: boolean },
          consume: (b: Uint8Array[]) => Promise<void>,
        ) {
          let payload: Buffer;
          if (req.url.endsWith('personnel-by-county.pdf')) payload = personnelToken;
          else if (req.url.endsWith('district-county-clerks.pdf')) payload = clerksToken;
          else {
            const parsedUrl = new URL(req.url);
            const roleParam = parsedUrl.searchParams.get('role');
            const pageNum = Number(parsedUrl.searchParams.get('page'));
            payload = Buffer.from(
              sosHtml(roleParam === 'County judge' ? 'County Judge' : 'County Clerk', pageNum),
            );
          }
          await consume([payload]);
          return { kind: 'streamed', status: 200, finalUrl: req.url, aborted: false };
        },
      },
    } as unknown as RunContext;
    return readTexasCountyCourts(ctx, (bytes) =>
      Promise.resolve(
        Buffer.from(bytes).toString('utf8').startsWith('%PDF-clerks') ? clerkPages : personnelPages,
      ),
    );
  };
  const base = await runWithClerksSuffix('2027-01-05', '');
  const longer = await runWithClerksSuffix('2027-01-05', '\n');
  expect(base.kind).toBe('ok');
  expect(longer.kind).toBe('ok');
  if (base.kind === 'ok' && longer.kind === 'ok') {
    expect(longer.rows).toHaveLength(254 * 3);
    expect(longer.rows).toEqual(base.rows);
  }
});

it('reads role labels in another letter case beside an extra option with the count 0', () => {
  const lower = html('County Judge', 'Alex Sample');
  const upper = lower
    .replaceAll('County judge', 'County Judge')
    .replace('<select>', '<select><option value="County judge">County judge (0)</option>');
  expect(txElected(upper, 'County Judge', 5)).toEqual(txElected(lower, 'County Judge', 5));
  expect(txElected(upper, 'County Judge', 5)).toHaveLength(4);
  expect(txElected(upper.replace('(254)', '(251)'), 'County Judge', 5)).toBeNull();
  expect(txElected(upper, 'County Clerk', 5)).toBeNull();
});

it('carries a county onto a continuation page when the top heading repeats its name', () => {
  const page1 = [
    line(287, 721, 'Anderson'),
    line(244, 699, 'County Seat: Example'),
    line(35, 652, 'County Court'),
    line(184, 652, 'Alex Sample'),
    line(35, 620, 'County Clerk'),
    line(184, 619, 'Avery Example'),
  ];
  const page2Same = [
    line(260, 732, 'Anderson'),
    line(35, 605, 'District Clerk'),
    line(184, 605, 'Riley Fixture'),
  ];
  const page2Other = [
    line(260, 732, 'Andrews'),
    line(35, 605, 'District Clerk'),
    line(184, 605, 'Riley Fixture'),
  ];
  const carried = txPersonnel([page1, page2Same]);
  expect(
    carried?.result.map((r) => [r.county, r.role, r.holder?.full, r.url.endsWith('#page=2')]),
  ).toEqual([
    ['Anderson County', 'County Judge', 'Alex Sample', false],
    ['Anderson County', 'County Clerk', 'Avery Example', false],
    ['Anderson County', 'District Clerk', 'Riley Fixture', true],
  ]);
  const mismatched = txPersonnel([page1, page2Other]);
  expect(mismatched?.result).toHaveLength(2);
});
