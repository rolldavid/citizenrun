// L-money-topic-line: the line under a topic that names the listed committees that gave to a
// person's campaign, or passed on earmarked contributions to it, in the window; or says none did,
// and from how many committees' reports. One function for every person, committee, race and scope.
// Pure: no clock, no environment, no logging.
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';
import type { FilerStatus, MoneyChannel, RecipientKind } from '../schemas/funding.ts';
import { ROW_FLOOR_CENTS } from './constants.ts';

export type TopicMoneyLineStatus =
  'names' | 'none' | 'under_review' | 'not_live' | 'no_link' | 'window_gap' | 'race_pending';

export type TopicMoneyLine = {
  status: TopicMoneyLineStatus;
  /** `names` only: the listed committees, in FEC committee id order (a state scope's donors by entity key). */
  committees: Array<{ key: string; name: string }>;
  /** Null for `not_live`. */
  window: { fromCycle: number; toCycle: number } | null;
  /** `none` only: the earliest coverage end among the committees counted. */
  through: string | null;
  /** `none` only: the committees read. */
  checked: number | null;
  /** `none` only: the committees that could not be checked. */
  unchecked: number | null;
  /** `none` only: those committees, in the order of `committees`, names only. */
  uncheckedCommittees: Array<{ key: string; name: string }>;
};

type Listed = {
  entityKey: string;
  /** Null for a state donor. */
  fecId: string | null;
  name: string;
  placementHeld: boolean;
  statusByCycle: ReadonlyMap<number, FilerStatus>;
  coverageEndByCycle: ReadonlyMap<number, string | null>;
  terminated: boolean;
};

// state_direct is a state donor's own contribution to the campaign, the state form of direct;
// state_ie, like every spending channel, never qualifies.
const QUALIFYING_CHANNELS: ReadonlySet<MoneyChannel> = new Set([
  'direct',
  'earmarked_through',
  'state_direct',
]);
const CHECKED_STATUSES: ReadonlySet<FilerStatus> = new Set(['reconciled', 'complete', 'no_report']);

/** FEC committee id order (byte order of the id) when both have one; otherwise entity key order (a state scope's donors). */
function byFecId(a: Listed, b: Listed): number {
  if (a.fecId !== null && b.fecId !== null) {
    return a.fecId < b.fecId ? -1 : a.fecId > b.fecId ? 1 : 0;
  }
  return a.entityKey < b.entityKey ? -1 : a.entityKey > b.entityKey ? 1 : 0;
}

function named(committees: readonly Listed[]): Array<{ key: string; name: string }> {
  return [...committees].sort(byFecId).map((c) => ({ key: c.entityKey, name: c.name }));
}

