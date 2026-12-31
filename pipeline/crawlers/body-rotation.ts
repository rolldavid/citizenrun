// Catch-up visits use only the current register. A failed visit is a scheduling hint,
// never a new checked_at on the last good page or a source of new URLs.
import { createHash } from 'node:crypto';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { computeNextBodyReadOn } from '../crawl/body-freshness-clock.ts';
import type { GoverningBodyRow } from '../crawl/registry-schema.ts';
import { Sha256 } from '../extract/stage6-files.ts';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';

const WEEK = 7 * 86400000;
const Failures = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/),
  dates: z.record(Sha256, IsoInstantSchema),
});

function digest(url: string): string {
  return createHash('sha256').update(url).digest('hex');
}

function recent(at: string, now: number): boolean {
  const age = now - Date.parse(at);
  return age >= 0 && age < WEEK;
}

export async function recentFailures(ctx: RunContext, state: string): Promise<Map<string, string>> {
  try {
    const hints = await ctx.bucket.readIndexFile(bucketKeys.bodyFailures(state), Failures);
    if (hints?.state === state)
      return new Map(Object.entries(hints.dates).filter(([, at]) => recent(at, ctx.now.getTime())));
  } catch {
    ctx.log.warn('crawl.body_failures_unavailable', { state });
  }
  return new Map();
}

/** At most one week of failures and one entry per registered URL. Full runs still refresh as usual. */
export async function saveFailures(
  ctx: RunContext,
  state: string,
  previous: ReadonlyMap<string, string>,
  registered: Iterable<string>,
  refused: ReadonlySet<string>,
): Promise<void> {
  if (!refused.size) return;
  const dates: Record<string, string> = {};
  for (const url of registered) {
    const key = digest(url);
    const at = refused.has(url) ? ctx.now.toISOString() : previous.get(key);
    if (at) dates[key] = at;
  }
  try {
    await ctx.bucket.putJson(bucketKeys.bodyFailures(state), { state, dates }, Failures);
  } catch {
    ctx.log.warn('crawl.body_failures_unsaved', { state });
  }
}

type Page = {
  url: string;
  body: GoverningBodyRow;
  role: number;
  tier: number;
  round: number;
  checked: number;
};

/** Per-body freshness schedule metadata replacing the flat 7-day-only check when supplied. */
export type BodyRotationSchedule = {
  readonly state: string;
  /** Current UTC ISO day (`YYYY-MM-DD`); defaults to UTC day of `now`. */
  readonly today?: string;
  /** Per-unit seat-change / term handover day (`YYYY-MM-DD`) driving +7d/+21d/+45d re-reads. */
  readonly seatChangeDayByUnit?: ReadonlyMap<string, string | null>;
  /** Optional explicit per-unit `nextReadOn` overrides (`YYYY-MM-DD`). */
  readonly nextReadOnByUnit?: ReadonlyMap<string, string>;
};

/** One turn per body within each tier. Stable ties retain the urgency/population interleave.
 * Earlier turns in this week count too, so a short repeated run moves on to a different body. */
export function registeredRotation(input: {
  scheduled: readonly GoverningBodyRow[];
  owners: ReadonlyMap<string, { body: GoverningBodyRow }>;
  listed: ReadonlySet<string>;
  eligible: ReadonlySet<GoverningBodyRow>;
  index: ReadonlyMap<string, PageIndexRow>;
  failures: ReadonlyMap<string, string>;
  render?: ReadonlySet<string>;
  /** Optional unit_key -> epoch ms threshold from handover meetings; lifts the 7-day rest until refreshed. */
  handoverRefreshSince?: ReadonlyMap<string, number>;
  now: number;
  schedule?: BodyRotationSchedule;
}) {
  const due: Page[] = [];
  let fresh = 0;
  let cooling = 0;
  const roles = ['members', 'compensation', 'home', 'meetings', 'contact'];
  const compare = (a: Page, b: Page) =>
    a.tier - b.tier || a.round - b.round || a.role - b.role || a.checked - b.checked;
  const today = input.schedule?.today ?? new Date(input.now).toISOString().slice(0, 10);
  for (const body of input.scheduled) {
    const pending: Page[] = [];
    let turns = 0;
    const handoverSince = input.handoverRefreshSince?.get(body.unit_key);
    for (const { url, role } of body.pages) {
      if (input.owners.get(url)?.body !== body || input.listed.has(url)) continue;
      const row = input.index.get(url);
      const shell = input.render?.has(url) && !row?.reason.endsWith(':rendered');
      const checkedMs = row?.checked_at ? Date.parse(row.checked_at) : 0;
      const handoverDue =
        handoverSince !== undefined && (!row?.checked_at || checkedMs < handoverSince);
      let isFresh = false;
      if (!shell && !handoverDue && row?.checked_at && row.raw_sha256) {
        if (input.schedule !== undefined) {
          const nextReadOn =
            input.schedule.nextReadOnByUnit?.get(body.unit_key) ??
            computeNextBodyReadOn({
              lastCheckedOn: row.checked_at.slice(0, 10),
              seatChangeDay: input.schedule.seatChangeDayByUnit?.get(body.unit_key) ?? null,
              state: input.schedule.state,
              officeTypeId: body.office_type_ids[0] ?? null,
              officeTypeIds: body.office_type_ids,
              today,
            });
          isFresh = nextReadOn > today;
        } else {
          isFresh = recent(row.checked_at, input.now);
        }
      }
      if (isFresh) {
        fresh++;
        turns++;
        continue;
      }
      if (input.failures.size && input.failures.has(digest(url))) {
        cooling++;
        turns++;
        continue;
      }
      // New member and pay pages first; post-handover refreshes share top priority to capture
      // newly seated boards the day after organizational or swearing-in meetings.
      const position = roles.indexOf(role);
      const tier =
        (input.eligible.has(body) ? 0 : 6) +
        (row === undefined || shell || handoverDue ? 0 : row.checked_at ? 2 : 4) +
        (position < 2 ? 0 : 1);
      pending.push({
        url,
        body,
        role: position,
        tier,
        round: 0,
        checked: checkedMs,
      });
    }
    for (const page of pending.sort(compare)) {
      page.round = turns++;
      due.push(page);
    }
  }
  return { due: due.sort(compare), fresh, cooling };
}
