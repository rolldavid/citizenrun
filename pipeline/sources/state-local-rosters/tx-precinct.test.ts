import { describe, it, expect } from 'vitest';
import { jurisdiction, officeRef } from '../../bundle/testing/rows.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  bexarChairs as bexar,
  bexarHeading,
  harrisChairs as harris,
  txChairPage,
  txChairFallback,
  type TxChair,
} from './tx-precinct-scope.ts';
import { readTxChair, txChairLink, txChairRows } from './tx-precinct.ts';

const today = '2026-12-21';
function sample(s: TxChair) {
  const dem = s === bexar;
  const data = Array.from({ length: dem ? 252 : 456 }, (_, i) => {
    const code = String(i + 1001),
      name = 'Example' + String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26));
    return dem ? [code, 'Avery ' + name, i === 1 ? 'APPOINTED' : 'ELECTED'] : [code, 'Avery', name];
  });
  const header = dem ? ['', 'Ballot Name', 'STATUS'] : ['', 'First Name', 'Last Name'];
  const body = dem
    ? [
        [bexarHeading + '9.3.2026'],
        [],
        [],
        [],
        ['Precinct', 'Ballot Name', '', '', '', 'STATUS'],
        ...data
          .slice(0, 95)
          .map(([code, name, status]) => [code, name, 'skip@example.test', '', '', status]),
      ]
    : [header, [], ...data.slice(0, 99)];
  const html =
    '<title>' +
    s.title +
    ' - Google Sheets</title><span class="docs-sheet-tab-caption">' +
    s.tab +
    '</span><table><tr><th>A</th></tr>' +
    body.map((row) => '<tr><td>' + row.join('</td><td>') + '</td></tr>').join('') +
    '</table>';
  const csv = [header, ...data].map((r) => r.join(',')).join('\n');
  return { html, csv };
}
describe('Texas current party precinct directories', () => {
  it('requires the official current label, original workbook and selected tab', () => {
    const link =
      'Harris County GOP Precinct Chairs<a href="' +
      txChairPage(harris) +
      '">' +
      harris.label +
      '</a>';
    expect(txChairLink(harris, link)).toBe(true);
    for (const other of [
      link + link,
      link.replace('usp=sharing', 'gid=1'),
      link.replace('Updated', 'Old'),
      link.replace(harris.book, bexar.book),
    ])
      expect(txChairLink(harris, other)).toBe(false);
    const { html, csv } = sample(harris);
    for (const [page, table] of [
      [html, csv.replace('1002', '1003')],
      [html, csv.slice(0, 500)],
      [html.replace('>Precinct Chairs<', '>Leads<'), csv],
      [html.replace('2026-2028', '2024-2026'), csv],
      [html, csv.replace('First Name', 'Code')],
    ] as const) {
      expect(txChairRows(harris, page, table, today).kind).toBe('format');
    }
    const read = txChairRows(
      harris,
      html,
      csv
        .replace('1130,', '130,')
        .replace('1131,Avery,', '1131,Vacant,')
        .replace('1132,Avery,Examplefb', '1132,Maria,de los Santos')
        .replace('1133,Avery,Examplefc', '1133,Pat ‘Sam’,Examplefc'),
      today,
    );
    expect(read.kind === 'ok' && read.rows.length).toBe(454);
    expect(read.kind === 'ok' && read.rows.find((r) => r.seat === '1132')?.holder?.full).toBe(
      'Maria de los Santos',
    );
    expect(read.kind === 'ok' && read.rows.find((r) => r.seat === '1133')?.holder?.full).toBe(
      'Pat ‘Sam’ Examplefc',
    );
  });
  it('withholds both sides of duplicates, resignation, unknown, contact and placeholder lines', () => {
    const { html, csv } = sample(bexar);
    const adjusted = csv
      .replace(/1200,[^\n]+/u, '1001,Avery Other,RESIGNED')
      .replace(/1201,[^\n]+/u, '1201,Avery Exampleab,ELECTED')
      .replace(/1202,[^\n]+/u, '1202,Vacant Seat,ELECTED')
      .replace(/1203,[^\n]+/u, '1203,Avery Contact,PENDING')
      .replace(/1204,[^\n]+/u, '1204,Avery person@example.test,ELECTED');
    const read = txChairRows(bexar, html, adjusted, today);
    if (read.kind !== 'ok') throw Error('roster missing');
    expect(read.rows).toHaveLength(245);
    expect(read.rows.map((r) => r.seat)).not.toContain('1001');
    expect(read.rows.map((r) => r.seat)).not.toContain('1002');
    expect(JSON.stringify(read.rows)).not.toContain('@');
    expect(read.rows[0]).toMatchObject({
      asOf: '2026-09-03',
      termStart: null,
      termEnd: null,
      readOn: today,
    });
    for (const [date, day] of [
      ['9.3.2026', '2027-01-02'],
      ['9.31.2026', today],
      ['12.22.2026', today],
      ['1.2.2028', '2028-02-01'],
    ] as const) {
      expect(txChairRows(bexar, html.replace('9.3.2026', date), csv, day).kind).toBe('format');
    }
    // Extended through 2027 into early 2028.
    expect(txChairRows(bexar, html.replace('9.3.2026', '1.2.2027'), csv, '2027-02-01').kind).toBe(
      'ok',
    );
  });
  it('requires fresh success, the exact party, office type and reviewed map with no fallback', () => {
    const { html, csv } = sample(bexar);
    const read = txChairRows(bexar, html, csv, today);
    const row = read.kind === 'ok' && read.rows[1];
    const saved = row && directoryHolderOf(row);
    if (!saved) throw Error('no saved chair');
    const unit = jurisdiction('party:TX:48029:democratic', {
      kind: 'party',
      state: 'TX',
      name: row.unit.name,
    });
    const district = 'precinct:TX:48029:291002';
    const office = {
      slug: 'example',
      jurisdictionKey: unit.source_key,
      officeTypeId: 'party-precinct-committee',
      seats: 1,
      label: null,
    };
    const record = {
      title: unit.name + ' Precinct Chair, Precinct 1002',
      partisan: true,
      placeholder: false,
      district_key: district,
    };
    const ref = officeRef('example', {
      jurisdiction_kind: 'party',
      jurisdiction_key: unit.source_key,
      county_geoid: '48029',
      district_key: district,
      office_type_id: office.officeTypeId,
      ramp: 'precinct',
      template_key: 'precinct-chair',
      party: 'democratic',
      party_selection: 'primary_ballot',
      seats: 1,
      template_seats: 1,
      partisan: true,
      schedule: 'tx_party_primary',
      track_set: 'tx_party_office',
    });
    const input = {
      rows: [saved],
      units: [unit],
      offices: [office],
      refs: [ref],
      records: new Map([[office.slug, record]]),
      today,
      checkedAt: today + 'T06:00:00Z',
      outcomes: { [bexar.key]: 'ok' },
    };
    expect(placeDirectoryRows(input).holdings).toMatchObject([
      {
        officeKey: 'example',
        since: null,
        termEnd: null,
        proof: { source_url: txChairPage(bexar), quote: expect.stringContaining('APPOINTED') },
      },
    ]);
    for (const change of [
      { refs: [] },
      { refs: [ref, ref] },
      { refs: [{ ...ref, party: 'republican' as const }] },
      { refs: [{ ...ref, ramp: 'county' as const }] },
      { units: [unit, unit] },
      { offices: [{ ...office, seats: 2 }] },
      { offices: [{ ...office, officeTypeId: 'party-committee' }] },
      { rows: [saved, saved] },
      { rows: [{ ...saved, as_of: '2026-12-21' }] },
      { rows: [{ ...saved, term_start: '2026' }] },
      { rows: [{ ...saved, source_url: txChairPage(harris) }] },
      { rows: [{ ...saved, quote: saved.quote.replace('APPOINTED', 'RESIGNED') }] },
      { today: '2026-12-28' },
      { outcomes: { [bexar.key]: 'fetch_error' } },
      {
        rows: [{ ...saved, read_on: '2026-12-29' }],
        today: '2027-01-02',
        checkedAt: '2026-12-29T10:00:00Z',
      },
    ])
      expect(placeDirectoryRows({ ...input, ...change }).holdings).toEqual([]);

    // Carried rows with a fresh header stamp remain placed on days 8 and 60 and expire on day 61.
    const freshRead = txChairRows(bexar, html.replace('9.3.2026', '12.21.2026'), csv, today);
    const freshRow = freshRead.kind === 'ok' && freshRead.rows[1];
    const freshSaved = freshRow && directoryHolderOf(freshRow);
    if (!freshSaved) throw Error('no fresh saved chair');
    const freshInput = { ...input, rows: [freshSaved] };
    expect(
      placeDirectoryRows({
        ...freshInput,
        today: '2026-12-28',
        checkedAt: '2026-12-28T06:00:00Z',
        attemptedAt: { [bexar.key]: input.checkedAt },
      }).holdings,
    ).toEqual([]);
    for (const dayCheck of ['2026-12-29', '2027-02-19'] as const) {
      const carried = placeDirectoryRows({
        ...freshInput,
        today: dayCheck,
        checkedAt: dayCheck + 'T06:00:00Z',
        attemptedAt: { [bexar.key]: dayCheck + 'T06:00:00Z' },
        retainedChecks: { [bexar.key]: input.checkedAt },
        outcomes: { [bexar.key]: 'fetch_error' },
      });
      expect(carried.holdings, dayCheck).toHaveLength(1);
      expect(carried.holdings[0]?.carried, dayCheck).toBe(true);
      expect(carried.holdings[0]?.proof.checked_at, dayCheck).toBe(input.checkedAt);
    }
    expect(
      placeDirectoryRows({
        ...freshInput,
        today: '2027-02-20',
        checkedAt: '2027-02-20T06:00:00Z',
        attemptedAt: { [bexar.key]: '2027-02-20T06:00:00Z' },
        retainedChecks: { [bexar.key]: input.checkedAt },
        outcomes: { [bexar.key]: 'fetch_error' },
      }).holdings,
    ).toEqual([]);
    for (const delta of [
      { district_key: 'tiger:vtd:48029001002' },
      { district_key: 'precinct:TX:48029:291001' },
      { partisan: false },
      { placeholder: true },
    ]) {
      expect(
        placeDirectoryRows({ ...input, records: new Map([[office.slug, { ...record, ...delta }]]) })
          .holdings,
      ).toEqual([]);
    }
  });
  it('never displaces an existing occupant, independent report or vacancy', () => {
    const direct = { officeKey: 'example', proof: { source_url: txChairPage(harris) } };
    const current = { office_key: 'example', until: null };
    const other = { ...direct, proof: { source_url: 'https://example.test/fixture' } };
    expect(txChairFallback([direct], [current], [])).toEqual([]);
    expect(txChairFallback([direct], [], [current])).toEqual([]);
    expect(txChairFallback([direct, direct], [], [])).toEqual([]);
    expect(txChairFallback([direct, other], [], [])).toEqual([other]);
    expect(txChairFallback([direct], [{ ...current, until: '2026-06-14' }], [])).toEqual([direct]);
  });
  it('stops at a refusal without saving the response', async () => {
    const bucket = createMemoryBucket();
    let calls = 0;
    const fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => {
        calls++;
        return Promise.resolve({
          kind: 'error' as const,
          status: 403,
          reason: 'http_status' as const,
        });
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(today) });
    expect((await readTxChair(ctx, bexar)).kind).toBe('refused');
    expect(calls).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });
});
