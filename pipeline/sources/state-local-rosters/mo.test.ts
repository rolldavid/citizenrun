import { describe, expect, it } from 'vitest';
import { BJurisdictionSchema } from '@citizenrun/shared';
import type { OwnerSaveEntry } from '@citizenrun/shared';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import { buildOwnerSavesIndex, writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { matchSave, saveIdOf } from '../../owner-saves/match.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  MO_MANUAL,
  inManualPeriod,
  manualOfficeTitle,
  readManualPages,
  missouriManualDue,
  readMissouriManual,
} from './mo.ts';
import type { PdfItem } from './va.ts';

const day = '2026-12-17';
const item = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 4 });
function pages() {
  const doc: PdfItem[][] = Array.from({ length: 94 }, () => []);
  doc[1] = [
    item(216, 543, 'Auditor, Alex Audit, (R), office'),
    item(36, 588, 'Fixture County'),
    item(36, 550, 'Sheriff,'),
    item(84, 550, 'Taylor Sample, (D), office'),
    item(36, 490, 'Treasurer*, Pat Sample, office'),
    item(36, 460, 'County Surveyor, Vacant Position, office'),
    item(36, 440, 'Commissioner, Eastern District, Sam Sample, office'),
    item(36, 425, 'Coroner, Blake'),
    item(49, 414, 'Example, office'),
    item(36, 400, 'Recorder of Deeds, Sam Sample, Jr., office'),
    item(36, 385, 'Public Administrator, Casey NoComma, Jr.'),
    item(36, 370, 'Assessor, Alex Sample, office'),
    item(36, 364, 'Assessor, Lee Sample, office'),
    item(36, 340, 'Commissioner, First District, Max Sample, office'),
  ];
  for (let i = 0; i < 112; i++) {
    const letter =
      String.fromCharCode(65 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
    doc[2]?.push(item(48, 580 - i * 4, 'Sample' + letter + ' County'));
  }
  doc[71] = [item(216, 120, 'Wright County')];
  return doc;
}
function saved(savedAt?: string) {
  const read = readManualPages(pages(), day, savedAt);
  if (read.kind !== 'ok') throw Error('No rows');
  return read.rows.map((r) => {
    const row = directoryHolderOf(r);
    if (row === null) throw Error('Invalid stored directory row');
    return row;
  });
}
describe('Missouri county directory', () => {
  it('reads in column order and excludes appointments, contact details, conflicts and incomplete names', () => {
    const rows = saved();
    expect(rows.map((r) => r.quote)).toEqual([
      'Sheriff, Taylor Sample, (D)',
      'Recorder of Deeds, Sam Sample, Jr.',
      'Commissioner, First District, Max Sample',
      'Auditor, Alex Audit, (R)',
    ]);
    expect(rows.map((r) => r.roster_party)).toEqual([
      'democratic',
      undefined,
      undefined,
      'republican',
    ]);
    expect(rows[1]).toMatchObject({ name: 'Sam Sample, Jr.', suffix: 'jr' });
    expect(
      rows.every(
        (r) => r.unit_name === 'Fixture County' && r.source_url === MO_MANUAL.url + '#page=2',
      ),
    ).toBe(true);
  });
  it('keeps unresolved selection and unnumbered districts separate', () => {
    expect(manualOfficeTitle('Cole County', 'Coroner')).toBeNull();
    expect(manualOfficeTitle('Fixture County', 'Commissioner, Eastern District')).toBeNull();
    expect(manualOfficeTitle('Fixture County', 'Clerk County Commission')).toBe(
      'Fixture County Clerk of the County Commission',
    );
  });

  it('rejects an unknown layout and stops each office at its statutory turnover date', () => {
    const incomplete = pages();
    incomplete[71] = [];
    expect(readManualPages(incomplete, day).kind).toBe('format');
    const dec31 = readManualPages(pages(), '2026-12-31');
    expect(dec31.kind === 'ok' && dec31.rows.map((r) => r.officeTitle)).toEqual([
      'Sheriff',
      'Recorder of Deeds',
      'Commissioner, First District',
      'Auditor',
    ]);
    // Reading during the 60-day post-term-end hold preserves recently-ended offices so placement can hold them.
    const jan2 = readManualPages(pages(), '2027-01-02');
    expect(jan2.kind === 'ok' && jan2.rows.map((r) => r.officeTitle)).toEqual([
      'Sheriff',
      'Recorder of Deeds',
      'Commissioner, First District',
      'Auditor',
    ]);
    const jan4 = readManualPages(pages(), '2027-01-04');
    expect(jan4.kind === 'ok' && jan4.rows.map((r) => r.officeTitle)).toEqual([
      'Sheriff',
      'Recorder of Deeds',
      'Commissioner, First District',
      'Auditor',
    ]);
    const mar2 = readManualPages(pages(), '2027-03-02');
    expect(mar2.kind === 'ok' && mar2.rows.map((r) => r.officeTitle)).toEqual([
      'Sheriff',
      'Commissioner, First District',
      'Auditor',
    ]);
    const mar5 = readManualPages(pages(), '2027-03-05');
    expect(mar5.kind === 'ok' && mar5.rows.map((r) => r.officeTitle)).toEqual([
      'Sheriff',
      'Commissioner, First District',
    ]);
    expect(readManualPages(pages(), '2029-09-01').kind).toBe('format');
    expect(inManualPeriod('2027-01-02', 'Sheriff', 'Fixture County')).toBe(true);
    expect(inManualPeriod('2028-12-31', 'Sheriff', 'Fixture County')).toBe(true);
    expect(inManualPeriod('2029-01-01', 'Sheriff', 'Fixture County')).toBe(false);
    expect(inManualPeriod('2029-08-31', 'Assessor', 'Fixture County')).toBe(true);
    expect(inManualPeriod('2029-09-01', 'Assessor', 'Fixture County')).toBe(false);
    expect(inManualPeriod('2027-02-28', 'Collector of Revenue', 'Fixture County')).toBe(true);
    expect(inManualPeriod('2027-03-01', 'Collector of Revenue', 'Fixture County')).toBe(false);
    expect(inManualPeriod('2027-01-03', 'Auditor', 'Fixture County')).toBe(true);
    expect(inManualPeriod('2027-01-04', 'Auditor', 'Fixture County')).toBe(false);
    expect(inManualPeriod('2027-01-02', 'Treasurer', 'Boone County')).toBe(true);
    expect(inManualPeriod('2027-01-02', 'Treasurer', 'Adair County')).toBe(false);
    expect(inManualPeriod('2027-01-02', 'Prosecuting Attorney', 'Jackson County')).toBe(true);
    expect(inManualPeriod('2027-01-02', 'Prosecuting Attorney', 'Adair County')).toBe(false);
    for (const midterm of [
      'Clerk Circuit Court',
      'Clerk County Commission',
      'Presiding Commissioner',
      'Recorder of Deeds',
    ]) {
      expect(inManualPeriod('2026-12-31', midterm, 'Fixture County')).toBe(true);
      expect(inManualPeriod('2027-01-02', midterm, 'Fixture County')).toBe(false);
    }
  });
  it('requires one matching seat in the correct county and never falls back to a board seat', () => {
    const rows = saved();
    const unit = BJurisdictionSchema.parse({
      state: 'MO',
      source_key: 'census:990001',
      name: 'Fixture County',
      kind: 'county',
      census_id: '990001',
      parent_key: null,
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    });
    const office = {
      slug: 'fixture-sheriff',
      jurisdictionKey: unit.source_key,
      officeTypeId: 'sheriff',
      seats: 1,
      label: null,
    };
    const record = { title: 'Fixture County Sheriff', placeholder: false };
    const input = {
      rows,
      units: [unit],
      offices: [office],
      records: new Map([[office.slug, record]]),
      today: day,
      checkedAt: day + 'T12:00:00.000Z',
    };
    const result = placeDirectoryRows(input);
    expect(result.holdings).toHaveLength(1);
    expect(result.holdings[0]).toMatchObject({
      name: 'Taylor Sample',
      officeKey: office.slug,
      proof: { confidence: 'medium', source_url: MO_MANUAL.url + '#page=2' },
    });
    expect(result.listed).toHaveLength(3);
    const savedAt = day + 'T08:00:00.000Z';
    const replay = placeDirectoryRows({
      ...input,
      rows: saved(savedAt),
      today: '2026-12-22',
      checkedAt: '2026-12-22T12:00:00.000Z',
    });
    expect(replay.holdings[0]?.proof.checked_at).toBe(savedAt);
    expect(
      placeDirectoryRows({ ...input, rows: saved('2026-12-18T08:00:00.000Z') }).holdings,
    ).toHaveLength(0);
    expect(
      placeDirectoryRows({ ...input, rows: saved(day + 'T22:00:00.000Z') }).holdings,
    ).toHaveLength(0);
    const recorder = {
      slug: 'fixture-recorder',
      jurisdictionKey: unit.source_key,
      officeTypeId: 'county-row-other',
      seats: 1,
      label: null,
    };
    const recorderRecord = { title: 'Fixture County Recorder of Deeds', placeholder: false };
    const both = {
      ...input,
      offices: [office, recorder],
      records: new Map([
        [office.slug, record],
        [recorder.slug, recorderRecord],
      ]),
    };
    expect(
      placeDirectoryRows({
        ...both,
        today: '2026-12-31',
        checkedAt: '2026-12-31T12:00:00.000Z',
      }).holdings.map((h) => h.officeKey),
    ).toEqual([office.slug, recorder.slug]);
    // Within the 60-day local turnover hold, Recorder stays held with term_ended_on = 2026-12-31
    // whether read before or during the hold window; after day 60 (2027-03-02), only Sheriff (2028 term) remains.
    const jan2Placed = placeDirectoryRows({
      ...both,
      today: '2027-01-02',
      checkedAt: '2027-01-02T12:00:00.000Z',
    });
    expect(jan2Placed.holdings.map((h) => [h.officeKey, h.termEndedOn ?? null])).toEqual([
      [office.slug, null],
      [recorder.slug, '2026-12-31'],
    ]);
    const jan2Read = readManualPages(pages(), '2027-01-02');
    if (jan2Read.kind !== 'ok') throw Error('Expected ok manual read on 2027-01-02');
    const jan2FreshRows = jan2Read.rows
      .map(directoryHolderOf)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    expect(jan2FreshRows).toHaveLength(rows.length);
    const jan2FreshPlaced = placeDirectoryRows({
      ...both,
      rows: jan2FreshRows,
      today: '2027-01-02',
      checkedAt: '2027-01-02T12:00:00.000Z',
    });
    expect(jan2FreshPlaced.holdings.map((h) => [h.officeKey, h.termEndedOn ?? null])).toEqual([
      [office.slug, null],
      [recorder.slug, '2026-12-31'],
    ]);
    expect(
      placeDirectoryRows({
        ...both,
        today: '2027-03-02',
        checkedAt: '2027-03-02T12:00:00.000Z',
      }).holdings.map((h) => h.officeKey),
    ).toEqual([office.slug]);
    for (const variant of [
      { ...input, today: '2029-03-02', checkedAt: '2029-03-02T12:00:00.000Z' },
      { ...input, units: [{ ...unit, state: 'KS' }] },
      { ...input, offices: [{ ...office, seats: 2 }] },
      { ...input, records: new Map([[office.slug, { ...record, placeholder: true }]]) },
      { ...input, records: new Map([[office.slug, { ...record, title: 'Other County Sheriff' }]]) },
      {
        ...input,
        offices: [office, { ...office, slug: 'duplicate' }],
        records: new Map([
          [office.slug, record],
          ['duplicate', record],
        ]),
      },
    ])
      expect(placeDirectoryRows(variant).holdings).toHaveLength(0);
  });
});

const edition = 'fa9df62ceda2d9aaed79516a8909fd404ccf2ea21aafcd451643c8bca508089f';
const name = '8_Counties.pdf';
const now = new Date('2026-12-18T02:30:00.000Z');
const unreviewed = new TextEncoder().encode('%PDF-1.7 revised edition');
async function withSave(overrides: Partial<OwnerSaveEntry> = {}, at = now) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, {
    [MO_MANUAL.url]: { kind: 'disallowed', reason: 'local_only' },
  });
  const ctx = fixtureContext({ bucket, fetcher, now: at });
  const entry: OwnerSaveEntry = {
    version: 1,
    save_id: saveIdOf(edition),
    folder: 'mo',
    name,
    item_id: MO_MANUAL.key,
    sha256: edition,
    bytes: unreviewed.length,
    content_type: 'application/pdf',
    saved_at: '2026-12-17T18:00:00.000Z',
    via: 'folder',
    seeded: null,
    seed_error: null,
    ...overrides,
  };
  await writeOwnerSavesIndex(
    ctx,
    buildOwnerSavesIndex({ now, previous: null, saves: [entry], unmatched: [] }),
  );
  return { ctx, bucket, fetcher, key: bucketKeys.ownerSave('mo', saveIdOf(edition), 'pdf') };
}

