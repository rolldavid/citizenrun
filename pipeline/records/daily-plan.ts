// `records-daily-plan` (PIPE-wf-records, D-945): the states the daily states job reads, printed as
// `states=<JSON array>` for the workflow's matrix. A state is planned when it has a daily records
// file and an Open States body in bodies.yaml, and either one of its daily sessions is current or
// the daily crawl saw its roll-call listing change since its last daily run. It makes no request
// and writes nothing. A separate build list includes late findings and roster changes on stored state votes.
import { readChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import type { RunContext } from '../lib/runner.ts';
import type { DailyRecordsFile } from './daily-file.ts';
import { findingRebuilds } from './finding-refresh.ts';
import { membershipRebuilds } from './membership-refresh.ts';
import { openstatesBodies, readDailyMeta } from './openstates.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when one of the file's sessions holds `today`: started, and not ended before it. */
export function inSession(file: DailyRecordsFile, today: string): boolean {
  return file.openstates.sessions.some(
    (session) => session.start <= today && (session.end === null || today <= session.end),
  );
}

/** True when a change event is the state's roll-call listing changing (not a page gone). */
export function isListingChange(file: DailyRecordsFile, event: ChangeEvent): boolean {
  if (event.kind === 'gone') return false;
  return (
    event.url === file.own_source.listing_url ||
    (event.page_kind === 'roll_calls' && event.host === file.own_source.host)
  );
}

export type DailyPlanInput = {
  readonly files: ReadonlyMap<string, DailyRecordsFile>;
  readonly bodies: readonly RecordsBodyEntry[];
  readonly today: string;
  /** The states whose listing changed since their last daily run. */
  readonly changed: ReadonlySet<string>;
};

/** The planned states, in bodies.yaml's `sort` order. */
export function planDailyStates(input: DailyPlanInput): string[] {
  const out: string[] = [];
  for (const state of openstatesBodies(input.bodies).keys()) {
    const file = input.files.get(state);
    if (file === undefined) continue;
    if (inSession(file, input.today) || input.changed.has(state)) out.push(state);
  }
  return out;
}

/**
 * The states whose roll-call listing changed after their last daily run (its report's
 * `finished_at`), or in the day before the run when they have none.
 */
export async function listingChanges(
  ctx: RunContext,
  files: ReadonlyMap<string, DailyRecordsFile>,
  bodies: readonly RecordsBodyEntry[],
): Promise<ReadonlySet<string>> {
  const out = new Set<string>();
  for (const state of openstatesBodies(bodies).keys()) {
    const file = files.get(state);
    if (file === undefined) continue;
    const meta = await readDailyMeta(ctx, state);
    const since = meta?.finished_at ?? new Date(ctx.now.getTime() - DAY_MS).toISOString();
    const sinceMs = Date.parse(since);
    for await (const event of readChangeEvents(ctx, state, since.slice(0, 10))) {
      if (Date.parse(event.observed_at) > sinceMs && isListingChange(file, event)) {
        out.add(state);
        break;
      }
    }
  }
  return out;
}

/** The planned states and the line `records-daily-plan` prints. */
export async function runDailyPlan(
  ctx: RunContext,
  files: ReadonlyMap<string, DailyRecordsFile>,
  bodies: readonly RecordsBodyEntry[],
): Promise<{
  readonly states: readonly string[];
  readonly line: string;
  readonly build: readonly string[];
}> {
  const changed = await listingChanges(ctx, files, bodies);
  const states = planDailyStates({ files, bodies, today: ctx.today, changed });
  const rebuild = await findingRebuilds(ctx, bodies, states);
  const selected = new Set([...states, ...rebuild]);
  const changes = await membershipRebuilds(
    ctx,
    bodies,
    [...openstatesBodies(bodies).keys()].filter((state) => !selected.has(state)),
  );
  ctx.log.info('records.daily_plan', {
    rosterRefresh: changes.length,
    labelRefresh: rebuild.length,
    files: files.size,
    changed: changed.size,
    planned: states.length,
  });
  return {
    states,
    build: [...states, ...rebuild, ...changes],
    line: `states=${JSON.stringify(states)}`,
  };
}
