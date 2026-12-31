// PIPE-coverage-report: the readable coverage report of a full bundle, reports/coverage/<version>.md.
// One section per state and DC, the office-type table of PIPE-coverage-stats, the three
// gaps of D-320, incumbent cash (D-324), completeness counts, the party-committee selection
// method (D-318), the filing adapter and blocked hosts (D-325, D-326), and every partial area
// labelled "partial". A count the inputs lack reads "not known yet", never 0.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { Transform } from 'node:stream';
import {
  BElectionSchema,
  BFilingTrackSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BundleManifestSchema,
  LevelSchema,
  RefIdSchema,
  STATE_CODES,
  actOnValue,
  headlineDeadline,
  localDateTimeIn,
  nextElectionDeadline,
  officeCompleteness,
  payValue,
} from '@citizenrun/shared';
import type {
  BundleFileName,
  BundleManifest,
  Completeness,
  ElectionDeadline,
  HeadlineTrack,
} from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import { NdjsonLineError, readNdjsonGz } from '../lib/ndjson.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { readTemplateOutput } from '../templates/output.ts';
import { CoverageStatsSchema, summarizeStateSeatCoverage } from './coverage.ts';
import type { CoverageStats } from './coverage.ts';

type StateStats = CoverageStats['states'][string];
type TypeStats = StateStats['by_office_type'][string];
type LevelGroup = 'federal' | 'state' | 'local';
type Counts = { complete: number; partial: number; minimal: number };

const TERRITORIES: ReadonlySet<string> = new Set(['PR', 'GU', 'VI', 'AS', 'MP']);

function byteOrder(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** The 50 states and DC: STATE_CODES without the five territories, sorted. */
export const JURISDICTIONS_51: readonly string[] = Object.freeze(
  STATE_CODES.filter((code) => !TERRITORIES.has(code)).sort(byteOrder),
);

// D-695
export const OFFICE_TYPES_NOT_ELECTED: readonly string[] = [];

export type LeftOut = {
  readonly jurisdictions: readonly string[];
  readonly officeTypes: readonly string[];
};

export type BundleTallies = {
  readonly asOf: string; // the manifest's created_at
  readonly stateNames: Readonly<Record<string, string>>; // from the bundle's state:<ST> rows
  readonly completeness: Readonly<
    Record<string, Readonly<Record<string, { complete: number; partial: number; minimal: number }>>>
  >; // state → office type
  readonly cash: Readonly<
    Record<string, Readonly<Record<LevelGroup, { holders: number; known: number }>>>
  >;
};

export type PartyMethod = {
  readonly value: 'primary_ballot' | 'caucus' | 'party_meeting' | 'none';
  readonly citation: string;
} | null;

/** Why the report could not be made; the CLI exits 1 with `coverage.<code>` and the key. */
export class CoverageReportError extends Error {
  override readonly name = 'CoverageReportError';
  readonly code: 'stats_missing' | 'bundle_missing' | 'bundle_invalid';
  readonly objectKey: string;

  constructor(code: CoverageReportError['code'], objectKey: string) {
    super(`coverage report: ${code} (${objectKey})`);
    this.code = code;
    this.objectKey = objectKey;
  }
}

// ---------------------------------------------------------------------------------------------
// Left out

function officesOfType(stats: CoverageStats, id: string): number {
  let total = 0;
  for (const state of Object.values(stats.states)) {
    total += state.by_office_type[id]?.offices ?? 0;
  }
  return total;
}

/**
 * The jurisdictions of the 51 with no stats entry or no offices, sorted, and the office types (in
 * the order given, which is data/office-types.yaml's) with no office in any state, apart from the
 * types of `notElected` (D-695). Placeholder offices count as offices.
 */
export function findLeftOut(
  stats: CoverageStats,
  officeTypes: readonly string[],
  notElected: readonly string[] = OFFICE_TYPES_NOT_ELECTED,
): LeftOut {
  const apart = new Set(notElected);
  return {
    jurisdictions: JURISDICTIONS_51.filter((code) => {
      const state = stats.states[code];
      return state === undefined || state.offices.total === 0;
    }),
    officeTypes: officeTypes.filter((id) => !apart.has(id) && officesOfType(stats, id) === 0),
  };
}

// ---------------------------------------------------------------------------------------------
// Bundle tallies

function bundleKey(manifestKey: string, path: string): string {
  const key = posix.normalize(posix.join(posix.dirname(manifestKey), path));
  if (!key.startsWith('bundles/') || key.split('/').includes('..')) {
    throw new CoverageReportError('bundle_invalid', manifestKey);
  }
  return key;
}

async function readManifest(ctx: RunContext, key: string): Promise<BundleManifest> {
  let manifest: BundleManifest | null;
  try {
    manifest = await ctx.bucket.getJson(key, BundleManifestSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      throw new CoverageReportError('bundle_invalid', key);
    }
    throw error;
  }
  if (manifest === null) {
    throw new CoverageReportError('bundle_missing', key);
  }
  return manifest;
}

/** Every row of the manifest's files of `name`, streamed, each file checked against its manifest entry. */
async function* bundleRows<T>(
  ctx: RunContext,
  manifest: BundleManifest,
  manifestKey: string,
  name: BundleFileName,
  schema: z.ZodType<T>,
): AsyncIterable<T> {
  for (const entry of manifest.files.filter((file) => file.name === name)) {
    const key = bundleKey(manifestKey, entry.path);
    const found = await ctx.bucket.getStream(key);
    if (found === null) {
      throw new CoverageReportError('bundle_invalid', key);
    }
    const hash = createHash('sha256');
    let bytes = 0;
    const counted = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        bytes += chunk.length;
        done(null, chunk);
      },
    });
    const onError = (error: Error): void => {
      if (!counted.destroyed) {
        counted.destroy(error);
      }
    };
    found.body.on('error', onError);
    found.body.pipe(counted);
    try {
      yield* readNdjsonGz(counted, schema);
    } catch (error) {
      if (error instanceof NdjsonLineError) {
        throw new CoverageReportError('bundle_invalid', key);
      }
      throw error;
    } finally {
      found.body.off('error', onError);
      found.body.unpipe(counted);
      if (!found.body.destroyed) {
        found.body.destroy();
      }
      if (!counted.destroyed) {
        counted.destroy();
      }
    }
    if (bytes !== entry.bytes || hash.digest('hex') !== entry.sha256) {
      throw new CoverageReportError('bundle_invalid', key);
    }
  }
}

