// L-money-recompute: what the API shows from the stored rows minus holds and overrides, at read time.
import { assertNever } from '../errors.ts';
import type { MoneyChannel } from '../schemas/funding.ts';
import type { OverrideValue } from '../schemas/record.ts';
import { SMALL_GROUP_MIN, isSmallGroup } from './small-group.ts';

export type MoneyChanges = {
  heldRows: ReadonlySet<string>;
  heldFinanceLinks: ReadonlySet<string>;
  heldEntityLinks: ReadonlySet<string>;
  heldPlacements: ReadonlySet<string>;
  heldTopicLines: ReadonlySet<string>;
  rowOverrides: ReadonlyMap<string, OverrideValue>;
  financeLinkOverrides: ReadonlySet<string>;
  platformOverrides: ReadonlySet<string>;
  placementOverrides: ReadonlySet<string>;
  entityLinkOverrides: ReadonlySet<string>;
  topicLineOverrides: ReadonlySet<string>;
  heldNoneLines: ReadonlySet<string>;
  noneLineOverrides: ReadonlySet<string>;
};

const EMPTY: ReadonlySet<string> = new Set<string>();

export const NO_CHANGES: MoneyChanges = {
  heldRows: EMPTY,
  heldFinanceLinks: EMPTY,
  heldEntityLinks: EMPTY,
  heldPlacements: EMPTY,
  heldTopicLines: EMPTY,
  rowOverrides: new Map<string, OverrideValue>(),
  financeLinkOverrides: EMPTY,
  platformOverrides: EMPTY,
  placementOverrides: EMPTY,
  entityLinkOverrides: EMPTY,
  topicLineOverrides: EMPTY,
  heldNoneLines: EMPTY,
  noneLineOverrides: EMPTY,
};

/** Sorts active holds and overrides into the sets the read paths consult, by target type. */
export function buildMoneyChanges(
  holds: ReadonlyArray<{ targetType: string; targetKey: string }>,
  overrides: ReadonlyArray<{ targetType: string; targetKey: string; value: OverrideValue }>,
): MoneyChanges {
  const heldRows = new Set<string>();
  const heldFinanceLinks = new Set<string>();
  const heldEntityLinks = new Set<string>();
  const heldPlacements = new Set<string>();
  const heldTopicLines = new Set<string>();
  const heldNoneLines = new Set<string>();
  for (const hold of holds) {
    if (hold.targetType === 'money_row') heldRows.add(hold.targetKey);
    else if (hold.targetType === 'finance_link') heldFinanceLinks.add(hold.targetKey);
    else if (hold.targetType === 'entity_link') heldEntityLinks.add(hold.targetKey);
    else if (hold.targetType === 'entity_topic_link') heldPlacements.add(hold.targetKey);
    else if (hold.targetType === 'topic_line') heldTopicLines.add(hold.targetKey);
    else if (hold.targetType === 'funding_none') heldNoneLines.add(hold.targetKey);
  }
  const rowOverrides = new Map<string, OverrideValue>();
  const financeLinkOverrides = new Set<string>();
  const platformOverrides = new Set<string>();
  const placementOverrides = new Set<string>();
  const entityLinkOverrides = new Set<string>();
  const topicLineOverrides = new Set<string>();
  const noneLineOverrides = new Set<string>();
  for (const o of overrides) {
    const v = o.value;
    if (o.targetType !== v.targetType) {
      continue;
    }
    // Each target type of these has one action; a money_row override is withdraw or set.
    switch (v.targetType) {
      case 'money_row':
        rowOverrides.set(o.targetKey, v);
        break;
      case 'finance_link':
        financeLinkOverrides.add(o.targetKey);
        break;
      case 'entity_platform':
        platformOverrides.add(o.targetKey);
        break;
      case 'entity_link':
        entityLinkOverrides.add(o.targetKey);
        break;
      case 'funding_none':
        noneLineOverrides.add(o.targetKey);
        break;
      case 'entity_topic_link':
        placementOverrides.add(o.targetKey);
        break;
      case 'topic_line':
        topicLineOverrides.add(o.targetKey);
        break;
      case 'measure_label':
      case 'member_vote':
      case 'person_quote':
      case 'person_document':
      case 'committee_assignment':
      case 'executive_action':
        break;
      default:
        return assertNever(v);
    }
  }
  return {
    heldRows,
    heldFinanceLinks,
    heldEntityLinks,
    heldPlacements,
    heldTopicLines,
    rowOverrides,
    financeLinkOverrides,
    platformOverrides,
    placementOverrides,
    entityLinkOverrides,
    topicLineOverrides,
    heldNoneLines,
    noneLineOverrides,
  };
}

