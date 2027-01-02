// The fixture runner of a local client's action table (PIPE-motion-rules "each local client's
// action table"; DATA-records-motion-rules; D-584 item 8). A client's cases live under
// `data/records/motion-rules/__fixtures__/legistar_<client>/`, each the saved source records of one
// event item, stored unchanged with their sidecars and named by the roll-call key with `:` as `_`:
// Legistar `<name>.items.json`, `<name>.votes.json` and `<name>.event.json`, CivicClerk
// `<name>.meeting.json`, Socrata `<name>.rows.json`; `expected.yaml` lists one row per case.
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { SafeUrlSchema } from '@citizenrun/shared';
import {
  ROLL_CALL_KINDS,
  ROLL_CALL_NOT_COUNTED_REASONS,
  YES_RELATIONS,
} from '@citizenrun/shared/record';
import { z } from 'zod';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { parseChicagoElmsMatterDetail } from '../sources/chicago-elms.ts';
import { parseMontgomeryMdRows } from '../sources/montgomery-md-votes.ts';
import { CIVICCLERK_TENANTS, parseCivicclerkMeeting } from '../sources/civicclerk.ts';
import type { LocalItem, LocalSource, LocalVoteRow } from '../sources/legistar-model.ts';
import {
  parseLegistarEventItems,
  parseLegistarEvents,
  parseLegistarVotes,
} from '../sources/legistar.ts';
import { SOCRATA_SETS, groupSocrataRows } from '../sources/socrata-votes.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import type { LegistarClientEntry } from './local-client.ts';
import { normalInstant } from './local-client.ts';
import { classifyLocal, localRollCalls } from './local-rows.ts';
import { decideRollCalls } from './motion-rules.ts';
import type { FixtureOutcome, FixtureResult } from './motion-rules.fixtures.ts';
import { cleanText, cutChars } from './openstates-build.ts';
import {
  DigitsSchema,
  LocalSourceItemRowSchema,
  LocalSourceVoteRowSchema,
  RollCallKeySchema,
  localRollCallKey,
} from './rows.ts';
import type { LocalSourceItemRow, LocalSourceVoteRow } from './rows.ts';
import type { VersionMapRow } from './types.ts';

/** The one version every local case's roll call is tied to: a saved case has no text to tie. */
export const LOCAL_FIXTURE_VERSION = 'tfixture';

/** `expected.yaml` of a local client: one row per case, by roll-call key. */
export const LocalExpectedFileSchema = z
  .array(
    z.strictObject({
      roll_call: RollCallKeySchema,
      kind: z.enum(ROLL_CALL_KINDS),
      yes_relation: z.enum(YES_RELATIONS),
      not_counted_reason: z.enum(ROLL_CALL_NOT_COUNTED_REASONS).nullable(),
    }),
  )
  .max(1000);
export type LocalExpectedFile = z.infer<typeof LocalExpectedFileSchema>;

/** The saved files of a case, by the suffix that names their reply. */
const SUFFIXES = {
  items: '.items.json',
  votes: '.votes.json',
  event: '.event.json',
  meeting: '.meeting.json',
  rows: '.rows.json',
  matter: '.matter.json',
  bill: '.bill.json',
} as const;
type Suffix = keyof typeof SUFFIXES;

const META = '.meta.json';
const EXPECTED = 'expected.yaml';

/** `legistar_<client>`: the fixture folder of a local body (the body key with `:` as `_`). */
export function localFixturesFolder(client: string): string {
  return `legistar_${client}`;
}

function caseFolder(repoRoot: string, client: string): string {
  return join(
    repoRoot,
    'data',
    'records',
    'motion-rules',
    '__fixtures__',
    localFixturesFolder(client),
  );
}

type CaseFiles = { name: string; files: Partial<Record<Suffix, string>> };

