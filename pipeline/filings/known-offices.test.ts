// A filing adapter's contest map places candidacies on stage 2's known offices (the legislature's
// and Congress's seats) as well as stage 4's (D-1048): Kansas's list and contest map over a context
// the loader reads from stage outputs, the way a live run reads them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { BFilingSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { filingsRunContext, memoryBucket, writeStageOutput } from '../testing/filings.ts';
import { ksParseContext } from './adapters/ks-sos/__fixtures__/zz-parse-context.fixtures.ts';
import { parseKsList } from './adapters/ks-sos/adapter.ts';
import { loadParseContext } from './context.ts';
import { putRawSnapshot } from './raw-snapshot.ts';
import { runFilings } from './run.ts';
import { sourceFileKey } from './state-files.ts';
import type { FilingAdapter, ParseContext } from './types.ts';

const LIST = readFileSync(
  join(import.meta.dirname, 'adapters/ks-sos/__fixtures__/ks-sos-2026-12-15.csv'),
);
const NOW = '2026-12-15T09:29:00.000Z';
const HOUSE_73 = 'ks-kansas-state-house-district-73';

/** The office types stage 2 builds (PIPE-known-bodies): every other office is stage 4's. */
const KNOWN_TYPES: ReadonlySet<string> = new Set([
  'us-house',
  'us-senate',
  'state-house',
  'state-senate',
]);

function officeRows(parse: ParseContext, known: boolean): Record<string, unknown>[] {
  return parse.offices
    .filter((office) => KNOWN_TYPES.has(office.officeTypeId) === known)
    .map((office) => ({
      slug: office.slug,
      title: office.title,
      jurisdiction_key: office.jurisdictionKey,
      district_key: office.districtKey,
      office_type_id: office.officeTypeId,
      seats: office.seats,
      placeholder: office.placeholder,
    }));
}

/**
 * The Kansas fixture context as stage outputs: units in stage 1, the legislative and congressional
 * offices in stage 2 and every other office in stage 4. Kansas has a rules module, so stage 4 dates
 * every office, the known ones included; with `known` false there is no stage 2 output.
 */
async function ksBucket(known: boolean): Promise<DataBucket> {
  const bucket = memoryBucket();
  await writeStageOutput(bucket, 's01-base', 'KS', {
    jurisdictions: ksParseContext.jurisdictions.map((unit) => ({
      source_key: unit.key,
      kind: unit.kind,
      name: unit.name,
      parent_key: unit.parentKey,
    })),
    districts: ksParseContext.districts.map((district) => ({
      source_key: district.key,
      jurisdiction_key: district.jurisdictionKey,
      name: district.name,
    })),
  });
  if (known) {
    await writeStageOutput(bucket, 's02-known', 'KS', {
      offices: officeRows(ksParseContext, true),
      elections: [],
    });
  }
  await writeStageOutput(bucket, 's04-expand', 'KS', {
    offices: officeRows(ksParseContext, false),
    elections: ksParseContext.elections.map((election) => ({
      source_key: election.key,
      office_key: election.officeSlug,
      election_date: election.date,
      kind: election.kind,
      party: election.party,
    })),
  });
  return bucket;
}

function hints(parse: ParseContext): Map<string, string | null> {
  return new Map(
    parseKsList(LIST, parse).rows.map((filing) => [filing.row.name, filing.officeHint]),
  );
}

describe('placing on stage 2’s offices', () => {
  it('the Kansas fixture context holds stage 2 offices', () => {
    expect(ksParseContext.offices.find((office) => office.slug === HOUSE_73)?.officeTypeId).toBe(
      'state-house',
    );
  });

  it('a state house seat of stage 2 gets the candidacy the contest map places', async () => {
    const live = await loadParseContext(
      filingsRunContext({ bucket: await ksBucket(true), now: NOW }),
      'KS',
      '2026-12-15',
    );
    const placed = hints(live);
    const robertson = [...placed.entries()].find(([name]) => name.includes('Robertson'));
    expect(robertson?.[1]).toBe(HOUSE_73);
    // The loaded context places every row the hand-built one does, and on the same offices.
    expect(placed).toEqual(hints(ksParseContext));
    expect([...placed.values()].filter((hint) => hint !== null)).toHaveLength(18);
  });

  it('with stage 4 alone the legislative and congressional rows had no office', async () => {
    const expandOnly = await loadParseContext(
      filingsRunContext({ bucket: await ksBucket(false), now: NOW }),
      'KS',
      '2026-12-15',
    );
    const before = hints(expandOnly);
    const after = hints(ksParseContext);
    // The same rows either way: stage 2's offices change where rows are placed, never how many there are.
    expect([...before.keys()]).toEqual([...after.keys()]);
    const gained = [...after.entries()].filter(
      ([name, hint]) => hint !== null && before.get(name) === null,
    );
    expect(gained.length).toBeGreaterThan(0);
    const types = new Set(
      gained.map(
        ([, hint]) => ksParseContext.offices.find((office) => office.slug === hint)?.officeTypeId,
      ),
    );
    expect([...types].every((type) => type !== undefined && KNOWN_TYPES.has(type))).toBe(true);
  });

  it('the filings runner writes the stage 2 office as the row’s office hint', async () => {
    const bucket = await ksBucket(true);
    const adapter: FilingAdapter = {
      id: 'ks-sos',
      state: 'KS',
      class: 'single_file',
      conditional: false,
      coversLocalOffices: false,
      fetch: (ctx) =>
        putRawSnapshot(ctx.run.bucket, {
          state: 'KS',
          source: 'ks-sos',
          now: ctx.run.now,
          ext: 'csv',
          body: LIST,
          url: 'https://sos.ks.gov/elections/elections_upcoming_candidate.aspx',
          status: 200,
        }),
      parse: parseKsList,
    };
    const result = await runFilings(filingsRunContext({ bucket, now: NOW }), {
      sources: ['ks-sos'],
      states: null,
      fromArchive: false,
      dryRun: false,
      publish: false,
      adapters: [adapter],
    });
    expect(result.outcomes[0]).toMatchObject({ source: 'ks-sos', outcome: 'full' });
    const rows = gunzipSync(
      (await bucket.getBytes(sourceFileKey('KS', 'ks-sos', 'rows'))) ?? new Uint8Array(),
    )
      .toString('utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BFilingSchema.parse(JSON.parse(line)));
    expect(rows.find((row) => row.raw.name.includes('Robertson'))?.office_hint).toBe(HOUSE_73);
    // One row per list row: reading two outputs places rows, it never adds any.
    expect(rows).toHaveLength(parseKsList(LIST, ksParseContext).rows.length);
    expect(rows.filter((row) => row.office_hint !== null)).toHaveLength(18);
  });
});