/** Federal; state; local for county, local and special office types (D-324). */
const LEVEL_GROUP: Readonly<Record<string, LevelGroup>> = {
  federal: 'federal',
  state: 'state',
  county: 'local',
  local: 'local',
  special: 'local',
};

function levelGroup(level: string | undefined): LevelGroup | null {
  return level === undefined ? null : (LEVEL_GROUP[level] ?? null);
}

function emptyCash(): Record<LevelGroup, { holders: number; known: number }> {
  return {
    federal: { holders: 0, known: 0 },
    state: { holders: 0, known: 0 },
    local: { holders: 0, known: 0 },
  };
}

/**
 * The completeness labels per state and office type, by the functions the loader uses
 * (PIPE-loader-completeness) with each office's day in its jurisdiction's zone at the manifest's
 * `created_at`, and the current holders and known cash per state and level group. Streams the
 * jurisdictions, filing tracks, elections, offices and officeholders files in that order, keeping
 * only the small maps each later step needs.
 */
export async function tallyBundle(
  ctx: RunContext,
  manifestKey: string,
  officeLevels: ReadonlyMap<string, string>,
): Promise<BundleTallies> {
  const manifest = await readManifest(ctx, manifestKey);
  const asOf = manifest.created_at;
  const at = new Date(asOf);
  const rows = <T>(name: BundleFileName, schema: z.ZodType<T>) =>
    bundleRows(ctx, manifest, manifestKey, name, schema);

  // 1. Jurisdictions: the state and zone of each, and each state's name.
  const places = new Map<string, { state: string; timezone: string | null }>();
  const stateNames: Record<string, string> = {};
  for await (const row of rows('jurisdictions', BJurisdictionSchema)) {
    places.set(row.source_key, { state: row.state, timezone: row.timezone });
    if (row.source_key === `state:${row.state}`) {
      stateNames[row.state] = row.name;
    }
  }

  // 2. Filing tracks: per election, the tracks that close on its earliest closing date.
  const earliest = new Map<string, HeadlineTrack[]>();
  for await (const row of rows('filing_tracks', BFilingTrackSchema)) {
    if (row.closes_on === null) {
      continue;
    }
    const track: HeadlineTrack = {
      track: row.track,
      closesOn: row.closes_on,
      closesTime: row.closes_time,
      confidence: row.confidence,
      closesOnConfidence: row.field_meta.closes_on?.confidence ?? null,
    };
    const kept = earliest.get(row.election_key);
    const closesOn = kept?.[0]?.closesOn ?? null;
    if (kept === undefined || closesOn === null || row.closes_on < closesOn) {
      earliest.set(row.election_key, [track]);
    } else if (row.closes_on === closesOn) {
      kept.push(track);
    }
  }

  // 3. Elections: per office, each election with its headline deadline (L-headline-deadline).
  const elections = new Map<string, ElectionDeadline[]>();
  for await (const row of rows('elections', BElectionSchema)) {
    const headline = headlineDeadline(earliest.get(row.source_key) ?? []);
    const list = elections.get(row.office_key) ?? [];
    list.push({
      electionDate: row.election_date,
      filingDeadline: headline.date,
      deadlineConfidence: headline.confidence,
      kind: row.kind,
    });
    elections.set(row.office_key, list);
  }
  earliest.clear();

  // 4. Offices: each office's label, counted per state and office type.
  const completeness: Record<string, Record<string, Counts>> = {};
  const cash: Record<string, Record<LevelGroup, { holders: number; known: number }>> = {};
  const officeHome = new Map<string, { state: string; group: LevelGroup | null }>();
  for await (const row of rows('offices', BOfficeSchema)) {
    const place = places.get(row.jurisdiction_key);
    if (place === undefined) {
      throw new CoverageReportError('bundle_invalid', manifestKey);
    }
    const meta = row.field_meta;
    const label: Completeness = officeCompleteness({
      placeholder: row.placeholder,
      filingFee: actOnValue(row.filing_fee_cents, meta.filing_fee_cents),
      signatures: actOnValue(row.signatures_required, meta.signatures_required),
      whereToFile: actOnValue(row.where_to_file, meta.where_to_file),
      pay: payValue(
        { value: row.pay_annual_cents, meta: meta.pay_annual_cents },
        { value: row.pay_amount_cents, meta: meta.pay_amount_cents },
      ),
      filingDeadline: nextElectionDeadline(
        elections.get(row.slug) ?? [],
        localDateTimeIn(place.timezone, at).date,
      ),
    });
    const byType = (completeness[place.state] ??= {});
    const counts = (byType[row.office_type_id] ??= { complete: 0, partial: 0, minimal: 0 });
    counts[label] += 1;
    cash[place.state] ??= emptyCash();
    officeHome.set(row.slug, {
      state: place.state,
      group: levelGroup(officeLevels.get(row.office_type_id)),
    });
  }
  elections.clear();
  places.clear();

  // 5. Officeholders: current holders and known cash, per state and level group (D-324).
  for await (const row of rows('officeholders', BOfficeholderSchema)) {
    if (row.until !== null) {
      continue;
    }
    const home = officeHome.get(row.office_key);
    if (home === undefined || home.group === null) {
      continue;
    }
    const group = (cash[home.state] ??= emptyCash())[home.group];
    group.holders += 1;
    if (row.cash_on_hand_cents !== null) {
      group.known += 1;
    }
  }

  return { asOf, stateNames, completeness, cash };
}

