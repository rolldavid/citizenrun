import type { BDistrictRegistration } from '@citizenrun/shared';
import { BDistrictRegistrationSchema } from '@citizenrun/shared';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import { FactSchema } from '../lib/facts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import {
  NO_FETCHER,
  StageFailedSchema,
  readStageMeta,
  readStageRows,
  runStage,
} from '../lib/runner.ts';
import { writeXlsx } from '../lib/xlsx.ts';
import { CT_CROSSWALK } from '../sources/ct-cousub-crosswalk.ts';
import { EAVS_EDITIONS } from '../sources/eavs.ts';
import type { EavsEditionRows, EavsRow } from '../sources/eavs.ts';
import type { StateStatisticsReader, StateStatisticsRow } from '../sources/registration/index.ts';
import { StateStatisticsFileSchema, loadStateStatistics } from '../sources/registration/schema.ts';
import type { StateStatisticsEntry, StateStatisticsFile } from '../sources/registration/schema.ts';
import {
  StateStatisticsFormatError,
  readLevel,
  readTables,
} from '../sources/registration/state-statistics.ts';
import type { DistrictLookup } from '../sources/registration/state-statistics.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  S07_REGISTRATION_FILES,
  eavsRegistrations,
  ncVipWholePrecinctRegistrations,
  makeS07Registration,
  municipalDistrictKey,
  municipalIndex,
  partyElectorateFacts,
  registrationConflicts,
  stateRegistrations,
} from './s07-registration.ts';
import { OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const COUNTY = 'tiger:county:99001';
const STATE_URL = 'https://example.test/zz/registration-statistics.csv';
const EAVS_URL = 'https://example.test/zz/eavs.zip';
const CHECKED = '2026-12-05T00:00:00.000Z';

function row(
  basis: 'eavs' | 'state_statistics',
  asOf: string,
  registered: number,
  district = COUNTY,
): BDistrictRegistration {
  return BDistrictRegistrationSchema.parse({
    source_key: `${district}|${asOf}|${basis}`,
    district_key: district,
    as_of: asOf,
    registered,
    active: null,
    basis,
    source_url: basis === 'eavs' ? EAVS_URL : STATE_URL,
    quote: `FIXTURE COUNTY: ${String(registered)} registered as of ${asOf}`,
    checked_at: CHECKED,
  });
}

describe('registrationConflicts', () => {
  it('an EAVS row and a state row 3 days apart differing by 3% give one conflict row', () => {
    const { conflicts, compared } = registrationConflicts([
      row('eavs', '2024-11-05', 10_000),
      row('state_statistics', '2024-11-02', 10_300),
    ]);
    expect(compared).toBe(1);
    expect(conflicts).toEqual([
      {
        table: 'districts',
        row_key: COUNTY,
        field: 'registered',
        chosen: { value: '10300', source_url: STATE_URL, checked_at: CHECKED },
        others: [
          {
            value: '10000',
            source_url: EAVS_URL,
            quote: 'FIXTURE COUNTY: 10000 registered as of 2024-11-05',
            checked_at: CHECKED,
          },
        ],
      },
    ]);
  });

  it('a difference of 1% is no conflict', () => {
    const { conflicts, compared } = registrationConflicts([
      row('eavs', '2024-11-05', 10_000),
      row('state_statistics', '2024-11-02', 10_100),
    ]);
    expect(compared).toBe(1);
    expect(conflicts).toEqual([]);
  });

  it('exactly 2% of the larger count is still agreement', () => {
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 9_800),
        row('state_statistics', '2024-11-05', 10_000),
      ]).conflicts,
    ).toEqual([]);
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 9_799),
        row('state_statistics', '2024-11-05', 10_000),
      ]).conflicts,
    ).toHaveLength(1);
  });

  it('rows 10 days apart, or 7 days and one apart, are not compared', () => {
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 10_000),
        row('state_statistics', '2024-10-26', 20_000),
      ]),
    ).toEqual({ conflicts: [], compared: 0 });
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 10_000),
        row('state_statistics', '2024-11-13', 20_000),
      ]).compared,
    ).toBe(0);
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 10_000),
        row('state_statistics', '2024-11-12', 20_000),
      ]).compared,
    ).toBe(1);
  });

  it('two rows of one basis, or of two districts, are never compared', () => {
    expect(
      registrationConflicts([
        row('eavs', '2024-11-05', 10_000),
        row('eavs', '2024-11-04', 20_000),
        row('state_statistics', '2024-11-05', 30_000, 'tiger:county:99003'),
      ]).compared,
    ).toBe(0);
  });
});

