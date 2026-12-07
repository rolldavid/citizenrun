// Helpers for the local bodies stage tests: a ZZ-style city in WA whose Census unit carries the
// Seattle place code (so the saved Wikidata answer of WA places its mayor), the stage 4 inputs,
// the client list, and scripted answers from the Legistar made-up replies and saved samples.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { LegistarDiscovery, LegistarDiscoveryClient } from '../../lib/data-files-local.ts';
import type { FetchRequest } from '../../lib/fetch/types.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { runStage } from '../../lib/runner.ts';
import type { RunContext, StageModule } from '../../lib/runner.ts';
import {
  LISTING_DATASET,
  PARSED_LISTING_FILE,
  ParsedListingRowSchema,
} from '../../sources/census-gus.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { Answer } from '../../__fixtures__/s09/zz-s09.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';

export const STATE = 'WA';
export const PID6 = '990001';
export const JURISDICTION = `census:${PID6}`;
export const COUNCIL = 'wa-fixture-city-council';
export const MAYOR = 'wa-fixture-city-mayor';
export const EDITION = '2024';
export const MAIN_BODY = '138';

const LEGISTAR_FIXTURES = join(import.meta.dirname, '../../sources/__fixtures__/legistar');
const WIKIDATA_FIXTURES = join(import.meta.dirname, '../../sources/__fixtures__/wikidata-local');

/** A stage 4 office ref of the fixture city. */
export function cityRef(slug: string, officeType: string, seats = 1): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug,
    identity: `${JURISDICTION}|${officeType}|tiger:place:5363000`,
    origin: 's04-expand',
    template_key: officeType,
    office_type_id: officeType,
    jurisdiction_key: JURISDICTION,
    jurisdiction_kind: 'city',
    district_key: 'tiger:place:5363000',
    county_geoid: '53033',
    party: null,
    party_selection: null,
    partisan: false,
    schedule: null,
    track_set: null,
    stagger: [],
    stagger_group: null,
    seats,
    body_size: null,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
  });
}

/**
 * Stage 1's meta for WA (the listing edition, as stage 1 records it), stage 4's output (two
 * offices) and the parsed listing row of the unit.
 */
export async function seedLocalInputs(ctx: RunContext): Promise<void> {
  const base: StageModule = {
    id: 's01-base',
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve([STATE]),
    run() {
      return Promise.resolve({
        files: [],
        checks: [],
        datasets: {
          [LISTING_DATASET]: {
            edition: EDITION,
            downloaded_on: '2026-11-01',
            source_url: 'https://www.census.gov/',
          },
        },
      });
    },
  };
  if ((await runStage(base, ctx, [STATE], { dryRun: false })).exitCode !== 0) {
    throw new Error('the stage 1 fixture did not write');
  }
  const writer: StageModule = {
    id: 's04-expand',
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve([STATE]),
    async run(_ctx, _state, opts) {
      const file = await opts.out.writeRows(OFFICE_REFS_FILE, [
        cityRef(COUNCIL, 'city-council', 9),
        cityRef(MAYOR, 'mayor'),
      ]);
      // Stage 4 records no listing edition of its own.
      return { files: [file], checks: [], datasets: {} };
    },
  };
  const result = await runStage(writer, ctx, [STATE], { dryRun: false });
  if (result.exitCode !== 0) {
    throw new Error('the stage 4 fixture did not write');
  }
  const row = ParsedListingRowSchema.parse({
    tab: 'General Purpose',
    pid6: PID6,
    unit_name: 'FIXTURE CITY',
    unit_type: '2 - MUNICIPAL',
    title: null,
    city: null,
    state: STATE,
    zip: null,
    web_address: null,
    political_code_description: null,
    population: 750_000,
    population_source_year: 2020,
    fips_state: '53',
    fips_county: '033',
    fips_place: '63000',
    county_area_name: null,
    active: true,
    function_name: null,
    school_enrollment: null,
    enrollment_year: null,
    school_level_description: null,
    parent_pid6: null,
    parent_unit_name: null,
  });
  await ctx.bucket.putBytes(
    bucketKeys.dataset(LISTING_DATASET, EDITION, PARSED_LISTING_FILE),
    encodeNdjsonGz([row]),
    'application/gzip',
  );
}

