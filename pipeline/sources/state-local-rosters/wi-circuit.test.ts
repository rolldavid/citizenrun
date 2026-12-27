import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  WI_CIRCUIT_CLERKS,
  readWisconsinCircuitTable,
  readWisconsinCircuitClerks,
} from './wi-circuit.ts';

const today = '2026-12-18';
function sample() {
  const pairs = Array.from({ length: 72 }, (_, i): [string, string] => [
    ['Adams', 'Kewaunee', 'Monroe'][i] ??
      'Sample' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
    i === 3 ? 'Sample, Deputy' : 'Sample, Taylor',
  ]);
  const html =
    '<h1>Circuit courts</h1><h2>Clerk contact information</h2><table><thead><tr><th>County</th><th>Clerk</th><th>Contact</th></tr></thead><tbody>' +
    pairs
      .map(
        ([county, name]) =>
          '<tr><td>' + county + '</td><td>' + name + '</td><td>Ignore this field</td></tr>',
      )
      .join('') +
    '</tbody></table>';
  return { html, digest: createHash('sha256').update(JSON.stringify(pairs)).digest('hex') };
}
describe('Wisconsin circuit clerks', () => {
  it('reads only the reviewed county and clerk cells, withholding conflicts and deputies', () => {
    const { html, digest } = sample();
    const read = readWisconsinCircuitTable(html, today, digest);
    if (read.kind !== 'ok') throw Error('unread fixture');
    expect(read.counts).toMatchObject({ rows: 69, unread: 3 });
    expect(read.rows[0]).toMatchObject({
      unit: { name: 'Adams County' },
      officeTitle: 'Clerk of Circuit Court',
      holder: { full: 'Taylor Sample' },
      quote: 'Adams Sample, Taylor',
    });
    expect(read.rows.some((r) => ['Kewaunee County', 'Monroe County'].includes(r.unit.name))).toBe(
      false,
    );
    expect(JSON.stringify(read)).not.toContain('Ignore this field');
    for (const changed of [
      html.replace('Circuit courts', 'Elections'),
      html.replace('Adams', 'Monroe'),
    ])
      expect(readWisconsinCircuitTable(changed, today, digest).kind).toBe('format');
    // A changed clerk name or a page served one byte longer passes when form and row counts hold.
    const updatedName = readWisconsinCircuitTable(
      html.replace('Sample, Taylor', 'Other, Taylor'),
      today,
      digest,
    );
    expect(updatedName.kind).toBe('ok');
    if (updatedName.kind === 'ok') {
      expect(updatedName.rows).toHaveLength(69);
      expect(updatedName.rows[0]?.holder?.full).toBe('Taylor Other');
    }
    const oneByteLonger = readWisconsinCircuitTable(html + ' ', today, digest);
    expect(oneByteLonger.kind).toBe('ok');
    if (oneByteLonger.kind === 'ok') {
      expect(oneByteLonger.rows).toEqual(read.rows);
    }
    const pairsWithSuffix = Array.from({ length: 72 }, (_, i): [string, string] => [
      ['Adams', 'Kewaunee', 'Monroe'][i] ??
        'Sample' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
      i === 0 ? 'Sample, Taylor, Jr.' : i === 3 ? 'Sample, Taylor, Esq.' : 'Sample, Taylor',
    ]);
    const suffixHtml =
      '<h1>Circuit courts</h1><h2>Clerk contact information</h2><table><thead><tr><th>County</th><th>Clerk</th><th>Contact</th></tr></thead><tbody>' +
      pairsWithSuffix
        .map(
          ([county, name]) =>
            '<tr><td>' + county + '</td><td>' + name + '</td><td>Ignore this field</td></tr>',
        )
        .join('') +
      '</tbody></table>';
    const suffixDigest = createHash('sha256').update(JSON.stringify(pairsWithSuffix)).digest('hex');
    const suffixRead = readWisconsinCircuitTable(suffixHtml, today, suffixDigest);
    expect(suffixRead.kind === 'ok' && suffixRead.rows).toHaveLength(69);
    expect(suffixRead.kind === 'ok' && suffixRead.rows[0]?.holder).toMatchObject({
      full: 'Taylor Sample, Jr.',
      suffix: 'jr',
    });
  });
  it('permits exactly one non-placeholder circuit seat and rejects stale or substituted evidence', () => {
    const { html, digest } = sample();
    const read = readWisconsinCircuitTable(html, today, digest);
    if (read.kind !== 'ok' || !read.rows[0]) throw Error('unread fixture');
    const row = directoryHolderOf(read.rows[0]);
    if (!row) throw Error('missing row');
    const office = {
      slug: 'adams-clerk',
      jurisdictionKey: 'census:055001',
      officeTypeId: 'county-row-other',
      seats: 1,
      label: null,
    };
    const record = { title: 'Adams County Clerk of Circuit Court', placeholder: false };
    const unit = {
      source_key: office.jurisdictionKey,
      state: 'WI',
      kind: 'county' as const,
      name: 'Adams County',
      website: null,
      census_id: '055001',
      parent_key: null,
      population: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const input = {
      rows: [row],
      offices: [office],
      records: new Map([[office.slug, record]]),
      units: [unit],
      today,
      checkedAt: today + 'T12:00:00.000Z',
    };
    expect(placeDirectoryRows(input).holdings).toHaveLength(1);
    for (const changed of [
      { ...input, rows: [{ ...row, source_url: 'https://example.gov/' }] },
      { ...input, units: [{ ...unit, state: 'IL' }] },
      { ...input, records: new Map([[office.slug, { ...record, title: 'Adams County Clerk' }]]) },
      { ...input, records: new Map([[office.slug, { ...record, placeholder: true }]]) },
      { ...input, offices: [{ ...office, seats: 2 }] },
      { ...input, today: '2026-12-26' },
      { ...input, today: '2027-03-05', rows: [{ ...row, read_on: '2027-01-03' }] },
    ])
      expect(placeDirectoryRows(changed).holdings).toHaveLength(0);

    // Past the January 4 turnover, both saved Dec rows and fresh Jan 4-10 reads stay held for
    // 60 days with termEndedOn: '2027-01-03' and expire on day 61 (2027-03-05).
    const heldJan4 = placeDirectoryRows({
      ...input,
      today: '2027-01-04',
      checkedAt: '2027-01-04T12:00:00.000Z',
      outcomes: { [WI_CIRCUIT_CLERKS.key]: 'not_found' },
      retainedChecks: { [WI_CIRCUIT_CLERKS.key]: '2027-01-03T12:00:00.000Z' },
      rows: [{ ...row, read_on: '2027-01-03' }],
    }).holdings;
    expect(heldJan4).toHaveLength(1);
    expect(heldJan4[0]?.termEndedOn).toBe('2027-01-03');
    const currentNewJan6 = placeDirectoryRows({
      ...input,
      today: '2027-01-06',
      checkedAt: '2027-01-06T12:00:00.000Z',
      rows: [{ ...row, read_on: '2027-01-06' }],
    }).holdings;
    expect(currentNewJan6).toHaveLength(1);
    expect(currentNewJan6[0]?.termEndedOn).toBeUndefined();
    const freshJan6 = placeDirectoryRows({
      ...input,
      today: '2027-01-06',
      checkedAt: '2027-01-06T12:00:00.000Z',
      rows: [{ ...row, first_seen_on: '2027-01-03', read_on: '2027-01-06' }],
    }).holdings;
    expect(freshJan6).toHaveLength(1);
    expect(freshJan6[0]?.termEndedOn).toBe('2027-01-03');
    expect(
      placeDirectoryRows({
        ...input,
        today: '2027-03-05',
        checkedAt: '2027-03-05T12:00:00.000Z',
        rows: [{ ...row, first_seen_on: '2027-01-03', read_on: '2027-03-05' }],
      }).holdings,
    ).toEqual([]);
    expect(
      placeDirectoryRows({
        ...input,
        today: '2027-03-04',
        checkedAt: '2027-03-04T12:00:00.000Z',
        outcomes: { [WI_CIRCUIT_CLERKS.key]: 'not_found' },
        retainedChecks: { [WI_CIRCUIT_CLERKS.key]: '2027-01-03T12:00:00.000Z' },
        rows: [{ ...row, read_on: '2027-01-03' }],
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-03');
  });
  it('accepts an updated roster served one byte longer and keeps reading past January 4', async () => {
    const bucket = createMemoryBucket();
    const baseHtml = sample().html;
    const fetcher = fakeFetcher(bucket, {
      [WI_CIRCUIT_CLERKS.url]: { body: baseHtml + '\n', contentType: 'text/html' },
    });
    const context = (day: string) =>
      fixtureContext({ bucket, fetcher, now: new Date(day + 'T12:00:00Z') });
    const dec = await readWisconsinCircuitClerks(context(today));
    const jan4 = await readWisconsinCircuitClerks(context('2027-01-04'));
    const jan10 = await readWisconsinCircuitClerks(context('2027-01-10'));
    expect(dec.kind).toBe('ok');
    expect(jan4.kind).toBe('ok');
    expect(jan10.kind).toBe('ok');
    if (dec.kind === 'ok' && jan4.kind === 'ok') {
      expect(dec.rows).toHaveLength(69);
      expect(jan4.rows).toHaveLength(69);
    }
    expect((await readWisconsinCircuitClerks(context('2026-12-17'))).kind).toBe('not_found');
  });
});