// ---------------------------------------------------------------------------------------------
// The Markdown

const NOT_KNOWN = 'not known yet';
const PARTIAL = ' (partial)';

const SELECTION_LABEL: Readonly<Record<NonNullable<PartyMethod>['value'], string>> = {
  primary_ballot: 'primary ballot',
  caucus: 'caucus',
  party_meeting: 'party meeting',
  none: 'none (no party committee offices)',
};

const TYPE_HEADER =
  '| Office type | Offices | Pay known | Deadline known | Fee known | Signatures known | Where to file known | Results | High | Medium | Low | Complete | Partial | Minimal | |';
const TYPE_RULE =
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
const SEAT_HEADER = '| Office kind | with_person | with_address | with_neither | on_hold |';
const SEAT_RULE = '| --- | --- | --- | --- | --- |';
const SUMMARY_HEADER =
  '| Jurisdiction | Offices | Placeholders | Complete | Partial | Minimal | Template | Rules | Filing adapter | Status |';
const SUMMARY_RULE = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';

type ReportInput = {
  version: string;
  generatedAt: string;
  stats: CoverageStats;
  tallies: BundleTallies;
  partyMethods: Readonly<Record<string, PartyMethod>>;
  officeTypes: readonly { id: string; level: string }[];
  leftOut: LeftOut;
  notElected?: readonly string[];
};

