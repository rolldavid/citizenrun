// PIPE-ai-summary steps 1 to 3 (D-943): the summary pairs (a person who holds a current office and
// an issue with at least SUMMARY_MIN_ITEMS shown record items), each pair's items, and the pair's
// input hash. Items are built field by field from the records build outputs' rows, so nothing of a
// row outside the item's fields (a party, a tally, a count, a category, a direction, a money value,
// another person) can reach a request (INV-72 as D-948 reads it; ruling R2: listed-level facts only).
import { createHash } from 'node:crypto';
import { AI_MODEL, SUMMARY_MIN_ITEMS, SUMMARY_PROMPT_VERSION } from '@citizenrun/ai';
import type {
  SummaryItem,
  SummaryItemKind,
  SummaryTierNumber,
  SummaryVoteOption,
} from '@citizenrun/ai';
import type { BExecutiveAction, BExecutiveActionLabel } from '@citizenrun/shared';
import type {
  BMeasure,
  BMeasureLabel,
  BMeasureSponsor,
  BMeasureVersion,
  BMemberVote,
  BPersonQuote,
  BRecordBody,
  BRollCall,
} from '@citizenrun/shared/kinds';
import { canonicalJson } from '../lib/confidence.ts';
import type { SummaryTiersFile, TierSettings } from './summary-tiers.ts';

/** The rows of the newest records build outputs a summary reads, every scope together. */
export type RecordsBuildOutputs = {
  readonly recordBodies: readonly BRecordBody[];
  readonly measures: readonly BMeasure[];
  readonly measureVersions: readonly BMeasureVersion[];
  readonly measureLabels: readonly BMeasureLabel[];
  readonly measureSponsors: readonly BMeasureSponsor[];
  readonly rollCalls: readonly BRollCall[];
  readonly memberVotes: readonly BMemberVote[];
  readonly executiveActions: readonly BExecutiveAction[];
  readonly executiveLabels: readonly BExecutiveActionLabel[];
  readonly personQuotes: readonly BPersonQuote[];
};

/** One shown record item of a pair, before it is numbered for a request. */
export type ShownItem = {
  /** The item's record key (L-record-keys): a member vote, sponsor, executive action or quote key. */
  readonly recordKey: string;
  readonly kind: SummaryItemKind;
  readonly date: string | null;
  readonly identifier: string | null;
  readonly title: string | null;
  readonly option: SummaryVoteOption | null;
  readonly body: string | null;
  readonly text: string | null;
  readonly sourceUrl: string;
};

/** A person and an issue with at least SUMMARY_MIN_ITEMS shown items, newest first. */
export type SummaryPair = {
  readonly personKey: string;
  readonly issueId: string;
  readonly tier: SummaryTierNumber;
  readonly shown: readonly ShownItem[];
};

/** A pair's request items, numbered `i1`, `i2`, ... in order, with each item's record key. */
export type PairItems = {
  readonly items: readonly SummaryItem[];
  /** Item id to record key. */
  readonly recordKeys: ReadonlyMap<string, string>;
};

/** The body stages whose rows the Record section shows. */
const SHOWN_STAGES: ReadonlySet<string> = new Set(['listed', 'directed']);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A recorded option as an item states it: a recorded non-vote reads as not voting. */
function itemOption(option: BMemberVote['option']): SummaryVoteOption {
  switch (option) {
    case 'yes':
    case 'no':
    case 'present':
    case 'not_voting':
      return option;
    case 'abstain':
    case 'absent':
    case 'excused':
      return 'not_voting';
  }
}

/** Newest first; an undated item after every dated one; then the record key. */
function newestFirst(a: ShownItem, b: ShownItem): number {
  if (a.date !== b.date) {
    if (a.date === null) return 1;
    if (b.date === null) return -1;
    return a.date < b.date ? 1 : -1;
  }
  return byteOrder(a.recordKey, b.recordKey);
}

/** A string cut to `max` characters, never inventing text: null stays null. */
function cut(value: string | null, max: number): string | null {
  if (value === null || value === '') return null;
  return value.length <= max ? value : value.slice(0, max);
}

type Tie = { readonly issueId: string; readonly labelKeys: readonly string[] };

/** The issues each subject is tied to by its non-withdrawn labels, with the tying label keys. */
function tiesBy<T>(
  rows: readonly T[],
  subjectOf: (row: T) => string,
  issueOf: (row: T) => string,
  keyOf: (row: T) => string,
  shown: (row: T) => boolean,
): Map<string, Tie[]> {
  const out = new Map<string, Map<string, string[]>>();
  for (const row of rows) {
    if (!shown(row)) continue;
    const subject = subjectOf(row);
    const issues = out.get(subject) ?? new Map<string, string[]>();
    out.set(subject, issues);
    const keys = issues.get(issueOf(row)) ?? [];
    keys.push(keyOf(row));
    issues.set(issueOf(row), keys);
  }
  const ties = new Map<string, Tie[]>();
  for (const [subject, issues] of out) {
    ties.set(
      subject,
      [...issues.entries()].map(([issueId, labelKeys]) => ({ issueId, labelKeys })),
    );
  }
  return ties;
}