/** The folder's cases by name; a file that is no case's, no sidecar and not `expected.yaml` is a problem. */
function groupCases(names: readonly string[]): { cases: CaseFiles[]; unknown: string[] } {
  const cases = new Map<string, CaseFiles>();
  const unknown: string[] = [];
  for (const name of [...names].sort()) {
    if (name === EXPECTED || name.endsWith(META)) continue;
    const suffix = (Object.keys(SUFFIXES) as Suffix[]).find((key) => name.endsWith(SUFFIXES[key]));
    if (suffix === undefined) {
      unknown.push(name);
      continue;
    }
    const stem = name.slice(0, -SUFFIXES[suffix].length);
    const entry = cases.get(stem) ?? { name: stem, files: {} };
    entry.files[suffix] = name;
    cases.set(stem, entry);
  }
  return { cases: [...cases.values()], unknown };
}

/** The roll-call key a case name stands for (`legistar_<client>_<item id>`); null when it is not one. */
function rollCallOfCase(name: string, client: string): string | null {
  const prefix = `${localFixturesFolder(client)}_`;
  if (!name.startsWith(prefix)) return null;
  const id = name.slice(prefix.length);
  return DigitsSchema.safeParse(id).success ? localRollCallKey(client, id) : null;
}

/** Control characters to spaces, trimmed, cut to `max` code points; null when blank. */
function field(value: string | null, max: number): string | null {
  if (value === null) return null;
  const clean = cutChars(cleanText(value), max).trim();
  return clean === '' ? null : clean;
}

function itemRow(
  client: string,
  source: LocalSource,
  item: LocalItem,
  fetchedAt: string,
): LocalSourceItemRow {
  return LocalSourceItemRowSchema.parse({
    client,
    source,
    item_id: item.itemId,
    event_id: item.eventId,
    event_date: item.eventDate,
    body_id: field(item.bodyId, 40),
    action_name: field(item.actionName, 500),
    passed: item.passed,
    result_text: field(item.resultText, 200),
    matter_id:
      item.matterId !== null && DigitsSchema.safeParse(item.matterId).success
        ? item.matterId
        : null,
    matter_file: field(item.matterFile, 200),
    matter_title: field(item.matterTitle, 10_000),
    matter_version: field(item.matterVersion, 40),
    agenda_number: field(item.agendaNumber, 80),
    event_url:
      item.eventUrl !== null && SafeUrlSchema.safeParse(item.eventUrl).success
        ? item.eventUrl
        : null,
    last_modified: normalInstant(item.lastModified),
    fetched_at: fetchedAt,
  });
}

function voteRows(client: string, votes: readonly LocalVoteRow[]): LocalSourceVoteRow[] {
  return votes.flatMap((vote) => {
    const personName = field(vote.personName, 200);
    return personName === null
      ? []
      : [
          LocalSourceVoteRowSchema.parse({
            client,
            item_id: vote.itemId,
            person_id: field(vote.personId, 40),
            person_name: personName,
            value: field(vote.value, 80) ?? '',
          }),
        ];
  });
}

async function savedJson(path: string): Promise<{ json: unknown; fetchedAt: string }> {
  const { bytes, meta } = await readSavedSample(path);
  return {
    json: JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown,
    fetchedAt: meta.fetchedAt,
  };
}

const DATE_KEYS = ['meetingDate', 'startDateTime', 'eventDate', 'meetingStartDate'] as const;

/** A CivicClerk meeting's date as its reply writes it; else the date it was saved on. */
function meetingDate(json: unknown, fetchedAt: string): string {
  if (typeof json === 'object' && json !== null && !Array.isArray(json)) {
    const record = json as Record<string, unknown>; // a JSON object read by key
    for (const key of DATE_KEYS) {
      const value = record[key];
      if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
    }
  }
  return fetchedAt.slice(0, 10);
}

type ParsedCase = {
  readonly item: LocalSourceItemRow;
  readonly votes: readonly LocalSourceVoteRow[];
  readonly checkedAt: string;
};