type Built = { text: string; sections: number; partialStates: readonly string[] };

/** A free-text input on one line. */
function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function suffix(partial: boolean): string {
  return partial ? PARTIAL : '';
}

function cells(values: readonly string[]): string {
  return `| ${values.join(' | ')} |`.replace(/ {2}\|$/, ' |');
}

function sumCounts(byType: Readonly<Record<string, Counts>>): Counts {
  const total = { complete: 0, partial: 0, minimal: 0 };
  for (const counts of Object.values(byType)) {
    total.complete += counts.complete;
    total.partial += counts.partial;
    total.minimal += counts.minimal;
  }
  return total;
}

/** The state's completeness counts: the bundle's, zero for a state with no office, else not known. */
function stateCounts(state: StateStats, tallies: BundleTallies, code: string): Counts | null {
  const byType = tallies.completeness[code];
  if (byType !== undefined) {
    return sumCounts(byType);
  }
  return state.offices.total === 0 ? { complete: 0, partial: 0, minimal: 0 } : null;
}

function typeCounts(
  entry: TypeStats,
  tallies: BundleTallies,
  code: string,
  id: string,
): Counts | null {
  const counts = tallies.completeness[code]?.[id];
  if (counts !== undefined) {
    return counts;
  }
  return entry.offices === 0 ? { complete: 0, partial: 0, minimal: 0 } : null;
}

function rulesCell(state: StateStats): string {
  if (state.rules === null) {
    return NOT_KNOWN;
  }
  return `${String(state.rules.fixtures)} fixtures, ${state.rules.passing ? 'passing' : 'failing'}`;
}

function adapterCell(state: StateStats): string {
  if (state.filing_adapter.status === 'none') {
    return 'none';
  }
  return state.filing_adapter.id === null ? NOT_KNOWN : `\`${state.filing_adapter.id}\``;
}

function heading(code: string, tallies: BundleTallies, partial: boolean): string {
  const name = tallies.stateNames[code];
  const title = name === undefined ? code : `${oneLine(name)} (${code})`;
  return `## ${title}${suffix(partial)}`;
}

/** The office types of the state's stats, in data/office-types.yaml order, then any other in byte order. */
function typeOrder(state: StateStats, fileOrder: readonly string[]): readonly string[] {
  const known = new Set(fileOrder);
  return [
    ...fileOrder.filter((id) => state.by_office_type[id] !== undefined),
    ...Object.keys(state.by_office_type)
      .filter((id) => !known.has(id))
      .sort(byteOrder),
  ];
}

function typeRow(
  id: string,
  entry: TypeStats,
  counts: Counts | null,
): { line: string; partial: boolean } {
  const partial =
    entry.offices > 0 &&
    (entry.pay_known < entry.offices ||
      entry.deadline_known < entry.offices ||
      entry.fee_known < entry.offices ||
      entry.signatures_known < entry.offices ||
      entry.where_known < entry.offices ||
      entry.results_source === 'estimate' ||
      entry.results_source === 'mixed' ||
      counts === null ||
      counts.partial + counts.minimal > 0);
  const line = cells([
    `\`${id}\``,
    String(entry.offices),
    String(entry.pay_known),
    String(entry.deadline_known),
    String(entry.fee_known),
    String(entry.signatures_known),
    String(entry.where_known),
    entry.results_source,
    String(entry.confidence.high),
    String(entry.confidence.medium),
    String(entry.confidence.low),
    counts === null ? NOT_KNOWN : String(counts.complete),
    counts === null ? NOT_KNOWN : String(counts.partial),
    counts === null ? NOT_KNOWN : String(counts.minimal),
    partial ? 'partial' : '',
  ]);
  return { line, partial };
}