/** The issues a subject is tied to under the holds: a tie whose every label is held is gone. */
function heldOut(ties: readonly Tie[], holds: ReadonlySet<string>): string[] {
  return ties
    .filter((tie) => tie.labelKeys.some((key) => !holds.has(key)))
    .map((tie) => tie.issueId);
}

/**
 * Every summary pair of the outputs (PIPE-ai-summary step 1): each person `tierOf` places in a
 * tier (a current office's tier; null for anyone else) and each issue on which the person has at
 * least SUMMARY_MIN_ITEMS shown items. Shown items: member votes on measures with a non-withdrawn
 * label of the issue, on bodies at the `listed` or `directed` stage; sponsorships of such measures
 * on such bodies; executive actions tied to the issue by their own labels or by their measure's;
 * the current own-words quote of the issue. An item whose key is under a hold, or whose every
 * tying label is, is not shown. Pairs come in person key, then issue id order.
 */
export function summaryPairs(input: {
  readonly recordsOutputs: RecordsBuildOutputs;
  readonly holds: ReadonlySet<string>;
  readonly tierOf: (personKey: string) => SummaryTierNumber | null;
}): SummaryPair[] {
  const out = input.recordsOutputs;
  const holds = input.holds;
  const bodies = new Map(out.recordBodies.map((body) => [body.source_key, body]));
  const shownBody = (bodyKey: string | null): BRecordBody | null => {
    const body = bodyKey === null ? undefined : bodies.get(bodyKey);
    return body !== undefined && SHOWN_STAGES.has(body.stage) ? body : null;
  };
  const measures = new Map(out.measures.map((measure) => [measure.source_key, measure]));
  const rollCalls = new Map(out.rollCalls.map((roll) => [roll.source_key, roll]));
  const firstVersionDate = new Map<string, string>();
  for (const version of out.measureVersions) {
    if (version.version_date === null) continue;
    const known = firstVersionDate.get(version.measure_key);
    if (known === undefined || version.version_date < known) {
      firstVersionDate.set(version.measure_key, version.version_date);
    }
  }
  const measureTies = tiesBy(
    out.measureLabels,
    (label) => label.measure_key,
    (label) => label.issue_id,
    (label) => label.source_key,
    (label) => label.status !== 'withdrawn',
  );
  const actionTies = tiesBy(
    out.executiveLabels,
    (label) => label.action_key,
    (label) => label.issue_id,
    (label) => label.source_key,
    () => true,
  );

  const byPair = new Map<string, Map<string, ShownItem[]>>();
  const tiers = new Map<string, SummaryTierNumber | null>();
  const add = (personKey: string, issueIds: readonly string[], item: ShownItem): void => {
    if (holds.has(item.recordKey) || issueIds.length === 0) return;
    let tier = tiers.get(personKey);
    if (tier === undefined) {
      tier = input.tierOf(personKey);
      tiers.set(personKey, tier);
    }
    if (tier === null) return;
    const issues = byPair.get(personKey) ?? new Map<string, ShownItem[]>();
    byPair.set(personKey, issues);
    for (const issueId of new Set(issueIds)) {
      const items = issues.get(issueId) ?? [];
      items.push(item);
      issues.set(issueId, items);
    }
  };

  for (const vote of out.memberVotes) {
    const roll = rollCalls.get(vote.roll_call_key);
    if (roll === undefined) continue;
    const body = shownBody(roll.body_key);
    const measure = measures.get(roll.measure_key);
    if (body === null || measure === undefined) continue;
    const issues = heldOut(measureTies.get(measure.source_key) ?? [], holds);
    add(vote.person_key, issues, {
      recordKey: vote.source_key,
      kind: body.tier === 'local' ? 'local_vote' : 'vote',
      date: roll.vote_date,
      identifier: cut(measure.identifier, 80),
      title: cut(measure.title, 2000),
      option: itemOption(vote.option),
      body: cut(body.name, 200),
      text: null,
      sourceUrl: roll.source_url,
    });
  }

  for (const sponsor of out.measureSponsors) {
    const measure = measures.get(sponsor.measure_key);
    if (measure === undefined) continue;
    const body = shownBody(measure.body_key);
    if (body === null) continue;
    const issues = heldOut(measureTies.get(measure.source_key) ?? [], holds);
    add(sponsor.person_key, issues, {
      recordKey: sponsor.source_key,
      kind: 'sponsored',
      date: firstVersionDate.get(measure.source_key) ?? null,
      identifier: cut(measure.identifier, 80),
      title: cut(measure.title, 2000),
      option: null,
      body: cut(body.name, 200),
      text: null,
      sourceUrl: measure.source_url,
    });
  }

  for (const action of out.executiveActions) {
    if (action.person_key === null || action.holder_conflict) continue;
    const own = heldOut(actionTies.get(action.key) ?? [], holds);
    const viaMeasure =
      action.measure_key === null ? [] : heldOut(measureTies.get(action.measure_key) ?? [], holds);
    add(action.person_key, [...own, ...viaMeasure], {
      recordKey: action.key,
      kind: 'executive',
      date: action.action_date,
      identifier: cut(action.identifier ?? action.number, 80),
      title: cut(action.title, 2000),
      option: null,
      body: null,
      text: null,
      sourceUrl: action.source_url,
    });
  }

  // The current quote of a person and issue: not replaced; the newest page, then the key.
  const current = new Map<string, BPersonQuote>();
  for (const quote of out.personQuotes) {
    if (quote.replaced_by_key !== null) continue;
    const key = `${quote.person_key}|${quote.issue_id}`;
    const known = current.get(key);
    if (
      known === undefined ||
      (quote.page_date ?? '') > (known.page_date ?? '') ||
      ((quote.page_date ?? '') === (known.page_date ?? '') && quote.source_key < known.source_key)
    ) {
      current.set(key, quote);
    }
  }
  for (const quote of current.values()) {
    add(quote.person_key, [quote.issue_id], {
      recordKey: quote.source_key,
      kind: 'own_words',
      date: quote.page_date,
      identifier: null,
      title: null,
      option: null,
      body: null,
      text: cut(quote.quote, 2000),
      sourceUrl: quote.source_url,
    });
  }

  const pairs: SummaryPair[] = [];
  for (const personKey of [...byPair.keys()].sort(byteOrder)) {
    const tier = tiers.get(personKey);
    const issues = byPair.get(personKey);
    if (tier === undefined || tier === null || issues === undefined) continue;
    for (const issueId of [...issues.keys()].sort(byteOrder)) {
      const unique = new Map<string, ShownItem>();
      for (const item of issues.get(issueId) ?? []) unique.set(item.recordKey, item);
      if (unique.size < SUMMARY_MIN_ITEMS) continue;
      pairs.push({ personKey, issueId, tier, shown: [...unique.values()].sort(newestFirst) });
    }
  }
  return pairs;
}