describe('the rows of each basis', () => {
  it('a state row and an EAVS row of one district and nearby dates are both kept', () => {
    const counts: Record<string, number> = {};
    const state = stateRegistrations(
      [
        {
          level: 'county',
          label: 'Fixture County',
          districtKey: COUNTY,
          registered: 10_300,
          active: 9_000,
          asOf: '2024-11-02',
          sourceUrl: STATE_URL,
          checkedAt: CHECKED,
        },
      ],
      counts,
    );
    const eavs = eavsRegistrations({
      edition: edition([eavsRow('9900100000', 10_000)]),
      state: 'ZZ',
      stateFips: '99',
      districts: new Set([COUNTY]),
      counts,
    });
    expect([...state, ...eavs].map((r) => r.source_key)).toEqual([
      `${COUNTY}|2024-11-02|state_statistics`,
      `${COUNTY}|2024-11-05|eavs`,
    ]);
    expect(state[0]?.quote).toBe('Fixture County: 10300 registered as of 2024-11-02');
    expect(counts).toMatchObject({ 'state_stats_rows:county': 1, eavs_rows: 1 });
  });

  it('a second state row for one district and date is counted, not written', () => {
    const counts: Record<string, number> = {};
    const one = {
      level: 'county' as const,
      label: 'Fixture County',
      districtKey: COUNTY,
      registered: 10,
      active: null,
      asOf: '2024-11-02',
      sourceUrl: STATE_URL,
      checkedAt: CHECKED,
    };
    expect(stateRegistrations([one, { ...one, registered: 11 }], counts)).toHaveLength(1);
    expect(counts).toMatchObject({ state_stats_duplicate: 1, 'state_stats_rows:county': 1 });
  });
});

function eavsRow(code: string, registered: number | null): EavsRow {
  return {
    code,
    name: 'FIXTURE COUNTY',
    state: 'ZZ',
    registered,
    registeredText: registered === null ? '-99' : String(registered),
    active: null,
  };
}

function edition(rows: readonly EavsRow[]): EavsEditionRows {
  const first = EAVS_EDITIONS[0];
  if (first === undefined) throw new Error('no edition');
  return {
    edition: { ...first, url: EAVS_URL },
    byState: new Map([['ZZ', rows]]),
    dataset: { edition: '2024', downloaded_on: '2026-12-05', source_url: EAVS_URL },
  };
}

const NO_REGISTER: StateStatisticsFile = { states: [] };
const ZZ_REGISTER: StateStatisticsFile = {
  states: [
    {
      id: 'zz-registration-stats',
      state: 'ZZ',
      list_format: 'csv_file',
      sheet: null,
      levels: [
        {
          level: 'county',
          label_column: 'County',
          count_column: 'Total',
          active_column: null,
          filter: null,
        },
      ],
      as_of: { kind: 'column', column: 'Date' },
    },
  ],
};

async function stageOne(bucket: ReturnType<typeof createMemoryBucket>): Promise<void> {
  await writeStageOutput(bucket, 's01-base', 'ZZ', {
    districts: [{ source_key: 'tiger:state:99' }, { source_key: COUNTY }],
  });
}

async function written(bucket: ReturnType<typeof createMemoryBucket>): Promise<string[]> {
  const out: string[] = [];
  for await (const r of readStageRows(
    bucket,
    's07-registration',
    'ZZ',
    S07_REGISTRATION_FILES.registrations,
    BDistrictRegistrationSchema,
  )) {
    out.push(`${r.source_key} ${String(r.registered)}`);
  }
  return out;
}