function cashLine(code: string, tallies: BundleTallies): string {
  const cash = tallies.cash[code];
  if (cash === undefined) {
    return `- Incumbent cash known: ${NOT_KNOWN}`;
  }
  const local =
    cash.local.known === 0
      ? `local not known yet (${String(cash.local.holders)} holders)`
      : `local ${String(cash.local.known)} of ${String(cash.local.holders)}`;
  return (
    `- Incumbent cash known: federal ${String(cash.federal.known)} of ${String(cash.federal.holders)}; ` +
    `state ${String(cash.state.known)} of ${String(cash.state.holders)}; ${local}`
  );
}

function partyLine(method: PartyMethod | undefined): string {
  if (method === undefined || method === null) {
    return `- Party committee selection: ${NOT_KNOWN}`;
  }
  return `- Party committee selection: ${SELECTION_LABEL[method.value]} (${oneLine(method.citation)})`;
}

/** A state with stats: the lines of its section after the heading, whether it is partial, and its counts. */
function stateSection(
  code: string,
  state: StateStats,
  input: ReportInput,
  fileOrder: readonly string[],
): { body: string[]; partial: boolean; counts: Counts | null } {
  const flags: boolean[] = [];
  const flag = (partial: boolean): string => {
    flags.push(partial);
    return suffix(partial);
  };
  const body: string[] = [];

  body.push(
    state.template === 'valid' ? '- Template: valid' : `- Template: ${state.template}${flag(true)}`,
  );

  if (state.rules === null) {
    body.push(`- Deadline rules: ${NOT_KNOWN}${flag(true)}`);
  } else if (state.rules.passing) {
    body.push(
      `- Deadline rules: ${String(state.rules.fixtures)} fixtures, passing, newest source ${state.rules.newest_source ?? NOT_KNOWN}`,
    );
  } else {
    body.push(`- Deadline rules: ${String(state.rules.fixtures)} fixtures, failing${flag(true)}`);
  }

  const adapter = state.filing_adapter;
  if (adapter.status === 'none') {
    body.push(
      `- Filing adapter: none: ${adapter.reason === null ? NOT_KNOWN : oneLine(adapter.reason)}${flag(true)}`,
    );
  } else if (adapter.id === null) {
    body.push(`- Filing adapter: ${NOT_KNOWN}${flag(true)}`);
  } else {
    body.push(`- Filing adapter: \`${adapter.id}\``);
  }

  const hosts = [...state.blocked_hosts].sort(byteOrder);
  body.push(
    hosts.length === 0
      ? '- Blocked hosts: none'
      : `- Blocked hosts: ${hosts.map((host) => `\`${host}\``).join(', ')}${flag(true)}`,
  );

  body.push(partyLine(input.partyMethods[code]));

  const units = state.units;
  body.push(
    `- Units: ${String(units.county)} counties, ${String(units.city)} cities, ${String(units.township)} townships, ` +
      `${String(units.school_district)} school districts, ${String(units.special_district)} special districts, ` +
      `${String(units.coop)} co-ops, ${String(units.party)} party units`,
  );
  // The listing's units: co-ops and party units are not in the Census listing (D-320).
  const listed =
    units.county + units.city + units.township + units.school_district + units.special_district;
  const noWebsite = Math.max(0, listed - state.units_with_website);
  body.push(
    `- Units with no listed website: ${String(noWebsite)} of ${String(listed)}${flag(noWebsite > 0)}`,
  );
  body.push(
    `- Ward seats without boundaries: ${String(state.districts.parent_fallback)}${flag(state.districts.parent_fallback > 0)}`,
  );
  body.push(
    `- Special districts without boundaries: ${String(state.districts.county_approx)}${flag(state.districts.county_approx > 0)}`,
  );

  const ai = state.ai;
  body.push(
    `- Crawled detail: ${String(ai.units_extracted)} units extracted, ${String(ai.units_queued)} queued` +
      `${ai.budget_exhausted ? ', AI budget used up this month' : ''}${flag(ai.units_queued > 0 || ai.budget_exhausted)}`,
  );
  body.push(`- Ungrounded quotes: ${String(state.quotes_ungrounded)}`);

  const counts = stateCounts(state, input.tallies, code);
  body.push(
    counts === null
      ? `- Record completeness: ${NOT_KNOWN}${flag(true)}`
      : `- Record completeness: ${String(counts.complete)} complete, ${String(counts.partial)} partial, ` +
          `${String(counts.minimal)} minimal${flag(counts.partial + counts.minimal > 0)}`,
  );
  body.push(cashLine(code, input.tallies));

  const seatSummary = summarizeStateSeatCoverage(state.by_office_type);
  if (seatSummary.hasSeatCounts) {
    const pub = seatSummary.public;
    const party = seatSummary.party;
    const partyTotal =
      party.seats_with_person +
      party.seats_with_address +
      party.seats_with_neither +
      party.seats_on_hold;
    const partySuffix =
      partyTotal > 0
        ? `; party committees apart: ${String(party.seats_with_person)} with_person, ${String(party.seats_with_address)} with_address, ${String(party.seats_with_neither)} with_neither`
        : '';
    body.push(
      `- Seats: ${String(pub.seats_with_person)} with_person, ${String(pub.seats_with_address)} with_address, ${String(pub.seats_with_neither)} with_neither; ${String(pub.seats_on_hold)} on_hold${partySuffix}`,
    );
  }

  body.push('');
  if (state.offices.total === 0) {
    flags.push(true);
    body.push('No offices in this bundle: left out.');
  } else {
    body.push(TYPE_HEADER, TYPE_RULE);
    const orderedTypes = typeOrder(state, fileOrder);
    for (const id of orderedTypes) {
      const entry = state.by_office_type[id];
      if (entry === undefined) {
        continue;
      }
      const row = typeRow(id, entry, typeCounts(entry, input.tallies, code, id));
      flags.push(row.partial);
      body.push(row.line);
    }
    if (seatSummary.hasSeatCounts) {
      body.push('', SEAT_HEADER, SEAT_RULE);
      for (const id of orderedTypes) {
        const entry = state.by_office_type[id];
        if (entry === undefined) continue;
        body.push(
          cells([
            id,
            entry.seats_with_person === undefined ? NOT_KNOWN : String(entry.seats_with_person),
            entry.seats_with_address === undefined ? NOT_KNOWN : String(entry.seats_with_address),
            entry.seats_with_neither === undefined ? NOT_KNOWN : String(entry.seats_with_neither),
            entry.seats_on_hold === undefined ? NOT_KNOWN : String(entry.seats_on_hold),
          ]),
        );
      }
    }
  }
  return { body, partial: flags.some(Boolean), counts };
}

function build(input: ReportInput): Built {
  const notElected = input.notElected ?? OFFICE_TYPES_NOT_ELECTED;
  const fileOrder = input.officeTypes.map((type) => type.id);
  const { stats, tallies } = input;
  const codes = [
    ...JURISDICTIONS_51,
    ...Object.keys(stats.states)
      .filter((code) => !JURISDICTIONS_51.includes(code))
      .sort(byteOrder),
  ];

  const summary: string[] = [SUMMARY_HEADER, SUMMARY_RULE];
  const sections: string[] = [];
  const partialStates: string[] = [];
  for (const code of codes) {
    const state = stats.states[code];
    if (state === undefined) {
      partialStates.push(code);
      summary.push(cells([code, ...Array<string>(8).fill(NOT_KNOWN), 'partial']));
      sections.push(heading(code, tallies, true), '', 'No offices in this bundle: left out.', '');
      continue;
    }
    const section = stateSection(code, state, input, fileOrder);
    if (section.partial) {
      partialStates.push(code);
    }
    const counts = section.counts;
    summary.push(
      cells([
        code,
        String(state.offices.total),
        String(state.offices.placeholder),
        counts === null ? NOT_KNOWN : String(counts.complete),
        counts === null ? NOT_KNOWN : String(counts.partial),
        counts === null ? NOT_KNOWN : String(counts.minimal),
        state.template,
        rulesCell(state),
        adapterCell(state),
        section.partial ? 'partial' : 'complete',
      ]),
    );
    sections.push(heading(code, tallies, section.partial), '', ...section.body, '');
  }

  const leftOut: string[] = [
    ...input.leftOut.jurisdictions.map((code) => `- ${code}: no offices in the bundle.`),
    ...input.leftOut.officeTypes.map(
      (id) => `- Office type \`${id}\`: no office in any jurisdiction.`,
    ),
  ];
  const apart = new Set(notElected);
  const electedNowhere = fileOrder.filter((id) => apart.has(id) && officesOfType(stats, id) === 0);

  const lines = [
    `# Coverage report, bundle ${input.version}`,
    '',
    `Generated ${input.generatedAt} from reports/coverage/${input.version}.json, the bundle's offices, elections, ` +
      `filing tracks, officeholders and jurisdictions as of ${tallies.asOf}, and the newest template outputs.`,
    '',
    '## Summary',
    '',
    ...summary,
    '',
    '## Left out',
    '',
    ...(leftOut.length === 0 ? ['None.'] : leftOut),
    '',
  ];
  if (electedNowhere.length > 0) {
    lines.push(
      '### No jurisdiction elects this type',
      '',
      ...electedNowhere.map(
        (id) => `- Office type \`${id}\`: no jurisdiction of the 51 elects it.`,
      ),
      '',
    );
  }
  lines.push(...sections);
  return {
    text: `${lines.join('\n').trimEnd()}\n`,
    sections: codes.length,
    partialStates: [...partialStates].sort(byteOrder),
  };
}