/** The pair's request items (step 2): at most the tier's max_items, newest first, numbered. */
export function summaryItems(pair: SummaryPair, tier: Pick<TierSettings, 'max_items'>): PairItems {
  const recordKeys = new Map<string, string>();
  const items = pair.shown.slice(0, tier.max_items).map((shown, index): SummaryItem => {
    const id = `i${String(index + 1)}`;
    recordKeys.set(id, shown.recordKey);
    return {
      id,
      kind: shown.kind,
      date: shown.date,
      identifier: shown.identifier,
      title: shown.title,
      option: shown.option,
      body: shown.body,
      text: shown.text,
      source_url: shown.sourceUrl,
    };
  });
  return { items, recordKeys };
}

/**
 * The pair's input hash (step 3): SHA-256 of the canonical JSON (keys sorted, no whitespace) of
 * the prompt version, the model, the tier, the tiers file's version, the person, the issue and the
 * items.
 */
export function inputHash(
  pair: Pick<SummaryPair, 'personKey' | 'issueId' | 'tier'>,
  items: readonly SummaryItem[],
  tierSettings: Pick<SummaryTiersFile, 'version'>,
): string {
  const canonical = canonicalJson({
    prompt: SUMMARY_PROMPT_VERSION,
    model: AI_MODEL,
    tier: pair.tier,
    tier_settings_version: tierSettings.version,
    person_key: pair.personKey,
    issue_id: pair.issueId,
    items,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * A person's summary tier from an office type and its level (step 1): tier 1 federal offices and
 * every other state-level office (statewide executives), tier 2 the state legislatures, tier 3
 * county offices (the county types and `trial-judge`), tier 4 every other type.
 */
export function summaryTierOf(officeTypeId: string, level: string | null): SummaryTierNumber {
  if (level === 'federal') return 1;
  if (level === 'state') {
    return officeTypeId === 'state-house' || officeTypeId === 'state-senate' ? 2 : 1;
  }
  if (level === 'county' || officeTypeId === 'trial-judge') return 3;
  return 4;
}