/** One case's item and its votes, read with its source's parser; a string names why it cannot be. */
async function parseCase(
  dir: string,
  client: string,
  entry: CaseFiles,
  itemId: string,
): Promise<ParsedCase | string> {
  const { files } = entry;
  const one = (
    items: readonly LocalItem[],
    votes: readonly LocalVoteRow[],
    source: LocalSource,
    fetchedAt: string,
  ) => {
    const item = items.find((candidate) => candidate.itemId === itemId);
    if (item === undefined) return 'the case item is not in its saved reply';
    return {
      item: itemRow(client, source, item, fetchedAt),
      votes: voteRows(
        client,
        votes.filter((vote) => vote.itemId === itemId),
      ),
      checkedAt: fetchedAt,
    };
  };
  if (files.items !== undefined || files.votes !== undefined || files.event !== undefined) {
    if (files.items === undefined || files.votes === undefined || files.event === undefined) {
      return 'a Legistar case has its items, votes and event files';
    }
    const event = await savedJson(join(dir, files.event));
    const events = parseLegistarEvents(event.json);
    const [only] = events;
    if (events.length !== 1 || only === undefined) {
      return 'a Legistar case event file holds exactly one event';
    }
    const items = await savedJson(join(dir, files.items));
    const votes = await savedJson(join(dir, files.votes));
    return one(
      parseLegistarEventItems(items.json, only),
      parseLegistarVotes(votes.json, itemId),
      'legistar',
      items.fetchedAt,
    );
  }
  if (files.meeting !== undefined) {
    const tenant = Object.hasOwn(CIVICCLERK_TENANTS, client)
      ? CIVICCLERK_TENANTS[client]
      : undefined;
    if (tenant === undefined) return 'the client has no CivicClerk tenant';
    const meeting = await savedJson(join(dir, files.meeting));
    const parsed = parseCivicclerkMeeting(
      meeting.json,
      tenant,
      meetingDate(meeting.json, meeting.fetchedAt),
    );
    return one(parsed.items, parsed.votes, 'civicclerk', meeting.fetchedAt);
  }
  if (files.rows !== undefined) {
    const set = Object.hasOwn(SOCRATA_SETS, client) ? SOCRATA_SETS[client] : undefined;
    if (set === undefined) return 'the client has no Socrata vote set';
    const rows = await savedJson(join(dir, files.rows));
    if (!Array.isArray(rows.json)) return 'a Socrata case holds a list of rows';
    const objects = rows.json.filter(
      (row): row is Readonly<Record<string, unknown>> =>
        typeof row === 'object' && row !== null && !Array.isArray(row),
    );
    const grouped = groupSocrataRows(set, objects);
    return one(grouped.items, grouped.votes, 'socrata', rows.fetchedAt);
  }
  if (files.matter !== undefined) {
    const matter = await savedJson(join(dir, files.matter));
    const parsed = parseChicagoElmsMatterDetail(matter.json);
    return one(parsed.items, parsed.votes, 'chicago-elms', matter.fetchedAt);
  }
  if (files.bill !== undefined) {
    const bill = await savedJson(join(dir, files.bill));
    const parsed = parseMontgomeryMdRows(bill.json);
    return one(parsed.items, parsed.votes, 'montgomery-md-votes', bill.fetchedAt);
  }
  return 'the case has no saved reply';
}

function outcome(row: FixtureOutcome): FixtureOutcome {
  return {
    kind: row.kind,
    yes_relation: row.yes_relation,
    not_counted_reason: row.not_counted_reason,
  };
}

function sameOutcome(a: FixtureOutcome, b: FixtureOutcome): boolean {
  return (
    a.kind === b.kind &&
    a.yes_relation === b.yes_relation &&
    a.not_counted_reason === b.not_counted_reason
  );
}

function failure(
  body: string,
  file: string,
  rollCall: string | null,
  problem: string,
): FixtureResult {
  return { body, file, rollCall, expected: null, got: null, pass: false, decided: null, problem };
}

/**
 * Runs a local client's cases: each parsed with its source's parser (a Legistar case's one event
 * from its `event.json`, passed to the items parser), its roll call built with `localRollCalls`,
 * classified by the client's `action_rules` with `classifyLocal`, every case tied to the version
 * `tfixture`, decided together with `decideRollCalls`, and compared with its `expected.yaml` row
 * (`kind`, `yes_relation`, `not_counted_reason`). No `expected.yaml` gives no result.
 */