/** The report's Markdown. Pure: the same inputs give the same bytes. */
export function renderCoverageReport(input: {
  version: string;
  generatedAt: string;
  stats: CoverageStats;
  tallies: BundleTallies;
  partyMethods: Readonly<Record<string, PartyMethod>>;
  officeTypes: readonly { id: string; level: string }[];
  leftOut: LeftOut;
  notElected?: readonly string[]; // defaults to OFFICE_TYPES_NOT_ELECTED
}): string {
  return build(input).text;
}

// ---------------------------------------------------------------------------------------------
// The command

const OfficeTypesFileSchema = z.array(z.looseObject({ id: RefIdSchema, level: LevelSchema }));
const MARKDOWN_TYPE = 'text/markdown; charset=utf-8';

async function readStats(ctx: RunContext, key: string): Promise<CoverageStats> {
  let stats: CoverageStats | null;
  try {
    stats = await ctx.bucket.getJson(key, CoverageStatsSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      throw new CoverageReportError('stats_missing', key);
    }
    throw error;
  }
  if (stats === null) {
    throw new CoverageReportError('stats_missing', key);
  }
  return stats;
}

/**
 * `pnpm pipeline coverage --version <v>`: reads the stats, the bundle and the newest template
 * outputs, writes reports/coverage/<v>.md (and `out`, when set; neither on a dry run) and returns
 * the left-out lists, by which the CLI exits 1, and the partial states.
 */