describe('the registration stage', () => {
  it('writes the rows of both bases, an empty conflicts file at 1% and its counters', async () => {
    const bucket = createMemoryBucket();
    await stageOne(bucket);
    const seen: boolean[] = [];
    const reader: StateStatisticsReader = (_ctx, entry, input) => {
      seen.push(input.fetch);
      expect(entry.id).toBe('zz-registration-stats');
      expect(input.stateFips).toBe('99');
      return Promise.resolve({
        rows: [
          {
            level: 'county',
            label: 'Fixture County',
            districtKey: COUNTY,
            registered: 10_100,
            active: null,
            asOf: '2024-11-02',
            sourceUrl: STATE_URL,
            checkedAt: CHECKED,
          },
        ],
        unmapped: { county: 2 },
        datasets: {},
      });
    };
    const module = makeS07Registration({
      fetch: true,
      loadEavs: () =>
        Promise.resolve([edition([eavsRow('9900100000', 10_000), eavsRow('9900300000', 5)])]),
      loadStateStatistics: () => Promise.resolve(ZZ_REGISTER),
      readers: { 'zz-registration-stats': reader },
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    expect(seen).toEqual([true]);
    expect(await written(bucket)).toEqual([
      `${COUNTY}|2024-11-02|state_statistics 10100`,
      `${COUNTY}|2024-11-05|eavs 10000`,
    ]);
    const coverage: Record<string, number> = {};
    for await (const c of readStageRows(
      bucket,
      's07-registration',
      'ZZ',
      'coverage',
      z.object({ name: z.string(), value: z.number() }),
    )) {
      coverage[c.name] = c.value;
    }
    expect(coverage).toMatchObject({
      eavs_rows: 1,
      eavs_unmapped: 1,
      'state_stats_rows:county': 1,
      'state_stats_unmapped:county': 2,
      registration_conflict: 0,
    });
    const report = await bucket.getStream(bucketKeys.conflictsReport('s07-registration', 'ZZ'));
    if (report === null) throw new Error('no conflicts file');
    const rows = [];
    for await (const r of readNdjsonGz(report.body, ConflictRowSchema)) rows.push(r);
    expect(rows).toEqual([]);
  });

  it('an edition it cannot read keeps the last good output', async () => {
    const bucket = createMemoryBucket();
    await stageOne(bucket);
    const module = makeS07Registration({
      fetch: false,
      loadEavs: () => {
        const first = EAVS_EDITIONS[0];
        if (first === undefined) throw new Error('no edition');
        return Promise.resolve([{ edition: first, reason: 'not_fetched' }]);
      },
      loadStateStatistics: () => Promise.resolve(NO_REGISTER),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW, runId: 'zz-failed' });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(1);
    const failed = await bucket.getJson(
      bucketKeys.stageFailed('s07-registration', 'ZZ', 'zz-failed'),
      StageFailedSchema,
    );
    expect(failed?.checks.find((check) => !check.passed)).toMatchObject({
      name: 'eavs_file:eavs-2024',
      detail: 'not_fetched',
    });
    expect(await bucket.getStream(bucketKeys.conflictsReport('s07-registration', 'ZZ'))).toBeNull();
  });

  it('a state with no stage 1 output fails base_districts', async () => {
    const bucket = createMemoryBucket();
    const module = makeS07Registration({
      fetch: false,
      loadEavs: () => Promise.resolve([]),
      loadStateStatistics: () => Promise.resolve(NO_REGISTER),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW, runId: 'zz-no-base' });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(1);
    const failed = await bucket.getJson(
      bucketKeys.stageFailed('s07-registration', 'ZZ', 'zz-no-base'),
      StageFailedSchema,
    );
    expect(failed?.checks).toEqual([
      { name: 'base_districts', passed: false, detail: 'no stage 1 output' },
    ]);
  });

  it("Connecticut's towns are read through the crosswalk, which the stage records", async () => {
    const bucket = createMemoryBucket();
    const town = 'tiger:cousub:0912008070';
    await writeStageOutput(bucket, 's01-base', 'CT', {
      districts: [{ source_key: 'tiger:state:09' }, { source_key: town }],
    });
    const crosswalkUse = {
      edition: '2022',
      downloaded_on: '2026-12-06',
      source_url: CT_CROSSWALK.url,
    };
    const fetched: boolean[] = [];
    const ctEdition = edition([]);
    const module = makeS07Registration({
      fetch: true,
      loadCtCrosswalk: (_ctx, fetch) => {
        fetched.push(fetch);
        return Promise.resolve({
          codes: new Map([['0900108070', '0912008070']]),
          dataset: crosswalkUse,
        });
      },
      loadEavs: () =>
        Promise.resolve([
          {
            ...ctEdition,
            byState: new Map([
              [
                'CT',
                [
                  { ...eavsRow('0900108070', 80_000), state: 'CT' },
                  { ...eavsRow('0900123890', 5_000), state: 'CT' },
                ],
              ],
            ]),
          },
        ]),
      loadStateStatistics: () => Promise.resolve(NO_REGISTER),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect((await runStage(module, ctx, ['CT'], { dryRun: false })).exitCode).toBe(0);
    expect(fetched).toEqual([true]);
    const out: string[] = [];
    for await (const r of readStageRows(
      bucket,
      's07-registration',
      'CT',
      S07_REGISTRATION_FILES.registrations,
      BDistrictRegistrationSchema,
    )) {
      out.push(`${r.source_key} ${String(r.registered)}`);
    }
    // Easton's code is not in this crosswalk: it stays unmapped, counted.
    expect(out).toEqual([`${town}|2024-11-05|eavs 80000`]);
    const meta = await readStageMeta(bucket, 's07-registration', 'CT');
    expect(meta?.datasets[CT_CROSSWALK.dataset]).toEqual(crosswalkUse);
  });

  it('another state never reads the crosswalk', async () => {
    const bucket = createMemoryBucket();
    await stageOne(bucket);
    const module = makeS07Registration({
      fetch: false,
      loadCtCrosswalk: () => Promise.reject(new Error('read for ZZ')),
      loadEavs: () => Promise.resolve([edition([eavsRow('9900100000', 10)])]),
      loadStateStatistics: () => Promise.resolve(NO_REGISTER),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's07-registration', 'ZZ');
    expect(Object.keys(meta?.datasets ?? {})).toEqual(['eavs-2024']);
  });

  it('runs every state of stage 1 but the nation', async () => {
    const bucket = createMemoryBucket();
    await stageOne(bucket);
    await writeStageOutput(bucket, 's01-base', 'US', { districts: [] });
    const module = makeS07Registration({ fetch: false });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect(await module.states(ctx)).toEqual(['ZZ']);
  });
});

// Five-digit EAVS codes: the FIPS place or county subdivision code of a municipality.

describe('the municipal codes of the survey', () => {
  const districts = new Set([
    'tiger:state:99',
    'tiger:place:9900100',
    'tiger:cousub:9908300175',
    'tiger:cousub:9901100225',
    'tiger:cousub:9903300225',
    'tiger:cousub:9903300100',
    'tiger:place:9800500',
  ]);

  it('maps a code to its place, else to its one county subdivision, else to nothing', () => {
    const index = municipalIndex(districts, '99');
    // A place and a county subdivision share 00100: the place (the city) is the district.
    expect(municipalDistrictKey('00100', index)).toBe('tiger:place:9900100');
    expect(municipalDistrictKey('00175', index)).toBe('tiger:cousub:9908300175');
    // Two county subdivisions of one code: which one the count is for is not known.
    expect(municipalDistrictKey('00225', index)).toBeNull();
    // Another state's place, a code of no district and a code that is not five digits.
    expect(municipalDistrictKey('00500', index)).toBeNull();
    expect(municipalDistrictKey('44850', index)).toBeNull();
    expect(municipalDistrictKey('9900100', index)).toBeNull();
  });

  it('a state reported by municipality writes each mapped municipality and counts the rest', async () => {
    const bucket = createMemoryBucket();
    await writeStageOutput(bucket, 's01-base', 'ZZ', {
      districts: [...districts].map((key) => ({ source_key: key })),
    });
    const module = makeS07Registration({
      fetch: false,
      loadEavs: () =>
        Promise.resolve([
          edition([
            eavsRow('00100', 886),
            eavsRow('00175', 1_555),
            eavsRow('00225', 349),
            eavsRow('44850', 10),
          ]),
        ]),
      loadStateStatistics: () => Promise.resolve(NO_REGISTER),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    expect(await written(bucket)).toEqual([
      'tiger:cousub:9908300175|2024-11-05|eavs 1555',
      'tiger:place:9900100|2024-11-05|eavs 886',
    ]);
    const coverage: Record<string, number> = {};
    for await (const c of readStageRows(
      bucket,
      's07-registration',
      'ZZ',
      S07_REGISTRATION_FILES.coverage,
      z.object({ name: z.string(), value: z.number() }),
    )) {
      coverage[c.name] = c.value;
    }
    expect(coverage).toMatchObject({ eavs_rows: 2, eavs_unmapped: 2 });
  });

  it('without the municipal index a five-digit code maps to nothing, as before', () => {
    const counts: Record<string, number> = {};
    expect(
      eavsRegistrations({
        edition: edition([eavsRow('00100', 886)]),
        state: 'ZZ',
        stateFips: '99',
        districts,
        counts,
      }),
    ).toEqual([]);
    expect(counts['eavs_unmapped']).toBe(1);
  });
});

// The states' files: several sheets, county-part subtotals and PDF tables.

const LOOKUP: DistrictLookup = {
  state: 'ZZ',
  stateFips: '99',
  districts: new Set([
    'tiger:state:99',
    'tiger:county:99001',
    'tiger:county:99003',
    'tiger:cd:9901',
    'tiger:cd:9902',
  ]),
  countyNames: new Map([
    ['fixture', 'tiger:county:99001'],
    ['sample', 'tiger:county:99003'],
  ]),
};

function registerEntry(entry: unknown): StateStatisticsEntry {
  const parsed = StateStatisticsFileSchema.parse({ states: [entry] }).states[0];
  if (parsed === undefined) throw new Error('no entry');
  return parsed;
}

function levelOf(entry: StateStatisticsEntry): StateStatisticsEntry['levels'][number] {
  const level = entry.levels[0];
  if (level === undefined) throw new Error('no level');
  return level;
}

function summary(rows: readonly StateStatisticsRow[]): unknown[] {
  return rows.map((r) => [r.districtKey, r.registered, r.asOf, r.parties ?? null]);
}

function escapePdf(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

type PdfLine = { readonly y: number; readonly cells: readonly (readonly [number, string])[] };

/**
 * A hand-built fixture PDF: each page a list of lines, each line its baseline (points from the
 * bottom of a letter page) and its cells, each cell its left edge and text, in Helvetica 10.
 */
function tablePdf(pages: readonly (readonly PdfLine[])[]): Uint8Array {
  const objects: string[] = [];
  const pageIds: number[] = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  pages.forEach((lines, i) => {
    const pageId = 4 + i * 2;
    const contentId = pageId + 1;
    pageIds.push(pageId);
    const ops = lines
      .flatMap((line) =>
        line.cells.map(
          ([x, text]) =>
            `BT /F1 10 Tf 1 0 0 1 ${String(x)} ${String(line.y)} Tm (${escapePdf(text)}) Tj ET`,
        ),
      )
      .join('\n');
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(contentId)} 0 R >>`;
    objects[contentId] = `<< /Length ${String(ops.length)} >>\nstream\n${ops}\nendstream`;
  });
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pages.length)} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = out.length;
    out += `${String(id)} 0 obj\n${objects[id] ?? ''}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${String(objects.length)}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    out += `${String(offsets[id] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${String(objects.length)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

describe('a workbook with one sheet per month', () => {
  const month = (name: string, fixture: number, sample: number) => ({
    name,
    rows: [
      ['Date', 'County', 'Dem', 'Rep', 'Total'],
      [46_296, 'Fixture', fixture / 2, fixture / 4, fixture],
      [46_296, 'Sample', null, 3, sample],
      [46_296, 'Total', null, null, fixture + sample],
    ],
  });
  const config = (pick: 'first' | 'last' | undefined) =>
    registerEntry({
      id: 'zz-registration-stats',
      state: 'ZZ',
      list_format: 'xlsx_file',
      sheet: null,
      ...(pick === undefined ? {} : { sheet_pick: pick }),
      levels: [
        {
          level: 'county',
          label_column: 'County',
          count_column: 'Total',
          active_column: null,
          filter: null,
          party_columns: { democratic: 'Dem', republican: 'Rep', libertarian: 'Lib' },
        },
      ],
      as_of: { kind: 'column', column: 'Date' },
    });

  it('sheet_pick last reads the newest sheet, the first by default; parties are kept by column', async () => {
    const workbook = await writeXlsx([month('JANUARY', 1_000, 10), month('FEBRUARY', 2_000, 20)]);
    const tables = await readTables(Readable.from([Buffer.from(workbook)]), 'xlsx_file');
    const read = (entry: StateStatisticsEntry) =>
      readLevel({
        entry,
        level: levelOf(entry),
        tables,
        fileUrl: STATE_URL,
        checkedAt: CHECKED,
        lookup: LOOKUP,
      });
    const last = read(config('last'));
    expect(last.mismatch).toBeNull();
    // Lib is in no header: that party is unread and the totals still are. Sample's blank Dem
    // cell leaves its Democratic count unknown.
    expect(summary(last.rows)).toEqual([
      ['tiger:county:99001', 2_000, '2026-10-01', { democratic: 1_000, republican: 500 }],
      ['tiger:county:99003', 20, '2026-10-01', { republican: 3 }],
    ]);
    expect(summary(read(config(undefined)).rows)).toEqual([
      ['tiger:county:99001', 1_000, '2026-10-01', { democratic: 500, republican: 250 }],
      ['tiger:county:99003', 10, '2026-10-01', { republican: 3 }],
    ]);
  });
});

describe('a district file of county parts and subtotals', () => {
  it("reads each district's subtotal row under the label above it and passes over the parts", async () => {
    const csv = [
      'District,County,Dem,Rep,Total',
      '1,Fixture,100,50,200',
      ',Sample,10,5,20',
      ',Sub Total,110,55,220',
      '2,Sample,300,100,500',
      ',Sub Total,300,100,500',
      ',Sub Total,1,1,1',
      '9,Fixture,7,7,7',
      ',Sub Total,7,7,7',
      ',Grand Total,417,162,727',
      '',
    ].join('\n');
    const entry = registerEntry({
      id: 'zz-registration-stats',
      state: 'ZZ',
      list_format: 'csv_file',
      sheet: null,
      levels: [
        {
          level: 'cd',
          label_column: 'District',
          count_column: 'Total',
          active_column: null,
          filter: null,
          subtotal: { column: 'County', value: 'Sub Total' },
          party_columns: { democratic: 'Dem', republican: 'Rep' },
        },
      ],
      as_of: { kind: 'url_date', pattern: '_(\\d{4}_\\d{2}_\\d{2})\\.csv$' },
    });
    const tables = await readTables(Readable.from([Buffer.from(csv)]), 'csv_file');
    const read = readLevel({
      entry,
      level: levelOf(entry),
      tables,
      fileUrl: 'https://example.test/zz/districts_2026_11_30.csv',
      checkedAt: CHECKED,
      lookup: LOOKUP,
    });
    expect(read.mismatch).toBeNull();
    expect(summary(read.rows)).toEqual([
      ['tiger:cd:9901', 220, '2026-11-30', { democratic: 110, republican: 55 }],
      ['tiger:cd:9902', 500, '2026-11-30', { democratic: 300, republican: 100 }],
    ]);
    // The second subtotal of district 2 has no label above it; district 9 is no district.
    expect(read.skipped).toBe(1);
    expect(read.unmapped).toBe(1);
  });

  it('a level may not read both subtotal rows and an aggregate', () => {
    expect(() =>
      registerEntry({
        id: 'zz-registration-stats',
        state: 'ZZ',
        list_format: 'csv_file',
        sheet: null,
        levels: [
          {
            level: 'cd',
            label_column: 'District',
            count_column: 'Total',
            active_column: null,
            filter: null,
            aggregate: 'sum',
            subtotal: { column: 'County', value: 'Sub Total' },
          },
        ],
        as_of: { kind: 'column', column: 'Date' },
      }),
    ).toThrow();
  });
});

describe('a PDF registration table', () => {
  const header = (y: number): PdfLine => ({
    y,
    cells: [
      [40, 'County'],
      [200, 'Democratic'],
      [300, 'Republican'],
      [420, 'Total'],
    ],
  });
  const pdf = tablePdf([
    [
      { y: 760, cells: [[40, 'Registered voters by county as of November 1, 2024']] },
      header(730),
      {
        y: 715,
        cells: [
          [40, 'Fixture'],
          [210, '1,200'],
          [310, '800'],
          [425, '2,500'],
        ],
      },
      // No Democratic cell: the Republican count must not slide into its column.
      {
        y: 700,
        cells: [
          [40, 'Sample'],
          [310, '300'],
          [425, '900'],
        ],
      },
      {
        y: 685,
        cells: [
          [40, 'Nowhere'],
          [210, '5'],
          [310, '5'],
          [425, '10'],
        ],
      },
    ],
    [
      header(760),
      {
        y: 745,
        cells: [
          [40, 'Grand Total'],
          [210, '1,205'],
          [310, '1,105'],
          [425, '3,410'],
        ],
      },
    ],
  ]);
  const entry = registerEntry({
    id: 'zz-registration-stats',
    state: 'ZZ',
    list_format: 'pdf_file',
    sheet: null,
    levels: [
      {
        level: 'county',
        label_column: 'County',
        count_column: 'Total',
        active_column: null,
        filter: null,
        party_columns: { democratic: 'Democratic', republican: 'Republican' },
      },
    ],
    as_of: { kind: 'page_text', pattern: 'as of ([A-Z][a-z]+ \\d{1,2}, \\d{4})' },
  });

  it('places each cell under its header column, page after page, and dates it by the title', async () => {
    const tables = await readTables(Readable.from([Buffer.from(pdf)]), 'pdf_file');
    const read = readLevel({
      entry,
      level: levelOf(entry),
      tables,
      fileUrl: 'https://example.test/zz/registration.pdf',
      checkedAt: CHECKED,
      lookup: LOOKUP,
    });
    expect(read.mismatch).toBeNull();
    expect(summary(read.rows)).toEqual([
      ['tiger:county:99001', 2_500, '2024-11-01', { democratic: 1_200, republican: 800 }],
      ['tiger:county:99003', 900, '2024-11-01', { republican: 300 }],
    ]);
    expect(read.unmapped).toBe(1);
    // Page 2's repeated header is no count; its grand total is no district.
    expect(read.skipped).toBe(1);
  });

  it('a file that is not a PDF, or a PDF with no text, is a format error', async () => {
    await expect(
      readTables(Readable.from([Buffer.from('not a pdf')]), 'pdf_file'),
    ).rejects.toBeInstanceOf(StateStatisticsFormatError);
    await expect(
      readTables(Readable.from([Buffer.from(tablePdf([[]]))]), 'pdf_file'),
    ).rejects.toThrow('no text layer');
  });

  it('a PDF has no sheets', () => {
    expect(() =>
      registerEntry({
        id: 'zz-registration-stats',
        state: 'ZZ',
        list_format: 'pdf_file',
        sheet: 'Page 1',
        levels: [levelOf(entry)],
        as_of: { kind: 'column', column: 'Date' },
      }),
    ).toThrow();
  });
});

// Party committees' electorate from the registration by party.

function partyRef(input: {
  county: string;
  party: string;
  type?: 'party-committee' | 'party-precinct-committee';
  district?: string;
}): OfficeRefRow {
  const type = input.type ?? 'party-committee';
  const jurisdiction = `party:ZZ:${input.county}:${input.party}`;
  return OfficeRefRowSchema.parse({
    slug: `zz-${input.county}-${input.party}-${type}${input.district === undefined ? '' : '-statewide'}`,
    identity: `${jurisdiction}|${type}|county_approx:${jurisdiction}`,
    origin: 's04-expand',
    template_key: type,
    office_type_id: type,
    jurisdiction_key: jurisdiction,
    jurisdiction_kind: 'party',
    district_key: input.district ?? `county_approx:${jurisdiction}`,
    county_geoid: input.county,
    party: input.party,
    party_selection: 'primary_ballot',
    partisan: true,
    schedule: null,
    track_set: null,
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: null,
    term_years: null,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
  });
}

function countyRow(
  county: string,
  asOf: string,
  registered: number,
  parties?: Record<string, number>,
): StateStatisticsRow {
  return {
    level: 'county',
    label: 'Fixture',
    districtKey: `tiger:county:${county}`,
    registered,
    active: null,
    ...(parties === undefined ? {} : { parties }),
    asOf,
    sourceUrl: STATE_URL,
    checkedAt: CHECKED,
  };
}

async function writtenFacts(bucket: ReturnType<typeof createMemoryBucket>): Promise<unknown[]> {
  const facts: unknown[] = [];
  for await (const fact of readStageRows(
    bucket,
    's07-registration',
    'ZZ',
    S07_REGISTRATION_FILES.facts,
    FactSchema,
  )) {
    facts.push([fact.key, fact.field, fact.value]);
  }
  return facts;
}

describe('party committee electorates', () => {
  it("a county party committee takes its party's newest county count, with the file as its source", () => {
    const { facts, set, unknown } = partyElectorateFacts({
      rows: [
        countyRow('99001', '2024-10-01', 2_000, { democratic: 1_000, republican: 700 }),
        countyRow('99001', '2024-11-01', 2_100, { democratic: 1_100, republican: 900 }),
        countyRow('99003', '2024-11-01', 500),
      ],
      refs: [
        partyRef({ county: '99001', party: 'democratic' }),
        partyRef({ county: '99001', party: 'republican' }),
        partyRef({ county: '99001', party: 'green' }),
        partyRef({ county: '99003', party: 'democratic' }),
        partyRef({ county: '99001', party: 'democratic', type: 'party-precinct-committee' }),
        partyRef({ county: '99001', party: 'republican', district: 'tiger:state:99' }),
      ],
    });
    expect(facts).toEqual([
      {
        table: 'offices',
        key: 'zz-99001-democratic-party-committee',
        field: 'electorate',
        value: 1_100,
        evidence: {
          kind: 'dataset',
          value: 1_100,
          source_url: STATE_URL,
          quote: 'Fixture democratic: 1100 registered as of 2024-11-01',
          rule_citation: null,
          checked_at: CHECKED,
        },
        origin: 's07-registration',
      },
      expect.objectContaining({ key: 'zz-99001-republican-party-committee', value: 900 }),
    ]);
    expect(set).toBe(2);
    // The Green Party's count, a county with no party counts and a statewide area are unknown;
    // the precinct committee is never given a county's count.
    expect(unknown).toBe(3);
  });

  it('the stage writes the facts beside the rows', async () => {
    const bucket = createMemoryBucket();
    await stageOne(bucket);
    const states: string[] = [];
    const module = makeS07Registration({
      fetch: false,
      loadEavs: () => Promise.resolve([]),
      loadStateStatistics: () => Promise.resolve(ZZ_REGISTER),
      readers: {
        'zz-registration-stats': () =>
          Promise.resolve({
            rows: [countyRow('99001', '2024-11-01', 2_100, { democratic: 1_100 })],
            unmapped: {},
            datasets: {},
          }),
      },
      loadOfficeRefs: (_ctx, state) => {
        states.push(state);
        return Promise.resolve([
          partyRef({ county: '99001', party: 'democratic' }),
          partyRef({ county: '99001', party: 'democratic', type: 'party-precinct-committee' }),
        ]);
      },
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    expect(states).toEqual(['ZZ']);
    expect(await writtenFacts(bucket)).toEqual([
      ['zz-99001-democratic-party-committee', 'electorate', 1_100],
    ]);
    expect(await written(bucket)).toEqual([`${COUNTY}|2024-11-01|state_statistics 2100`]);
  });

  it('a state whose file gives no party counts writes no facts and reads no offices', async () => {
    const bucket = createMemoryBucket();
    await stageOne(bucket);
    const module = makeS07Registration({
      fetch: false,
      loadEavs: () => Promise.resolve([]),
      loadStateStatistics: () => Promise.resolve(ZZ_REGISTER),
      readers: {
        'zz-registration-stats': () =>
          Promise.resolve({
            rows: [countyRow('99001', '2024-11-01', 2_100)],
            unmapped: {},
            datasets: {},
          }),
      },
      loadOfficeRefs: () => Promise.reject(new Error('read without party counts')),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    expect((await runStage(module, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    expect(await writtenFacts(bucket)).toEqual([]);
  });
});

describe('the register', () => {
  it('keeps the party columns of the states that publish registration by party', async () => {
    const register = await loadStateStatistics();
    const parties = Object.fromEntries(
      register.states.map((entry) => [
        entry.state,
        entry.levels.flatMap((level) => Object.keys(level.party_columns ?? {})),
      ]),
    );
    expect(parties).toMatchObject({
      KS: ['democratic', 'republican', 'libertarian'],
      PA: ['democratic', 'republican'],
      VA: [],
    });
  });
});

describe('ncVipWholePrecinctRegistrations', () => {
  const sampleFiles = {
    year: 2026 as const,
    asOf: '2026-10-15',
    sourceUrl: 'https://s3.amazonaws.com/dl.ncsbe.gov/data/vipFeed/vipFeed-37-2026-11-03.zip',
    localityTxt: 'id,name\nloc1,WAKE COUNTY\n',
    electoralDistrictTxt: [
      'id,name,type,other_type',
      'ed-house,NC HOUSE DISTRICT 11,state-house,',
      'ed-town,TOWN OF APEX,municipality,',
      'ed-split,COUNTY COMMISSION DISTRICT 2,county-council,',
    ].join('\n'),
    precinctTxt: [
      'id,locality_id,number,electoral_district_ids',
      'p1,loc1,01-01,ed-house ed-town ed-split',
      'p1b,loc1,01-01,ed-house ed-town',
    ].join('\n'),
  };
  const voterStatsRaw = 'county_desc\tprecinct_abbrv\ttotal_voters\nWAKE\t01-01\t4200\n';

  it('emits whole-precinct districts while skipping municipal and split districts', async () => {
    const out = await ncVipWholePrecinctRegistrations({
      districts: new Set(['tiger:sldl:37011']),
      ncVip: {
        vipFiles: sampleFiles,
        voterStatsRaw,
        checkedAt: CHECKED,
        resolveDistrictKey: (row) => (row.districtId === 'ed-house' ? 'tiger:sldl:37011' : null),
      },
    });
    expect(out.skippedMunicipal).toBe(1);
    expect(out.skippedSplitDistricts).toBe(1);
    expect(out.unmapped).toBe(0);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.district_key).toBe('tiger:sldl:37011');
    expect(out.rows[0]?.registered).toBe(4200);
  });

  it('returns empty safely when feed or voter stats are missing', async () => {
    const out = await ncVipWholePrecinctRegistrations({
      districts: new Set(['tiger:sldl:37011']),
      ncVip: {
        checkedAt: CHECKED,
        resolveDistrictKey: () => 'tiger:sldl:37011',
      },
    });
    expect(out).toEqual({ rows: [], skippedMunicipal: 0, skippedSplitDistricts: 0, unmapped: 0 });
  });

  it('refuses individual NC voter file paths', async () => {
    await expect(
      ncVipWholePrecinctRegistrations({
        districts: new Set(['tiger:sldl:37011']),
        ncVip: {
          vipFiles: sampleFiles,
          voterStatsRaw,
          voterStatsUrl: 'https://s3.amazonaws.com/dl.ncsbe.gov/data/ncvoter_Statewide.zip',
          checkedAt: CHECKED,
          resolveDistrictKey: () => 'tiger:sldl:37011',
        },
      }),
    ).rejects.toThrow(/forbidden/u);
  });
});