export async function runLocalActionFixtures(
  repoRoot: string,
  client: string,
): Promise<FixtureResult[]> {
  const bodyKey = `legistar:${client}`;
  const dir = caseFolder(repoRoot, client);
  if (!existsSync(join(dir, EXPECTED))) return [];
  const files = loadRecordsFiles(repoRoot);
  const entry: LegistarClientEntry | undefined = (files.legistarClients ?? []).find(
    (candidate) => candidate.client === client,
  );
  const body: RecordsBodyEntry | undefined = (files.bodies ?? []).find(
    (candidate) => candidate.key === bodyKey,
  );
  if (entry === undefined || body === undefined) {
    return [
      failure(
        bodyKey,
        EXPECTED,
        null,
        'the client has no legistar-clients.yaml or bodies.yaml entry',
      ),
    ];
  }
  const expected = parseYamlWith(
    await readFile(join(dir, EXPECTED), 'utf8'),
    `${localFixturesFolder(client)}/${EXPECTED}`,
    LocalExpectedFileSchema,
  );
  const { cases, unknown } = groupCases(await readdir(dir));
  const results: FixtureResult[] = unknown.map((name) =>
    failure(bodyKey, name, null, 'a fixture folder holds an unknown file'),
  );
  const parsed = new Map<string, { file: string; parsed: ParsedCase }>();
  for (const entryCase of cases) {
    const rollCall = rollCallOfCase(entryCase.name, client);
    const itemId = rollCall === null ? null : rollCall.split(':')[2];
    if (rollCall === null || itemId === undefined || itemId === null) {
      results.push(
        failure(
          bodyKey,
          entryCase.name,
          null,
          'the case is not named by a roll-call key of the client',
        ),
      );
      continue;
    }
    let read: ParsedCase | string;
    try {
      read = await parseCase(dir, client, entryCase, itemId);
    } catch (error) {
      // A saved file that differs from its sidecar, or a reply its parser refuses.
      read = `the case does not read: ${error instanceof Error ? error.name : 'error'}`;
    }
    if (typeof read === 'string') {
      results.push(failure(bodyKey, entryCase.name, rollCall, read));
      continue;
    }
    parsed.set(rollCall, { file: entryCase.name, parsed: read });
  }
  const checkedAt =
    [...parsed.values()]
      .map((entryCase) => entryCase.parsed.checkedAt)
      .sort()
      .at(-1) ?? '1970-01-01T00:00:00.000Z';
  const built = localRollCalls({
    body,
    client: entry,
    snapshot: {
      items: [...parsed.values()].map((entryCase) => entryCase.parsed.item),
      votes: [...parsed.values()].flatMap((entryCase) => [...entryCase.parsed.votes]),
      matters: [],
    },
    checkedAt,
  });
  const classified = classifyLocal(entry, built.rollCalls);
  const versionMap: VersionMapRow[] = classified.flatMap((row) =>
    row.measure_key === null
      ? []
      : [
          {
            roll_call_key: row.source_key,
            measure_key: row.measure_key,
            version_key: `${row.measure_key}@${LOCAL_FIXTURE_VERSION}`,
            text_basis: null,
            text_sha256: null,
            division_text_sha256: [],
            full_text_sha256: null,
            raw_sha256: null,
            reason: null,
          },
        ],
  );
  const decided = new Map(
    decideRollCalls(classified, versionMap).map((row) => [row.source_key, row]),
  );
  const wanted = new Map(expected.map((row) => [row.roll_call, row]));
  for (const [rollCall, { file }] of parsed) {
    const want = wanted.get(rollCall);
    const got = decided.get(rollCall);
    const gotOutcome = got === undefined ? null : outcome(got);
    results.push({
      body: bodyKey,
      file,
      rollCall,
      expected: want === undefined ? null : outcome(want),
      got: gotOutcome,
      pass: want !== undefined && gotOutcome !== null && sameOutcome(outcome(want), gotOutcome),
      decided: got ?? null,
      problem:
        want === undefined
          ? 'the case has no row in expected.yaml'
          : got === undefined
            ? 'the case item is not a roll call'
            : null,
    });
  }
  for (const want of expected) {
    if (parsed.has(want.roll_call) || results.some((result) => result.rollCall === want.roll_call))
      continue;
    results.push({
      body: bodyKey,
      file: EXPECTED,
      rollCall: want.roll_call,
      expected: outcome(want),
      got: null,
      pass: false,
      decided: null,
      problem: 'the row has no case',
    });
  }
  return results;
}