/** The line of one person on one topic, the first rule that applies. */
export function topicMoneyLine(i: {
  /** L-record-visibility topicLinesShown. */
  shown: boolean;
  topicLineHeld: boolean;
  financeLinkHeld: boolean;
  topicLineOverride: boolean;
  /** The person's coverage for the window's newest period. */
  racePending: boolean;
  /** A period of the window has a sourced reason why the campaign files no report. */
  noReport: boolean;
  window: readonly number[];
  loadedCycles: readonly number[];
  /** A P or A link in every period. */
  campaignLinkEveryCycle: boolean;
  /** money_person_cycles.candidate_ids_checked. */
  idsCheckedThisBuild: boolean;
  listed: readonly Listed[];
  rows: ReadonlyArray<{
    entityKey: string;
    channel: MoneyChannel;
    recipientKind: RecipientKind;
    cycle: number;
    amountNetCents: number | null;
    smallGroup: boolean;
    held: boolean;
  }>;
  /** money_scopes.periods[].summary_through of the window's newest period. */
  fallbackThrough: string | null;
}): TopicMoneyLine {
  const empty = {
    committees: [],
    through: null,
    checked: null,
    unchecked: null,
    uncheckedCommittees: [],
  };
  if (!i.shown) {
    return { ...empty, status: 'not_live', window: null };
  }
  if (i.window.length === 0) {
    throw new RangeError('a topic line needs a window');
  }
  const fromCycle = Math.min(...i.window);
  const toCycle = Math.max(...i.window);
  const shaped = (status: TopicMoneyLineStatus): TopicMoneyLine => ({
    ...empty,
    status,
    window: { fromCycle, toCycle },
  });
  if (i.topicLineHeld || i.financeLinkHeld || i.topicLineOverride) {
    return shaped('under_review');
  }
  if (i.racePending) {
    return shaped('race_pending');
  }
  const listed = i.listed.filter((c) => !c.placementHeld);
  const byKey = new Map(listed.map((c) => [c.entityKey, c]));
  const qualifying = i.rows.filter(
    (r) =>
      byKey.has(r.entityKey) &&
      QUALIFYING_CHANNELS.has(r.channel) &&
      r.recipientKind === 'campaign' &&
      i.window.includes(r.cycle) &&
      ((r.amountNetCents !== null && r.amountNetCents >= ROW_FLOOR_CENTS) || r.smallGroup),
  );
  // With no report there is nothing to read a "none" from: only a giver's own row makes a line.
  if (i.noReport && qualifying.length === 0) {
    return { ...empty, status: 'not_live', window: null };
  }
  if (i.window.some((cycle) => !i.loadedCycles.includes(cycle))) {
    return shaped('window_gap');
  }
  if (!i.campaignLinkEveryCycle) {
    return shaped('no_link');
  }
  if (!i.idsCheckedThisBuild) {
    return shaped('under_review');
  }
  if (qualifying.some((r) => r.held)) {
    return shaped('under_review');
  }
  if (qualifying.length > 0) {
    const givers = new Set(qualifying.map((r) => r.entityKey));
    return {
      ...shaped('names'),
      committees: named(listed.filter((c) => givers.has(c.entityKey))),
    };
  }
  const isChecked = (c: Listed): boolean =>
    i.window.every((cycle) => {
      const status = c.statusByCycle.get(cycle);
      return status !== undefined && CHECKED_STATUSES.has(status);
    });
  const checked = listed.filter(isChecked);
  const unchecked = listed.filter((c) => !isChecked(c));
  let through: string | null = null;
  for (const c of checked) {
    if (c.terminated || c.statusByCycle.get(toCycle) === 'no_report') {
      continue;
    }
    const end = c.coverageEndByCycle.get(toCycle) ?? null;
    if (end !== null && (through === null || end < through)) {
      through = end;
    }
  }
  return {
    ...shaped('none'),
    through: through ?? i.fallbackThrough,
    checked: checked.length,
    unchecked: unchecked.length,
    uncheckedCommittees: named(unchecked),
  };
}

/** The line and its footer, or null for `not_live`. */
export function topicLineToRendered(
  topicLine: TopicMoneyLine,
  personName: string,
): { line: RenderedLine; footer: RenderedLine } | null {
  const { window } = topicLine;
  if (topicLine.status === 'not_live' || window === null) {
    return null;
  }
  const { fromCycle, toCycle } = window;
  let rendered: RenderedLine;
  switch (topicLine.status) {
    case 'names':
      rendered = line('money.pointer', {
        name: personName,
        fromCycle,
        toCycle,
        names: topicLine.committees.map((c) => c.name).join(', '),
      });
      break;
    case 'none': {
      const values = {
        floorCents: ROW_FLOOR_CENTS,
        name: personName,
        fromCycle,
        toCycle,
        count: topicLine.checked ?? 0,
        through: topicLine.through,
      };
      const unchecked = topicLine.unchecked ?? 0;
      rendered =
        unchecked >= 1
          ? line('money.pointer_none_unchecked', { ...values, unchecked })
          : line('money.pointer_none', values);
      break;
    }
    case 'under_review':
      rendered = line('money.under_review', {});
      break;
    case 'no_link':
      rendered = line('money.no_link', { name: personName, cycle: toCycle });
      break;
    case 'window_gap':
      rendered = line('money.window_gap', { cycle: fromCycle });
      break;
    case 'race_pending':
      rendered = line('money.race_pending', {});
      break;
  }
  return { line: rendered, footer: line('money.limits_topic', {}) };
}
