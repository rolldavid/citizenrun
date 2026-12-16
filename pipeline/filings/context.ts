// The ParseContext of a state, read from the newest complete stage outputs (PIPE-runner rule 1):
// the units, offices and elections an adapter's contest map places rows against.
import { addDays } from '@citizenrun/rules';
import { ElectionKindSchema, IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { PreviousBundleUnreadable, previousPrecincts } from '../bundle/merge.ts';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../lib/runner.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { stateElections } from '../stages/shared/elections-io.ts';
import type {
  ContestDistrict,
  ContestElection,
  ContestJurisdiction,
  ContestOffice,
  ContestOfficeholder,
  ContestTrack,
  ParseContext,
} from './types.ts';

// The fields read from each B- row; z.object drops the rest of the row.
const JurisdictionFields = z.object({
  source_key: z.string(),
  kind: z.string(),
  name: z.string(),
  parent_key: z.string().nullable(),
});
const DistrictFields = z.object({
  source_key: z.string(),
  jurisdiction_key: z.string(),
  name: z.string(),
});
const OfficeFields = z.object({
  slug: z.string(),
  title: z.string(),
  jurisdiction_key: z.string(),
  district_key: z.string(),
  office_type_id: z.string(),
  seats: z.int().nullable(),
  placeholder: z.boolean(),
});
const ElectionFields = z.object({
  source_key: z.string(),
  office_key: z.string(),
  election_date: IsoDateSchema,
  kind: ElectionKindSchema,
  party: z.string().nullable(),
});
const TrackFields = z.object({
  election_key: z.string(),
  opens_on: IsoDateSchema.nullable(),
  closes_on: IsoDateSchema.nullable(),
});
// The form a stage 4 office takes in the precinct ramp (PIPE-bundle-writer step 4); absent on most.
const OfficeRefFields = z.object({
  slug: z.string(),
  ramp: z.enum(['precinct', 'county']).optional(),
});
const OfficeholderFields = z.object({
  source_key: z.string(),
  office_key: z.string(),
  person_key: z.string(),
  seat_label: z.string().nullable(),
  seat_up_next: z.boolean().nullable(),
  until: IsoDateSchema.nullable(),
});

/**
 * The rows of one stage file of the state, or none when the state has no `_meta.json`, the file
 * is not listed, or the file does not match its `_meta.json`: an incomplete output is not read.
 */
async function readRows<T>(
  ctx: RunContext,
  stage: StageId,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  let meta;
  try {
    meta = await readStageMeta(ctx.bucket, stage, state);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log.warn('filings.context_incomplete', { stage, state, file: '_meta' });
      return [];
    }
    throw error;
  }
  if (meta === null || !meta.files.some((file) => file.name === name)) {
    return [];
  }
  const rows: T[] = [];
  try {
    for await (const row of readStageRows(ctx.bucket, stage, state, name, schema)) {
      rows.push(row);
    }
  } catch (error) {
    if (
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError
    ) {
      ctx.log.warn('filings.context_incomplete', { stage, state, file: name });
      return [];
    }
    throw error;
  }
  return rows;
}

/** Rows of several outputs, the first row of each key kept, in the order read. */
function firstByKey<T>(lists: readonly (readonly T[])[], key: (row: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const list of lists) {
    for (const row of list) {
      const k = key(row);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(row);
      }
    }
  }
  return out;
}

const UNIT_STAGES: readonly StageId[] = ['s01-base', 's02-coops', 's04-expand'];

/** Per bucket, the states whose precinct seats the published full bundle carries (read once). */
const publishedPrecinctStates = new WeakMap<object, Promise<ReadonlySet<string>>>();

/**
 * The states the precinct ramp has admitted: those whose precinct offices the published full
 * bundle carries, which every later bundle keeps (PIPE-bundle-writer step 4). None when that bundle
 * cannot be read, so the county form, which a bundle carries until the ramp admits the state, is
 * the one placed against.
 */
function admittedPrecinctStates(ctx: RunContext): Promise<ReadonlySet<string>> {
  let found = publishedPrecinctStates.get(ctx.bucket);
  if (found === undefined) {
    found = previousPrecincts(ctx).then(
      (previous) => previous.states,
      (error: unknown) => {
        if (error instanceof PreviousBundleUnreadable) {
          ctx.log.warn('filings.precinct_ramp_unread', { reason: error.message });
          return new Set<string>();
        }
        throw error;
      },
    );
    publishedPrecinctStates.set(ctx.bucket, found);
  }
  return found;
}

