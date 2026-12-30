import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { PersonRecordSchema, RecordVoteRowPageSchema, createI18n } from '@citizenrun/shared';
import type { PersonRecord, RecordVoteRow } from '@citizenrun/shared';
import { renderLine } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import type { APIRequestContext } from '@playwright/test';
import { z } from 'zod';

import { operationPath } from './api.ts';
import type { SeedUser } from './session.ts';

// The record journey's data (TEST-e2e-record): which of its parts the committed sample folders
// hold, the seed facts it reads, the people and rows it picks through the public API, the English
// its assertions compare, and the state script that stands in for the admin acts the public API
// does not serve (D-801).

export type RecordFacts = {
  recordDirected: { id: string; slug: string; scope: string; bodyKey: string } | null;
  recordListed: { id: string; slug: string } | null;
  recordPeople: ReadonlyArray<{ id: string; slug: string; bodyKey: string }>;
  recordRacePairs: ReadonlyArray<{
    memberId: string;
    memberSlug: string;
    candidateId: string;
    candidateSlug: string;
  }>;
  claimedPerson: string | null;
};

export type RecordJourneyParts = {
  journey: boolean;
  topicSteps: boolean;
  reasons: readonly ('no_records_sample' | 'no_topic_lists')[];
};

/** 240 logged-out record.read requests a minute per address (12c section 1.6). */
export const RECORD_REQUEST_SPACING_MS = 400;
/** The flag helper's 30-second cache (12c section 12.1), with margin. */
export const FLAG_CACHE_WAIT_MS = 45_000;
/** The owner of claimedPerson (seed step 080-candidates). */
export const OWNER_HANDLE = 'seed_user_09';

/** How often a stage is polled while a scope rule's change reaches the API. */
const STAGE_POLL_MS = 2_000;
/** People tried per row when looking for a second member who voted on the reported measure. */
const SECOND_MEMBER_TRIES = 20;
/** The rows of E-REC-02 a second member's votes are read from. */
const SECOND_MEMBER_PAGE = 50;
/** The rows the app's topic screen draws from its first page (RECORD_VOTES_PAGE_SIZE). */
const APP_VOTES_PAGE = 20;

const MOBILE_DIR = resolve(import.meta.dirname, '../../..');
const REPO_ROOT = resolve(MOBILE_DIR, '../..');
const SEED_FACTS_FILE = resolve(MOBILE_DIR, 'e2e/.stack/seed-facts.json');
const STATE_SCRIPT = 'scripts/e2e-record-state.ts';

/** The journey's user of each project, so no two projects share a session or a daily report limit. */
export const RECORD_USERS: Readonly<Record<string, SeedUser>> = {
  'phone-light': seedUser(36),
  'phone-dark': seedUser(37),
  'desktop-light': seedUser(38),
  'desktop-dark': seedUser(39),
};

/** The owner of the seed's claimed profile. */
export const OWNER_USER: SeedUser = seedUser(9);

/** A seed user by number, with the TEST-NET-2 address of that number (10 section 6.1 rule 3). */
function seedUser(n: number): SeedUser {
  const nn = String(n).padStart(2, '0');
  return {
    handle: `seed_user_${nn}`,
    email: `seed_user_${nn}@example.test`,
    address: `198.51.100.${String(n)}`,
  };
}

// ---------------------------------------------------------------------------------------------
// Registration, from committed files only (decided the same way in the listing process and the
// worker, with or without a running stack).

const KindManifestFilesSchema = z.object({
  files: z.array(z.object({ name: z.string(), path: z.string() }).loose()),
});
const MoneyScopeRowSchema = z.object({ scope: z.string(), topic_lines_live: z.boolean() }).loose();
const TopicLinkRowSchema = z.object({ entity_key: z.string(), status: z.string() }).loose();
const ReceiptRowSchema = z.object({ entity_key: z.string(), channel: z.string() }).loose();