describe('Missouri private manual intake', () => {
  it('binds the owner item to the same official file and consumer', async () => {
    const item = matchSave('mo', name, await loadOwnerSaves());
    expect(item).toMatchObject({
      id: MO_MANUAL.key,
      url: MO_MANUAL.url,
      folder: 'mo',
      seed: { kind: 'none' },
      consumer: { workflow: 'pipeline-local.yml', job: 'local-bodies' },
    });
  });
  it('only reopens a refused read for an indexed copy of the reviewed edition', async () => {
    const { ctx, bucket, key, fetcher } = await withSave();
    expect(await missouriManualDue(ctx, undefined)).toBe(true);
    expect(await missouriManualDue(ctx, 'refused')).toBe(true);
    for (const outcome of ['ok', 'format', 'terms_refused'])
      expect(await missouriManualDue(ctx, outcome)).toBe(false);
    expect(fetcher.requests).toHaveLength(0);
    // Neither a missing object, a size mismatch nor equal-size bytes with a forged sidecar count.
    expect((await readMissouriManual(ctx)).kind).toBe('format');
    await bucket.putBytes(key, unreviewed.slice(1), 'application/pdf');
    expect((await readMissouriManual(ctx)).kind).toBe('format');
    await bucket.putBytes(key, unreviewed, 'application/pdf');
    expect((await readMissouriManual(ctx)).kind).toBe('format');
    expect(fetcher.requests.map((r) => r.url)).toEqual(
      Array.from({ length: 3 }, () => MO_MANUAL.url),
    );
  });
  it('rejects another file, state, save identity, digest or timestamp before reading bytes', async () => {
    for (const fields of [
      { item_id: 'mo-charter-county-charters' },
      { folder: 'ms' },
      { name: 'other.pdf' },
      { save_id: saveIdOf('0'.repeat(64)) },
      { sha256: '0'.repeat(64) },
      { content_type: 'text/html' },
      { bytes: 4_000_001 },
      { saved_at: '2024-12-31T00:00:00.000Z' },
      { saved_at: '2026-12-18T02:31:00.000Z' },
    ]) {
      const { ctx } = await withSave(fields);
      expect(await missouriManualDue(ctx, 'refused')).toBe(false);
      expect((await readMissouriManual(ctx)).kind).toBe('refused');
    }
    const future = await withSave({}, new Date('2026-12-18T02:29:00Z'));
    expect(await missouriManualDue(future.ctx, 'refused')).toBe(false);
    const jan2027 = await withSave({}, new Date('2027-01-02T00:00:00Z'));
    expect(await missouriManualDue(jan2027.ctx, 'refused')).toBe(true);
    const expired = await withSave({}, new Date('2029-09-01T00:00:00Z'));
    expect(await missouriManualDue(expired.ctx, 'refused')).toBe(false);
    expect((await readMissouriManual(expired.ctx)).kind).toBe('not_found');
    expect(expired.fetcher.requests).toHaveLength(0);
  });
  it('accepts a live PDF served one byte longer when form and counts pass', async () => {
    const run = async (body: Uint8Array) => {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, {
        [MO_MANUAL.url]: { body, contentType: 'application/pdf' },
      });
      const ctx = fixtureContext({ bucket, fetcher, now });
      return readMissouriManual(ctx, () => Promise.resolve(pages()));
    };
    const base = await run(new TextEncoder().encode('%PDF-1.7-mo'));
    const longer = await run(new TextEncoder().encode('%PDF-1.7-mo\n'));
    expect(base.kind).toBe('ok');
    expect(longer.kind).toBe('ok');
    if (base.kind === 'ok' && longer.kind === 'ok') {
      expect(longer.rows).toHaveLength(4);
      expect(longer.rows).toEqual(base.rows);
    }
    const bucket = createMemoryBucket();
    const badFetcher = fakeFetcher(bucket, {
      [MO_MANUAL.url]: { body: unreviewed, contentType: 'application/pdf' },
    });
    expect(
      (await readMissouriManual(fixtureContext({ bucket, fetcher: badFetcher, now }))).kind,
    ).toBe('format');
  });
});