export async function runCoverageReport(
  ctx: RunContext,
  opts: { readonly version: string; readonly out: string | null; readonly dryRun: boolean },
): Promise<{ reportKey: string; leftOut: LeftOut; partialStates: readonly string[] }> {
  const statsKey = bucketKeys.coverage(opts.version);
  const reportKey = statsKey.replace(/\.json$/, '.md');
  const stats = await readStats(ctx, statsKey);
  const manifestKey = bucketKeys.bundleFile(opts.version, 'manifest.json');
  const officeTypes = (
    await readYamlFile(join(dataDir(), 'office-types.yaml'), OfficeTypesFileSchema)
  ).map((row) => ({ id: row.id, level: row.level }));
  const tallies = await tallyBundle(
    ctx,
    manifestKey,
    new Map(officeTypes.map((type) => [type.id, type.level] as const)),
  );

  const partyMethods: Record<string, PartyMethod> = {};
  for (const state of Object.keys(stats.states).sort(byteOrder)) {
    const selection = (await readTemplateOutput(ctx, state))?.template.party_committee.selection;
    partyMethods[state] =
      selection === undefined ? null : { value: selection.value, citation: selection.citation };
  }

  const leftOut = findLeftOut(
    stats,
    officeTypes.map((type) => type.id),
  );
  const built = build({
    version: opts.version,
    generatedAt: ctx.now.toISOString(),
    stats,
    tallies,
    partyMethods,
    officeTypes,
    leftOut,
  });

  if (!opts.dryRun) {
    await ctx.bucket.putBytes(reportKey, new TextEncoder().encode(built.text), MARKDOWN_TYPE);
    if (opts.out !== null) {
      await mkdir(dirname(opts.out), { recursive: true });
      await writeFile(opts.out, built.text, 'utf8');
    }
  }
  ctx.log.info('coverage.report_written', {
    version: opts.version,
    sections: built.sections,
    leftOutJurisdictions: leftOut.jurisdictions.length,
    leftOutOfficeTypes: leftOut.officeTypes.length,
    dryRun: opts.dryRun,
  });
  return { reportKey, leftOut, partialStates: built.partialStates };
}
