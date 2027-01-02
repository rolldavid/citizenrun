// Intake of one local client (PIPE-records-legistar step 1): over the last 365 days, its bodies and
// main body, its distinct action names with their pass flags, the vote values its votes use with
// the option each maps to, sample items and the hosts its links use, written to `<out>/intake.json`
// for whoever writes the client's action table. With `--save-fixtures` it also saves,
// for each distinct action name, the newest item whose votes were read, as a case of the client's
// action table. It writes nothing to the bucket, and no member's name reaches the report.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { appendAll } from '../lib/arrays.ts';
import type { FetchRequest, Fetcher } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  CHICAGO_ELMS_CLIENT_SLUG,
  CHICAGO_ELMS_HOST,
  ChicagoElmsRequestError,
  chicagoElmsVoteRows,
} from '../sources/chicago-elms.ts';
import {
  MONTGOMERY_MD_CLIENT_SLUG,
  MONTGOMERY_MD_HOST,
  MONTGOMERY_MD_RESOURCE_URL,
  MontgomeryMdRequestError,
  montgomeryMdVoteRows,
} from '../sources/montgomery-md-votes.ts';
import {
  CIVICCLERK_TENANTS,
  CivicclerkRequestError,
  civicclerkEvents,
  civicclerkHost,
  civicclerkMeeting,
  civicclerkUrl,
} from '../sources/civicclerk.ts';
import { digitsId, localOption } from '../sources/legistar-model.ts';
import type {
  LegistarEvent,
  LocalItem,
  LocalSource,
  LocalVoteRow,
} from '../sources/legistar-model.ts';
import {
  LEGISTAR_HOST,
  LEGISTAR_PAGE,
  LegistarError,
  LegistarRequestError,
  LocalSourceError,
  apiUrl,
  legistarBodies,
  legistarEventItems,
  legistarEvents,
  legistarItemVotes,
  legistarOfficeRecords,
  legistarUrl,
} from '../sources/legistar.ts';
import { SOCRATA_SETS, SocrataRequestError, socrataVoteRows } from '../sources/socrata-votes.ts';
import type { SocrataVoteSet } from '../sources/socrata-votes.ts';
import { RecordCaptureError } from '../testing/records-capture.ts';
import { saveLocalCase } from './local-capture.ts';
import type { CaseSuffix } from './local-capture.ts';
import { BudgetExhausted, chooseMainBody, withRequestBudget } from './local-client.ts';
import { LOCAL_RUN_REQUEST_BUDGET, MAIN_BODY_PATTERN } from './local-constants.ts';
import { ClientSlugSchema, localRollCallKey } from './rows.ts';

export const IntakeReportSchema = z.strictObject({
  client: ClientSlugSchema,
  source: z.enum(['legistar', 'civicclerk', 'socrata', 'chicago-elms', 'montgomery-md-votes']),
  main_body: z
    .strictObject({ id: z.string(), name: z.string(), events_365: z.int().min(0) })
    .nullable(),
  bodies: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      events_365: z.int().min(0),
      matches_pattern: z.boolean(),
    }),
  ),
  action_names: z.array(
    z.strictObject({
      action_name: z.string(),
      passed_true: z.int().min(0),
      passed_false: z.int().min(0),
      passed_null: z.int().min(0),
      items: z.int().min(0),
      with_votes: z.int().min(0),
    }),
  ),
  vote_values: z.array(
    z.strictObject({ value: z.string(), option: z.string().nullable(), count: z.int().min(0) }),
  ),
  sample_items: z
    .array(
      z.strictObject({
        item_id: z.string(),
        event_date: z.string(),
        action_name: z.string().nullable(),
        passed: z.boolean().nullable(),
        matter_file: z.string().nullable(),
        matter_title: z.string().nullable(),
      }),
    )
    .max(20),
  hosts: z.array(z.string()),
  window: z.strictObject({
    first_event_on: z.string().nullable(),
    last_event_on: z.string().nullable(),
  }),
  requests: z.int().min(0),
  saved_fixtures: z.array(
    z.strictObject({
      roll_call: z.string(),
      action_name: z.string(),
      files: z.array(z.string()).min(2),
    }),
  ), // files: the case's saved files and sidecars, repository-relative, as saveLocalCase returned them
});
export type IntakeReport = z.infer<typeof IntakeReportSchema>;

export const INTAKE_FILE = 'intake.json';