/** The rows of one file of a kind folder, every part of it, each line parsed as JSON. */
function rowsOf<T>(
  folder: string,
  files: readonly { name: string; path: string }[],
  name: string,
  schema: z.ZodType<T>,
): T[] {
  return files
    .filter((file) => file.name === name)
    .flatMap((file) =>
      gunzipSync(readFileSync(join(folder, file.path)))
        .toString('utf8')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => schema.parse(JSON.parse(line))),
    );
}

/**
 * Whether the committed money folder lists a committee that gave to a kept person: a federal
 * money scope with topic lines live, and a listed topic link of a committee that is the giver of
 * a direct or earmarked receipt.
 */
function moneyHoldsTopicLists(moneyFolder: string): boolean {
  const manifest = join(moneyFolder, 'manifest.json');
  if (!existsSync(manifest)) {
    return false;
  }
  const { files } = KindManifestFilesSchema.parse(JSON.parse(readFileSync(manifest, 'utf8')));
  const live = rowsOf(moneyFolder, files, 'money_scopes', MoneyScopeRowSchema).some(
    (row) => row.scope === 'federal' && row.topic_lines_live,
  );
  if (!live) {
    return false;
  }
  const listed = new Set(
    rowsOf(moneyFolder, files, 'entity_topic_links', TopicLinkRowSchema)
      .filter((row) => row.status === 'listed')
      .map((row) => row.entity_key),
  );
  if (listed.size === 0) {
    return false;
  }
  return rowsOf(moneyFolder, files, 'money_receipts', ReceiptRowSchema).some(
    (row) =>
      (row.channel === 'direct' || row.channel === 'earmarked_through') &&
      listed.has(row.entity_key),
  );
}

/** Decided from committed files only; synchronous, so the listing process and the worker agree. */
export function recordJourneyParts(sampleRoot: string): RecordJourneyParts {
  if (!existsSync(join(sampleRoot, 'records', 'manifest.json'))) {
    return { journey: false, topicSteps: false, reasons: ['no_records_sample'] };
  }
  const topicSteps = moneyHoldsTopicLists(join(sampleRoot, 'money'));
  return { journey: true, topicSteps, reasons: topicSteps ? [] : ['no_topic_lists'] };
}

// ---------------------------------------------------------------------------------------------
// Seed facts.

const RecordFactsSchema = z.object({
  recordDirected: z
    .object({ id: z.uuid(), slug: z.string().min(1), scope: z.string(), bodyKey: z.string() })
    .nullable(),
  recordListed: z.object({ id: z.uuid(), slug: z.string().min(1) }).nullable(),
  recordPeople: z.array(z.object({ id: z.uuid(), slug: z.string().min(1), bodyKey: z.string() })),
  recordRacePairs: z.array(
    z.object({
      memberId: z.uuid(),
      memberSlug: z.string().min(1),
      candidateId: z.uuid(),
      candidateSlug: z.string().min(1),
    }),
  ),
  // Written by the seed step that claims a person; read as null while the seed has no such step.
  claimedPerson: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});

/** The record keys of the seeded stack's facts file; a missing record key fails the journey. */
export function readRecordFacts(): RecordFacts {
  return RecordFactsSchema.parse(JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8')));
}

// ---------------------------------------------------------------------------------------------
// English.

const i18n = createI18n();
const t = i18n.t.bind(i18n);
/** What a lookup returns for a key the catalogs do not hold; no catalog string equals it. */
const MISSING = '\u0000missing';

/** A key of the English catalogs with its values: every compared string comes from them. */
export function recordText(
  key: string,
  values?: Readonly<Record<string, string | number>>,
): string {
  const text: string = t(key, { ...values, defaultValue: MISSING });
  if (text === MISSING) {
    throw new Error(`the English catalogs have no key ${key}`);
  }
  return text;
}

/** A sent line as the app renders it in English (12d 1.3). */
export function lineText(line: RenderedLine): string {
  const text = renderLine(line, t);
  if (text === null) {
    throw new Error(`this build has no catalog key for the line ${line.template}`);
  }
  return text;
}

// ---------------------------------------------------------------------------------------------
// Reads through the public API.

/** An operation's path with its path parameters filled in, by name. */
export function apiPath(operationId: string, values: Readonly<Record<string, string>>): string {
  return operationPath(operationId).replace(/\{([^}]+)\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new Error(`no value for the path parameter ${name} of ${operationId}`);
    }
    return encodeURIComponent(value);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveWait) => {
    setTimeout(resolveWait, ms);
  });
}