/**
 * The slugs of the stage 4 offices of the state that no bundle carries now: the precinct form of
 * its precinct seats until the ramp admits the state, the county stand-ins after. Stage 4 writes
 * both (PIPE-precincts); a contest placed on the form the bundle leaves out would place nothing.
 */
async function rampHidden(ctx: RunContext, state: string): Promise<ReadonlySet<string>> {
  const refs = (await readRows(ctx, 's04-expand', state, 'office_refs', OfficeRefFields)).filter(
    (row) => row.ramp !== undefined,
  );
  if (refs.length === 0) {
    return new Set();
  }
  const hidden = (await admittedPrecinctStates(ctx)).has(state) ? 'county' : 'precinct';
  return new Set(refs.filter((row) => row.ramp === hidden).map((row) => row.slug));
}

function contestOffice(row: z.infer<typeof OfficeFields>): ContestOffice {
  return {
    slug: row.slug,
    title: row.title,
    jurisdictionKey: row.jurisdiction_key,
    districtKey: row.district_key,
    officeTypeId: row.office_type_id,
    seats: row.seats,
    placeholder: row.placeholder,
  };
}

function contestElection(row: z.infer<typeof ElectionFields>): ContestElection {
  return {
    key: row.source_key,
    officeSlug: row.office_key,
    date: row.election_date,
    kind: row.kind,
    party: row.party,
  };
}

/**
 * A state's offices and elections from stage 4's and stage 2's outputs (D-1048): stage 4's rows
 * first, then stage 2's known offices (the legislature's and Congress's seats) and their elections.
 * An office both list keeps stage 4's row; stage 2's elections of an office stage 4 dates are left
 * out (D-1044, `stateElections`), so no seat has the elections of both. The `hidden` offices (the
 * precinct ramp's form no bundle carries, `rampHidden`) and their elections are left out.
 */
async function stateOffices(
  ctx: RunContext,
  state: string,
  hidden: ReadonlySet<string> = new Set(),
): Promise<{ offices: ContestOffice[]; elections: ContestElection[] }> {
  const shown = <T>(rows: readonly T[], slug: (row: T) => string): T[] =>
    rows.filter((row) => !hidden.has(slug(row)));
  const expandOffices = shown(
    await readRows(ctx, 's04-expand', state, 'offices', OfficeFields),
    (row) => row.slug,
  );
  const knownOffices = shown(
    await readRows(ctx, 's02-known', state, 'offices', OfficeFields),
    (row) => row.slug,
  );
  const expandElections = shown(
    await readRows(ctx, 's04-expand', state, 'elections', ElectionFields),
    (row) => row.office_key,
  );
  const knownElections = shown(
    await readRows(ctx, 's02-known', state, 'elections', ElectionFields),
    (row) => row.office_key,
  );
  const { known } = stateElections(knownElections, expandElections);
  return {
    offices: firstByKey([expandOffices, knownOffices], (row) => row.slug).map(contestOffice),
    elections: firstByKey([expandElections, known], (row) => row.source_key).map(contestElection),
  };
}

/**
 * The ParseContext of one state from the newest complete stage outputs (PIPE-runner rule 1); empty
 * lists for a state with none. `checkedAt` is `ctx.now`. Offices and elections are stage 4's and
 * stage 2's (`stateOffices`), as every stage that places contests, candidacies or money on offices
 * reads them (D-1048).
 */