/** The days back intake reads. */
const INTAKE_DAYS = 365;
/** Acted items whose votes a Legistar intake reads, newest first. */
const INTAKE_VOTE_ITEMS = 60;
const SAMPLE_ITEMS = 20;

export type LocalIntakeOptions = {
  readonly client: string;
  readonly out: string;
  readonly saveFixtures: boolean;
  readonly repoRoot: string;
  /** Requests per host in this run; `LOCAL_RUN_REQUEST_BUDGET` by default. */
  readonly requestBudget?: number;
};

export type LocalIntakeResult = {
  readonly exitCode: number;
  /** Why no report was written, or why the fixtures stopped early; null when all went through. */
  readonly reason: string | null;
  readonly report: IntakeReport | null;
  /** The main body's office records, counted and never listed; null for a source with none. */
  readonly officeRecords: number | null;
};

// --- what a source's reader gives ---

type BodyCount = IntakeReport['bodies'][number];

type Gathered = {
  readonly source: LocalSource;
  readonly mainBody: IntakeReport['main_body'];
  readonly bodies: readonly BodyCount[];
  readonly items: readonly LocalItem[];
  /** The vote rows read, by item; an item absent here had no votes read. */
  readonly votesRead: ReadonlyMap<string, readonly LocalVoteRow[]>;
  readonly hosts: ReadonlySet<string>;
  readonly window: IntakeReport['window'];
  readonly officeRecords: number | null;
  /** The requests that save an item's case; empty when the item cannot be saved. */
  readonly caseRequests: (item: LocalItem) => { url: string; suffix: CaseSuffix }[];
};

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function idOrder(a: string, b: string): number {
  const digits = /^\d+$/;
  return digits.test(a) && digits.test(b) ? Number(a) - Number(b) : byteOrder(a, b);
}

/** Items newest first: by meeting date, then by item id. */
function newestItems(a: LocalItem, b: LocalItem): number {
  return byteOrder(b.eventDate, a.eventDate) || idOrder(b.itemId, a.itemId);
}