/** A clock that keeps every request at least RECORD_REQUEST_SPACING_MS after the one before. */
function pacer(): () => Promise<void> {
  let last = Number.NEGATIVE_INFINITY;
  return async () => {
    const wait = last + RECORD_REQUEST_SPACING_MS - Date.now();
    if (wait > 0) {
      await sleep(wait);
    }
    last = Date.now();
  };
}

/** E-REC-01 for a person: the record, or null for any answer but 200. */
async function personRecord(anon: APIRequestContext, id: string): Promise<PersonRecord | null> {
  const response = await anon.get(apiPath('getPersonRecord', { id }));
  if (response.status() !== 200) {
    return null;
  }
  return PersonRecordSchema.parse(await response.json());
}

/**
 * Polls E-REC-01 every 2 seconds until the person's first body shows `stage`; fails after
 * FLAG_CACHE_WAIT_MS with the last answer in the message.
 */
export async function waitForStage(
  anon: APIRequestContext,
  personId: string,
  stage: 'listed' | 'directed',
): Promise<PersonRecord> {
  const deadline = Date.now() + FLAG_CACHE_WAIT_MS;
  let last = 'no answer';
  for (;;) {
    const response = await anon.get(apiPath('getPersonRecord', { id: personId }));
    if (response.status() === 200) {
      const record = PersonRecordSchema.parse(await response.json());
      const shown = record.bodies[0]?.stage ?? null;
      if (shown === stage) {
        return record;
      }
      last = `200 with the first body ${shown ?? 'absent'}`;
    } else {
      last = `${String(response.status())} ${(await response.text()).slice(0, 200)}`;
    }
    if (Date.now() + STAGE_POLL_MS > deadline) {
      throw new Error(
        `E-REC-01 did not show ${stage} for ${personId} within ${String(FLAG_CACHE_WAIT_MS)} ms; last answer: ${last}`,
      );
    }
    await sleep(STAGE_POLL_MS);
  }
}

// ---------------------------------------------------------------------------------------------
// The state script.

export type ScopeRuleRow = { scope: string; lists: 'on' | 'off'; directions: 'on' | 'off' };

const ScopeRuleRowSchema = z.object({
  scope: z.string(),
  lists: z.enum(['on', 'off']),
  directions: z.enum(['on', 'off']),
});

/** Runs the state script and parses the one JSON line it prints; throws with its standard error. */
function stateScript(args: readonly string[]): unknown {
  // The script writes the seeded stack's database; a DATABASE_URL of the calling shell would make
  // it refuse, so the child gets none.
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.DATABASE_URL;
  let stdout: string;
  try {
    stdout = execFileSync('pnpm', ['exec', 'tsx', STATE_SCRIPT, ...args], {
      cwd: REPO_ROOT,
      env,
      stdio: 'pipe',
      encoding: 'utf8',
    });
  } catch (error) {
    const stderr =
      typeof error === 'object' && error !== null && 'stderr' in error
        ? String(error.stderr).trim()
        : '';
    throw new Error(`the record state script failed (${args[0] ?? ''}): ${stderr}`);
  }
  const line = stdout.trim().split('\n').at(-1) ?? '';
  return JSON.parse(line);
}

/** The scope's rule as the database holds it. */
export function scopeRule(scope: string): ScopeRuleRow {
  return ScopeRuleRowSchema.parse(stateScript(['scope-rule', scope]));
}

/** Turns the scope's directions on or off; throws when no rule changed. */
export function setDirections(scope: string, value: 'on' | 'off'): ScopeRuleRow {
  return ScopeRuleRowSchema.parse(stateScript(['directions', scope, value]));
}