export async function loadParseContext(
  ctx: RunContext,
  state: string,
  today: string,
): Promise<ParseContext> {
  const jurisdictionLists: (readonly ContestJurisdiction[])[] = [];
  const districtLists: (readonly ContestDistrict[])[] = [];
  for (const stage of UNIT_STAGES) {
    const units = await readRows(ctx, stage, state, 'jurisdictions', JurisdictionFields);
    jurisdictionLists.push(
      units.map((row) => ({
        key: row.source_key,
        kind: row.kind,
        name: row.name,
        parentKey: row.parent_key,
      })),
    );
    const districts = await readRows(ctx, stage, state, 'districts', DistrictFields);
    districtLists.push(
      districts.map((row) => ({
        key: row.source_key,
        jurisdictionKey: row.jurisdiction_key,
        name: row.name,
      })),
    );
  }
  const { offices, elections } = await stateOffices(ctx, state, await rampHidden(ctx, state));
  const tracks: ContestTrack[] = (
    await readRows(ctx, 's05-deadlines', state, 'filing_tracks', TrackFields)
  ).map((row) => ({
    electionKey: row.election_key,
    opensOn: row.opens_on,
    closesOn: row.closes_on,
  }));
  const officeholders: ContestOfficeholder[] = (
    await readRows(ctx, 's09-people', state, 'officeholders', OfficeholderFields)
  ).map((row) => ({
    key: row.source_key,
    officeSlug: row.office_key,
    personKey: row.person_key,
    seatLabel: row.seat_label,
    seatUpNext: row.seat_up_next,
    until: row.until,
  }));
  return {
    state,
    today,
    checkedAt: ctx.now.toISOString(),
    jurisdictions: firstByKey(jurisdictionLists, (row) => row.key),
    districts: firstByKey(districtLists, (row) => row.key),
    offices,
    elections,
    tracks,
    officeholders,
  };
}

const STATE_META = /^([A-Z]{2})\/_meta\.json$/;

/** The states (never `US`) with a `_meta.json` of the stage, in byte order. */
async function statesWithOutput(ctx: RunContext, stage: StageId): Promise<string[]> {
  const sample = bucketKeys.stageMeta(stage, 'US');
  const prefix = sample.slice(0, sample.length - 'US/_meta.json'.length);
  const states: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const match = STATE_META.exec(info.key.slice(prefix.length));
    if (match?.[1] !== undefined && match[1] !== 'US') {
      states.push(match[1]);
    }
  }
  return states;
}

/**
 * The ParseContext of a national adapter (state `US`): the offices of every state with stage
 * output whose office type is listed, their elections and their tracks; no jurisdictions,
 * districts or officeholders. `checkedAt` is `ctx.now`.
 */
export async function loadNationalParseContext(
  ctx: RunContext,
  today: string,
  officeTypeIds: readonly string[],
): Promise<ParseContext> {
  const types = new Set(officeTypeIds);
  const states = new Set<string>();
  for (const stage of ['s04-expand', 's02-known'] as const) {
    for (const state of await statesWithOutput(ctx, stage)) {
      states.add(state);
    }
  }
  const officeLists: ContestOffice[][] = [];
  const electionLists: ContestElection[][] = [];
  const trackLists: ContestTrack[][] = [];
  for (const state of [...states].sort()) {
    const own = await stateOffices(ctx, state);
    officeLists.push(own.offices.filter((office) => types.has(office.officeTypeId)));
    electionLists.push(own.elections);
    trackLists.push(
      (await readRows(ctx, 's05-deadlines', state, 'filing_tracks', TrackFields)).map((row) => ({
        electionKey: row.election_key,
        opensOn: row.opens_on,
        closesOn: row.closes_on,
      })),
    );
  }
  const offices = firstByKey(officeLists, (row) => row.slug);
  const slugs = new Set(offices.map((office) => office.slug));
  const elections = firstByKey(electionLists, (row) => row.key).filter((election) =>
    slugs.has(election.officeSlug),
  );
  const keys = new Set(elections.map((election) => election.key));
  return {
    state: 'US',
    today,
    checkedAt: ctx.now.toISOString(),
    jurisdictions: [],
    districts: [],
    offices,
    elections,
    tracks: trackLists.flat().filter((track) => keys.has(track.electionKey)),
    officeholders: [],
  };
}

/** Days after a track closes during which its window still counts as open, for withdrawals (P8-47). */
export const WINDOW_GRACE_DAYS = 7;

/** PIPE-filings: any track of the state's elections with opens_on <= today <= closes_on + 7 days; a track with an unknown date never counts. */
export function hasOpenFilingWindow(parse: ParseContext, today: string): boolean {
  return parse.tracks.some(
    (track) =>
      track.opensOn !== null &&
      track.closesOn !== null &&
      track.opensOn <= today &&
      today <= addDays(track.closesOn, WINDOW_GRACE_DAYS),
  );
}