/** A discovered client of WA with answer `ok`. */
export function client(name: string, jurisdiction = JURISDICTION): LegistarDiscoveryClient {
  return {
    client: name,
    pid6: jurisdiction.slice('census:'.length),
    jurisdiction,
    state: STATE,
    answer: 'ok',
    events_365: 9,
    last_event_on: '2026-11-24',
    checked_on: '2026-11-20',
  };
}

export function discovery(clients: readonly LegistarDiscoveryClient[]): LegistarDiscovery {
  return {
    progress: { pass: 'A', done: false, checked_through: '2026-11-20' },
    clients: [...clients],
  };
}

/** Tuesdays at 6 PM before 2026-11-26, and one special morning meeting (made up). */
export const FIXTURE_EVENT_DATES = [
  '2026-09-29',
  '2026-10-06',
  '2026-10-13',
  '2026-10-20',
  '2026-10-27',
  '2026-11-03',
  '2026-11-10',
  '2026-11-17',
];

function zzEvents(): string {
  const regular = FIXTURE_EVENT_DATES.map((date, i) => ({
    EventId: 5001 + i,
    EventBodyId: Number(MAIN_BODY),
    EventBodyName: 'City Council',
    EventDate: `${date}T00:00:00`,
    EventTime: '6:00 PM',
    EventComment: null,
    EventLastModifiedUtc: '2026-11-18T00:00:00',
    EventInSiteURL: null,
  }));
  const special = {
    EventId: 5100,
    EventBodyId: Number(MAIN_BODY),
    EventBodyName: 'City Council',
    EventDate: '2026-11-12T00:00:00',
    EventTime: '9:30 AM',
    EventComment: 'Special Meeting',
    EventLastModifiedUtc: '2026-11-18T00:00:00',
    EventInSiteURL: null,
  };
  return JSON.stringify([...regular, special]);
}

export type LocalReplies = {
  /** The office records reply, as JSON text; the made-up Seattle reply unless replaced. */
  officeRecords?: string;
};

/**
 * Answers for Legistar (the made-up `zz-seattle-*` replies, for any client name), the saved WA
 * Wikidata answer and nothing else (an unscripted request is a 404).
 */
export async function localAnswers(
  replies: LocalReplies = {},
): Promise<(req: FetchRequest) => Answer | undefined> {
  const text = (name: string) => readFile(join(LEGISTAR_FIXTURES, name), 'utf8');
  const bodies = await text('zz-seattle-bodies.json');
  const records = replies.officeRecords ?? (await text('zz-seattle-officerecords.json'));
  const persons = JSON.parse(await text('zz-seattle-persons.json')) as { PersonId: number }[];
  const wikidata = await readSavedSample(join(WIKIDATA_FIXTURES, 'wa.json'));
  const events = zzEvents();
  const json = (body: string): Answer => ({ body, contentType: 'application/json; charset=utf-8' });
  return (req) => {
    const url = new URL(req.url);
    if (url.hostname === 'query.wikidata.org') {
      return { body: wikidata.bytes, contentType: wikidata.meta.contentType };
    }
    if (url.hostname !== 'webapi.legistar.com') {
      return undefined;
    }
    const path = url.pathname.split('/').slice(3).join('/');
    if (path === 'Bodies') return json(bodies);
    if (path === `Bodies/${MAIN_BODY}/OfficeRecords`) return json(records);
    if (path === 'Events') return json(events);
    const person = /^Persons\/(\d+)$/.exec(path)?.[1];
    if (person !== undefined) {
      const found = persons.find((row) => String(row.PersonId) === person);
      return found === undefined ? undefined : json(JSON.stringify(found));
    }
    return undefined;
  };
}

/** The office records request paths a fetcher's log holds, in order. */
export function legistarPaths(requests: readonly { req: FetchRequest }[]): string[] {
  return requests
    .map((request) => new URL(request.req.url))
    .filter((url) => url.hostname === 'webapi.legistar.com')
    .map((url) => url.pathname.split('/').slice(2).join('/'));
}

/** Whether the bucket holds the object. */
export async function has(bucket: DataBucket, key: string): Promise<boolean> {
  return (await bucket.head(key)) !== null;
}