/** Upholds an open report with no correction and releases its hold. */
export function closeReport(reportId: string): { closed: boolean } {
  return z.object({ closed: z.boolean() }).parse(stateScript(['close-report', reportId]));
}

/** Made-up votes of one member, for a seed that holds no records; `off` closes the records again. */
export function setSampleVotes(value: 'on' | 'off'): { id: string; slug: string } {
  return z
    .object({ id: z.uuid(), slug: z.string().min(1) })
    .parse(stateScript(['sample-votes', value]));
}

/** Made-up money of a made-up person, for a seed that holds none; `off` closes the money again. */
export function setSampleMoney(value: 'on' | 'off'): { id: string; slug: string } {
  return z
    .object({ id: z.uuid(), slug: z.string().min(1) })
    .parse(stateScript(['sample-money', value]));
}

// ---------------------------------------------------------------------------------------------
// Picks.

/**
 * Steps 6 and 7's member and candidate: the first race pair, in order, whose member has a topic
 * with a `names` line naming at least one committee and whose candidate has a Record section.
 */
export async function pickTopicLinePair(
  anon: APIRequestContext,
  facts: RecordFacts,
): Promise<{
  memberId: string;
  memberSlug: string;
  candidateId: string;
  candidateSlug: string;
  issueId: string;
  topicIndex: number;
  member: PersonRecord;
  candidate: PersonRecord;
}> {
  const paced = pacer();
  for (const pair of facts.recordRacePairs) {
    await paced();
    const member = await personRecord(anon, pair.memberId);
    if (member === null) {
      continue;
    }
    const topicIndex = member.topics.findIndex(
      (topic) => topic.moneyLine.status === 'names' && topic.moneyLine.committees.length > 0,
    );
    const topic = member.topics[topicIndex];
    if (topic === undefined) {
      continue;
    }
    await paced();
    const candidate = await personRecord(anon, pair.candidateId);
    if (candidate === null) {
      continue;
    }
    return { ...pair, issueId: topic.issueId, topicIndex, member, candidate };
  }
  throw new Error(
    'no kept member in a race with a filed candidate has a names topic line, though the committed money folder lists committees',
  );
}

/**
 * Step 8's measure: the first row, in order, that can be reported as a measure label, is not
 * under review and carries the vote, for which another member of the same body has a row of the
 * same measure among the rows the app draws.
 */
export async function pickReportedMeasure(
  anon: APIRequestContext,
  facts: RecordFacts,
  issueId: string,
  rows: readonly RecordVoteRow[],
): Promise<{
  rowIndex: number;
  row: RecordVoteRow;
  second: { id: string; slug: string; rowIndex: number };
}> {
  const paced = pacer();
  const self = facts.recordDirected?.id ?? null;
  for (const [rowIndex, row] of rows.entries()) {
    const reportable = row.reportTargets.some((target) => target.targetType === 'measure_label');
    if (!reportable || row.underReview || row.option === null) {
      continue;
    }
    const others = facts.recordPeople
      .filter((person) => person.bodyKey === row.bodyKey && person.id !== self)
      .slice(0, SECOND_MEMBER_TRIES);
    for (const other of others) {
      await paced();
      const query = new URLSearchParams({ group: 'votes', limit: String(SECOND_MEMBER_PAGE) });
      const response = await anon.get(
        `${apiPath('listPersonRecordVotes', { id: other.id, issueId })}?${query.toString()}`,
      );
      if (response.status() !== 200) {
        continue;
      }
      const page = RecordVoteRowPageSchema.parse(await response.json());
      const index = page.items.findIndex((item) => item.measure.key === row.measure.key);
      if (index >= 0 && index < APP_VOTES_PAGE) {
        return { rowIndex, row, second: { id: other.id, slug: other.slug, rowIndex: index } };
      }
    }
  }
  throw new Error('no second member voted on a reportable measure of the chosen topic');
}