export type RecomputeRow = {
  key: string;
  entityKey: string;
  financeLinkKey: string;
  channel: MoneyChannel;
  cycle: number;
  countKind: 'contributions' | 'none';
  smallGroup: boolean;
  amountNetCents: number | null;
  count: number | null;
  electionsInCycle: number | null;
};

type Shown<R> = R & { held: boolean; hidden: boolean; corrected: boolean };

/** Each row as shown: hidden, held, corrected or unchanged, in that precedence; input order is kept. */
export function applyMoneyChanges<R extends RecomputeRow>(
  rows: readonly R[],
  c: MoneyChanges,
): Array<Shown<R>> {
  return rows.map((r): Shown<R> => {
    const override = c.rowOverrides.get(r.key);
    const hidden =
      (override?.targetType === 'money_row' && override.action === 'withdraw') ||
      c.financeLinkOverrides.has(r.financeLinkKey) ||
      c.platformOverrides.has(r.entityKey);
    if (hidden) {
      return { ...r, held: false, hidden: true, corrected: false };
    }
    if (c.heldRows.has(r.key) || c.heldFinanceLinks.has(r.financeLinkKey)) {
      return { ...r, held: true, hidden: false, corrected: false };
    }
    if (override?.targetType !== 'money_row' || override.action !== 'set') {
      return { ...r, held: false, hidden: false, corrected: false };
    }
    const count = override.count;
    const countKind = count === null ? 'none' : 'contributions';
    const amountNetCents = override.amountNetCents;
    let smallGroup = r.smallGroup;
    if (r.channel === 'earmarked_through') {
      smallGroup =
        isSmallGroup({
          countKind,
          count,
          amountNetCents,
          cycle: r.cycle,
          electionsInCycle: r.electionsInCycle,
        }) ||
        (count !== null && count < SMALL_GROUP_MIN);
    }
    return {
      ...r,
      amountNetCents: smallGroup ? null : amountNetCents,
      count: smallGroup ? null : count,
      countKind,
      smallGroup,
      held: false,
      hidden: false,
      corrected: true,
    };
  });
}

/** True when an entity link's fact is held or withdrawn: hidden on the committee page and behind its rows. */
export function factHidden(entityLinkKey: string, c: MoneyChanges): boolean {
  return c.heldEntityLinks.has(entityLinkKey) || c.entityLinkOverrides.has(entityLinkKey);
}

/** True when a Funding "none" line is held or under review. */
export function noneLineHeld(noneKey: string, c: MoneyChanges): boolean {
  return c.heldNoneLines.has(noneKey) || c.noneLineOverrides.has(noneKey);
}

/** The committee is off every topic line (a held or withdrawn placement), its Funding rows unchanged. */
export function placementHidden(topicLinkKey: string, c: MoneyChanges): boolean {
  return c.heldPlacements.has(topicLinkKey) || c.placementOverrides.has(topicLinkKey);
}

/** That person's line on that topic reads "Under review". */
export function topicLineHeld(topicLineKey: string, c: MoneyChanges): boolean {
  return c.heldTopicLines.has(topicLineKey) || c.topicLineOverrides.has(topicLineKey);
}