function hostOf(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

function windowOf(dates: readonly string[]): IntakeReport['window'] {
  const sorted = [...dates].sort(byteOrder);
  return { first_event_on: sorted[0] ?? null, last_event_on: sorted.at(-1) ?? null };
}

function sortBodies(bodies: BodyCount[]): BodyCount[] {
  return bodies.sort((a, b) => b.events_365 - a.events_365 || idOrder(a.id, b.id));
}

async function gatherLegistar(ctx: RunContext, client: string): Promise<Gathered> {
  const from = addDays(ctx.today, -INTAKE_DAYS);
  const bodies = await legistarBodies(ctx, client);
  const events = await legistarEvents(ctx, client, { bodyId: null, from, before: null });
  const counts = new Map<string, number>();
  for (const event of events) counts.set(event.bodyId, (counts.get(event.bodyId) ?? 0) + 1);
  const mainId = chooseMainBody(bodies, events);
  const main = bodies.find((body) => body.id === mainId) ?? null;
  const mainEvents = events
    .filter((event) => event.bodyId === mainId)
    .sort((a, b) => byteOrder(a.date, b.date) || idOrder(a.id, b.id));
  const items: LocalItem[] = [];
  for (const event of mainEvents) appendAll(items, await legistarEventItems(ctx, client, event));
  const votesRead = new Map<string, readonly LocalVoteRow[]>();
  const acted = items.filter((item) => item.actionName !== null).sort(newestItems);
  for (const item of acted.slice(0, INTAKE_VOTE_ITEMS)) {
    votesRead.set(item.itemId, await legistarItemVotes(ctx, client, item.itemId));
  }
  const officeRecords =
    mainId === null ? null : (await legistarOfficeRecords(ctx, client, mainId)).length;
  const hosts = new Set<string>([LEGISTAR_HOST]);
  for (const event of mainEvents) {
    const host = hostOf(event.url);
    if (host !== null) hosts.add(host);
  }
  const page = { $top: String(LEGISTAR_PAGE), $skip: '0' };
  return {
    source: 'legistar',
    mainBody:
      main === null ? null : { id: main.id, name: main.name, events_365: counts.get(main.id) ?? 0 },
    bodies: sortBodies(
      bodies.map((body) => ({
        id: body.id,
        name: body.name,
        events_365: counts.get(body.id) ?? 0,
        matches_pattern: MAIN_BODY_PATTERN.test(body.name),
      })),
    ),
    items,
    votesRead,
    hosts,
    window: windowOf(mainEvents.map((event: LegistarEvent) => event.date)),
    officeRecords,
    // The stage's own requests: the items without notes or attachments, the item's votes, and
    // the item's one meeting, which gives the date and the meeting page.
    caseRequests: (item) => [
      {
        url: legistarUrl(client, `Events/${item.eventId}/EventItems`, {
          AgendaNote: '0',
          MinutesNote: '0',
          Attachments: '0',
          $orderby: 'EventItemId',
          ...page,
        }),
        suffix: 'items',
      },
      {
        url: legistarUrl(client, `EventItems/${item.itemId}/Votes`, {
          $orderby: 'VoteId',
          ...page,
        }),
        suffix: 'votes',
      },
      {
        url: legistarUrl(client, 'Events', { $filter: `EventId eq ${item.eventId}` }),
        suffix: 'event',
      },
    ],
  };
}

async function gatherCivicclerk(ctx: RunContext, tenant: string): Promise<Gathered> {
  const events = await civicclerkEvents(ctx, tenant, {
    from: addDays(ctx.today, -INTAKE_DAYS),
    before: null,
  });
  const counts = new Map<string, number>();
  for (const event of events) {
    if (event.bodyName !== null) counts.set(event.bodyName, (counts.get(event.bodyName) ?? 0) + 1);
  }
  // The body named like a council with the most meetings, ties to the first by name (as the stage).
  const mainName =
    [...counts.entries()]
      .filter(([name]) => MAIN_BODY_PATTERN.test(name))
      .sort((a, b) => b[1] - a[1] || byteOrder(a[0], b[0]))[0]?.[0] ?? null;
  const mainEvents = events
    .filter((event) => mainName !== null && event.bodyName === mainName)
    .sort((a, b) => byteOrder(a.date, b.date) || idOrder(a.id, b.id));
  const items: LocalItem[] = [];
  const votesRead = new Map<string, readonly LocalVoteRow[]>();
  const meetingOf = new Map<string, string>();
  const hosts = new Set<string>([civicclerkHost(tenant)]);
  for (const event of mainEvents) {
    const host = hostOf(event.url);
    if (host !== null) hosts.add(host);
    if (event.agendaId === null) continue;
    const meeting = await civicclerkMeeting(ctx, tenant, event.agendaId, event.date);
    for (const item of meeting.items) {
      items.push(item);
      meetingOf.set(item.itemId, event.agendaId);
      votesRead.set(
        item.itemId,
        meeting.votes.filter((vote) => vote.itemId === item.itemId),
      );
    }
  }
  return {
    source: 'civicclerk',
    mainBody:
      mainName === null
        ? null
        : {
            id: digitsId('civicclerk', mainName),
            name: mainName,
            events_365: counts.get(mainName) ?? 0,
          },
    bodies: sortBodies(
      [...counts.entries()].map(([name, count]) => ({
        id: digitsId('civicclerk', name),
        name,
        events_365: count,
        matches_pattern: MAIN_BODY_PATTERN.test(name),
      })),
    ),
    items,
    votesRead,
    hosts,
    window: windowOf(mainEvents.map((event) => event.date)),
    officeRecords: null,
    caseRequests: (item) => {
      const agendaId = meetingOf.get(item.itemId);
      return agendaId === undefined
        ? []
        : [{ url: civicclerkUrl(tenant, `Meetings/${agendaId}`), suffix: 'meeting' }];
    },
  };
}

/** A SoQL text literal: single quotes doubled. */
function soqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

async function gatherSocrata(ctx: RunContext, set: SocrataVoteSet): Promise<Gathered> {
  const rows = await socrataVoteRows(ctx, set, {
    from: addDays(ctx.today, -INTAKE_DAYS),
    before: null,
  });
  const votesRead = new Map<string, readonly LocalVoteRow[]>();
  for (const item of rows.items) {
    votesRead.set(
      item.itemId,
      rows.votes.filter((vote) => vote.itemId === item.itemId),
    );
  }
  const c = set.columns;
  // A set is one body's voting record, so the set is its own main body: its dataset id, its
  // source id for a name, and its meetings in the window.
  const mainBody = {
    id: new URL(set.resourceUrl).pathname.replace(/^\/resource\//, '').replace(/\.json$/, ''),
    name: set.source,
    events_365: new Set(rows.items.map((item) => item.eventId)).size,
  };
  return {
    source: 'socrata',
    mainBody,
    bodies: [{ ...mainBody, matches_pattern: MAIN_BODY_PATTERN.test(mainBody.name) }],
    items: rows.items,
    votesRead,
    hosts: new Set([new URL(set.resourceUrl).host.toLowerCase()]),
    window: windowOf(rows.items.map((item) => item.eventDate)),
    officeRecords: null,
    // The set's rows of that item on its meeting day; the item value is the item's agenda number.
    caseRequests: (item) =>
      item.agendaNumber === null
        ? []
        : [
            {
              url: apiUrl(set.resourceUrl, {
                $where: [
                  `${c.date} >= '${item.eventDate}T00:00:00'`,
                  `${c.date} < '${addDays(item.eventDate, 1)}T00:00:00'`,
                  `${c.item} = ${soqlText(item.agendaNumber)}`,
                ].join(' AND '),
                $order: [c.item, c.member].join(','),
                $limit: '1000',
              }),
              suffix: 'rows',
            },
          ],
  };
}

async function gatherChicagoElms(ctx: RunContext): Promise<Gathered> {
  const rows = await chicagoElmsVoteRows(ctx, {
    from: addDays(ctx.today, -INTAKE_DAYS),
    before: null,
  });
  const votesRead = new Map<string, readonly LocalVoteRow[]>();
  for (const item of rows.items) {
    votesRead.set(
      item.itemId,
      rows.votes.filter((vote) => vote.itemId === item.itemId),
    );
  }
  const mainBody = {
    id: CHICAGO_ELMS_CLIENT_SLUG,
    name: 'Chicago City Council',
    events_365: new Set(rows.items.map((item) => item.eventId)).size,
  };
  return {
    source: 'chicago-elms',
    mainBody,
    bodies: [{ ...mainBody, matches_pattern: true }],
    items: rows.items,
    votesRead,
    hosts: new Set([CHICAGO_ELMS_HOST]),
    window: windowOf(rows.items.map((item) => item.eventDate)),
    officeRecords: null,
    caseRequests: (item) =>
      item.eventUrl === null ? [] : [{ url: item.eventUrl, suffix: 'matter' }],
  };
}

async function gatherMontgomeryMd(ctx: RunContext): Promise<Gathered> {
  const rows = await montgomeryMdVoteRows(ctx, {
    from: addDays(ctx.today, -INTAKE_DAYS),
    before: null,
  });
  const votesRead = new Map<string, readonly LocalVoteRow[]>();
  for (const item of rows.items) {
    votesRead.set(
      item.itemId,
      rows.votes.filter((vote) => vote.itemId === item.itemId),
    );
  }
  const mainBody = {
    id: MONTGOMERY_MD_CLIENT_SLUG,
    name: 'Montgomery County Council',
    events_365: new Set(rows.items.map((item) => item.eventId)).size,
  };
  return {
    source: 'montgomery-md-votes',
    mainBody,
    bodies: [{ ...mainBody, matches_pattern: true }],
    items: rows.items,
    votesRead,
    hosts: new Set([MONTGOMERY_MD_HOST]),
    window: windowOf(rows.items.map((item) => item.eventDate)),
    officeRecords: null,
    caseRequests: (item) =>
      item.agendaNumber === null
        ? []
        : [
            {
              url: `${MONTGOMERY_MD_RESOURCE_URL}?bill_no=${encodeURIComponent(item.agendaNumber)}`,
              suffix: 'bill',
            },
          ],
  };
}

// --- the report ---

function actionNames(g: Gathered): IntakeReport['action_names'] {
  const rows = new Map<string, IntakeReport['action_names'][number]>();
  for (const item of g.items) {
    if (item.actionName === null) continue;
    const row = rows.get(item.actionName) ?? {
      action_name: item.actionName,
      passed_true: 0,
      passed_false: 0,
      passed_null: 0,
      items: 0,
      with_votes: 0,
    };
    row.items += 1;
    if (item.passed === true) row.passed_true += 1;
    else if (item.passed === false) row.passed_false += 1;
    else row.passed_null += 1;
    if ((g.votesRead.get(item.itemId)?.length ?? 0) > 0) row.with_votes += 1;
    rows.set(item.actionName, row);
  }
  return [...rows.values()].sort(
    (a, b) => b.items - a.items || byteOrder(a.action_name, b.action_name),
  );
}

function voteValues(g: Gathered): IntakeReport['vote_values'] {
  const counts = new Map<string, number>();
  for (const votes of g.votesRead.values()) {
    for (const vote of votes) counts.set(vote.value, (counts.get(vote.value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, option: localOption(value), count }))
    .sort((a, b) => b.count - a.count || byteOrder(a.value, b.value));
}

function sampleItems(g: Gathered): IntakeReport['sample_items'] {
  const acted = g.items.filter((item) => item.actionName !== null).sort(newestItems);
  const rest = g.items.filter((item) => item.actionName === null).sort(newestItems);
  return [...acted, ...rest].slice(0, SAMPLE_ITEMS).map((item) => ({
    item_id: item.itemId,
    event_date: item.eventDate,
    action_name: item.actionName,
    passed: item.passed,
    matter_file: item.matterFile,
    matter_title: item.matterTitle,
  }));
}

/** The case of each action name: its newest item whose votes were read, in the report's order. */
function caseItems(g: Gathered, names: IntakeReport['action_names']): LocalItem[] {
  const newest = new Map<string, LocalItem>();
  for (const item of [...g.items].sort(newestItems)) {
    if (item.actionName === null || !g.votesRead.has(item.itemId)) continue;
    if (!newest.has(item.actionName)) newest.set(item.actionName, item);
  }
  return names.flatMap((row) => newest.get(row.action_name) ?? []);
}

/** The fetcher with a count of every request it is asked to send. */
function counted(inner: Fetcher): { fetcher: Fetcher; count: () => number } {
  let count = 0;
  return {
    count: () => count,
    fetcher: {
      fetch(req: FetchRequest) {
        count += 1;
        return inner.fetch(req);
      },
      download(req: FetchRequest, key: string) {
        count += 1;
        return inner.download(req, key);
      },
      stream(req, consume) {
        count += 1;
        return inner.stream(req, consume);
      },
    },
  };
}

/** Why a reader gave nothing: the API's answer, a refusal, or the budget; null for our own error. */
function failureOf(error: unknown): string | null {
  if (error instanceof BudgetExhausted) return 'budget_exhausted';
  if (error instanceof LegistarError) {
    return error.reason === 'answer' ? error.answer.kind : error.reason;
  }
  if (error instanceof LocalSourceError) return error.reason;
  if (
    error instanceof LegistarRequestError ||
    error instanceof CivicclerkRequestError ||
    error instanceof SocrataRequestError ||
    error instanceof ChicagoElmsRequestError ||
    error instanceof MontgomeryMdRequestError
  ) {
    return 'request_refused';
  }
  return null;
}

/**
 * Reads one client's last 365 days into `<out>/intake.json` (validated by `IntakeReportSchema`):
 * Legistar for a slug that names no other source, the CivicClerk tenant or the Socrata set the
 * readers' registries name for a `civicclerk-` or `socrata-` slug (exit 2 when the registry has no
 * entry). Legistar: the bodies with their event counts and the main body, the main body's events
 * and their items, the votes of up to 60 acted items newest first, and the main body's office
 * records, counted. With `saveFixtures`, each distinct action name's newest item whose votes were
 * read is saved by `saveLocalCase` into the client's fixture folder under `repoRoot`. A reader
 * that fails writes no report (exit 1); a fixture the fetcher will not give is passed over, and the
 * budget spent while saving stops the saving with the report written (exit 1).
 */
export async function runLocalIntakeWithResult(
  ctx: RunContext,
  opts: LocalIntakeOptions,
): Promise<LocalIntakeResult> {
  const failed = (exitCode: number, reason: string): LocalIntakeResult => {
    ctx.log.error('local_intake.failed', { client: opts.client, reason });
    return { exitCode, reason, report: null, officeRecords: null };
  };
  if (!ClientSlugSchema.safeParse(opts.client).success) return failed(2, 'not_a_client_slug');
  const slug = opts.client;
  let read: (run: RunContext) => Promise<Gathered>;
  if (slug.startsWith('civicclerk-')) {
    const tenant = Object.hasOwn(CIVICCLERK_TENANTS, slug) ? CIVICCLERK_TENANTS[slug] : undefined;
    if (tenant === undefined) return failed(2, 'not_in_registry');
    read = (run) => gatherCivicclerk(run, tenant);
  } else if (slug.startsWith('socrata-')) {
    const set = Object.hasOwn(SOCRATA_SETS, slug) ? SOCRATA_SETS[slug] : undefined;
    if (set === undefined) return failed(2, 'not_in_registry');
    read = (run) => gatherSocrata(run, set);
  } else if (slug === CHICAGO_ELMS_CLIENT_SLUG) {
    read = (run) => gatherChicagoElms(run);
  } else if (slug === MONTGOMERY_MD_CLIENT_SLUG) {
    read = (run) => gatherMontgomeryMd(run);
  } else {
    read = (run) => gatherLegistar(run, slug);
  }

  const count = counted(ctx.fetcher);
  const { ctx: run } = withRequestBudget(
    { ...ctx, fetcher: count.fetcher },
    opts.requestBudget ?? LOCAL_RUN_REQUEST_BUDGET,
  );
  let g: Gathered;
  try {
    g = await read(run);
  } catch (error) {
    const reason = failureOf(error);
    if (reason === null) throw error;
    return failed(1, reason);
  }

  const names = actionNames(g);
  const saved: IntakeReport['saved_fixtures'] = [];
  let stoppedEarly: string | null = null;
  if (opts.saveFixtures) {
    for (const item of caseItems(g, names)) {
      const requests = g.caseRequests(item);
      if (requests.length === 0 || item.actionName === null) continue;
      const rollCall = localRollCallKey(slug, item.itemId);
      try {
        const files = await saveLocalCase(run, {
          repoRoot: opts.repoRoot,
          client: slug,
          source: g.source,
          rollCallKey: rollCall,
          requests,
        });
        if (files.length > 0)
          saved.push({ roll_call: rollCall, action_name: item.actionName, files });
      } catch (error) {
        if (error instanceof RecordCaptureError) {
          ctx.log.warn('local_intake.fixture_not_saved', { client: slug, kind: error.kind });
          continue;
        }
        if (error instanceof BudgetExhausted) {
          stoppedEarly = 'budget_exhausted';
          break;
        }
        throw error;
      }
    }
  }

  const report = IntakeReportSchema.parse({
    client: slug,
    source: g.source,
    main_body: g.mainBody,
    bodies: g.bodies,
    action_names: names,
    vote_values: voteValues(g),
    sample_items: sampleItems(g),
    hosts: [...g.hosts].sort(byteOrder),
    window: g.window,
    requests: count.count(),
    saved_fixtures: saved,
  });
  await mkdir(opts.out, { recursive: true });
  const path = join(opts.out, INTAKE_FILE);
  await writeFile(`${path}.tmp`, `${JSON.stringify(report, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
  ctx.log.info('local_intake.done', {
    client: slug,
    actionNames: report.action_names.length,
    items: g.items.length,
    requests: report.requests,
    fixturesSaved: saved.length,
  });
  return {
    exitCode: stoppedEarly === null ? 0 : 1,
    reason: stoppedEarly,
    report,
    officeRecords: g.officeRecords,
  };
}

/** `runLocalIntakeWithResult` with the exit code only. */
export async function runLocalIntake(ctx: RunContext, opts: LocalIntakeOptions): Promise<number> {
  return (await runLocalIntakeWithResult(ctx, opts)).exitCode;
}

/**
 * The command's output, counts only. With `--save-fixtures` its last line is
 * `fixtures_saved=<n> privacy_read=pending`: the saved cases are unread public records, and every
 * file of each case's `files` is read for private individuals before any of them is staged.
 */
export function intakeLines(result: LocalIntakeResult, saveFixtures: boolean): string[] {
  const { report } = result;
  if (report === null) return [`records-local --intake: failed=${result.reason ?? 'unknown'}`];
  const lines = [
    `records-local --intake: client=${report.client} source=${report.source} bodies=${String(report.bodies.length)} action_names=${String(report.action_names.length)} vote_values=${String(report.vote_values.length)} office_records=${result.officeRecords === null ? 'none' : String(result.officeRecords)} requests=${String(report.requests)}${result.reason === null ? '' : ` stopped=${result.reason}`}`,
  ];
  if (saveFixtures) {
    lines.push(`fixtures_saved=${String(report.saved_fixtures.length)} privacy_read=pending`);
  }
  return lines;
}
