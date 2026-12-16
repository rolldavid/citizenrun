// The issue steps of `records-build`: the inputs of PIPE-records-select rules 6 and 7 and
// each body's selection with them joined (with the text each rule-selected measure is labelled
// at), the executive orders' `label_a` entries, the executive action labels assembled from the
// stored findings and the rule file (PIPE-ai-label 5.4 for an executive document;
// DATA-records-executive-action-issues), and the read-only plan of the labels queue. The orders'
// texts are read by `records-executive` (fetchExecutiveDocumentTexts) and kept by URL under
// `pipeline-state/records/executive-texts/`; the build reads them and fetches nothing. No row made
// here holds a direction (R2), and the model never sees a sponsor (INV-72).
import { join } from 'node:path';
import {
  EXTRACTION_MAX_TOKENS,
  LABEL_CACHE,
  SCREEN_ISSUE_LINES,
  SCREEN_MAX_TOKENS,
  TAG_ONLY_MAX_TOKENS,
  estimateTokens,
  labelFixedBlock,
  labelReservationMicroUsd,
  ownWordsFixedBlock,
  screenFixedBlock,
  tagOnlyFixedBlock,
} from '@citizenrun/ai';
import { SafeUrlSchema } from '@citizenrun/shared';
import type { BExecutiveActionLabel } from '@citizenrun/shared';
import { parseBodyKey } from '@citizenrun/shared/record';
import { z } from 'zod';
import { loadIssues } from '../lib/data-files.ts';
import type { ExecutiveActionIssuesFile } from '../lib/data-files.ts';
import { loadRecordsFiles, loadRubricFiles } from '../lib/data-files-records.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import { StageOutputMismatchError, StageOutputMissingError } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { BuildReads, LabelledText, RuleVersion } from './build-labels.ts';
import type { ScopeExecutive } from './bundle-rows.ts';
import { latestExecutiveOutput } from './executive-io.ts';
import {
  assembleExecutiveLabels,
  executiveDocumentEntries,
  fetchExecutiveTexts,
  isLabelledDocument,
  ruleLabels,
} from './executive-labels.ts';
import type { ExecutiveText, ExecutiveTextCounts } from './executive-labels.ts';
import { writeRecordsState } from './io.ts';
import {
  TIER_RANK,
  isMinutesKind,
  labelMaxTokens,
  labelQueueBodies,
  readLabelQueue,
} from './label-queue.ts';
import type { LabelKind, LabelQueueEntry, TierRank } from './label-queue.ts';
import { loadOwnWordsOfficeLevels } from './own-words.ts';
import type { PeopleFacts } from './own-words-people.ts';
import { rubricFamilies, rubricForPrompt } from './rubric.ts';
import { labelVersionOf, selectByRules } from './select.ts';
import { currentMembersOf, executiveMeasures } from './select-sponsored.ts';
import type { ExecutiveMeasureSelection, SponsoredSelection } from './select-sponsored.ts';
import type { SelectionRow, VersionRow } from './types.ts';

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

// --- the inputs of rules 6 and 7 (PIPE-records-select) ------------------------------------------

/** What rules 6 and 7 read at build time, for every body of the scope. */
export type SelectionInputs = {
  /** Rule 6: each unvoted measure of the ingest whose primary sponsor is a current member. */
  readonly sponsored: readonly SponsoredSelection[];
  /** Rule 7: every measure key of the scope's copied executive output. */
  readonly executive: readonly ExecutiveMeasureSelection[];
  /** A measure's body as the ingest gives it; null when it gives none. */
  readonly bodyOfMeasure: (measureKey: string) => string | null;
  /** The latest date an executive action names each measure on: the date its text is queued with. */
  readonly executiveDates: ReadonlyMap<string, string>;
  /** Rule 7 measures of a local body: left to PIPE-records-legistar's `tag_only` flow. */
  readonly executiveLocal: number;
  /** Rule 7 measures whose body is none of the scope's (or that the ingest does not have). */
  readonly executiveUnplaced: number;
};

/**
 * Rules 6 and 7's inputs for one scope: the executive output's measures, the current members of
 * the scope's chambers (the newest published full bundle's officeholders) and the ingest's
 * sponsors. The ingest keeps an unvoted measure only when rule 6 or 7 selected it (introduced in
 * the window, or named by an executive action), so a measure of the ingest output with no roll
 * call whose primary sponsor still holds a seat of a chamber of the scope is selected by rule 6,
 * its body the sponsor's (the first in person-key byte order when there are several).
 */
export function selectionInputs(i: {
  readonly scope: string;
  /** The scope's Congress and state chambers, in `sort` order. */
  readonly bodies: readonly RecordsBodyEntry[];
  /** The scope's local bodies (rule 7 matters go to their own flow). */
  readonly localBodies: readonly Pick<RecordsBodyEntry, 'key'>[];
  readonly people: Pick<PeopleFacts, 'currentOffices'>;
  readonly ingest: {
    readonly rollCalls: readonly { readonly measure_key: string | null }[];
    readonly measures: readonly { readonly source_key: string; readonly body_key: string | null }[];
    readonly sponsors: readonly {
      readonly measure_key: string;
      readonly person_key: string;
      readonly role: 'primary' | 'co';
    }[];
  };
  readonly executive: Pick<ScopeExecutive, 'rows'> | null;
}): SelectionInputs {
  const currentMembers = currentMembersOf(i.people, i.bodies);
  const voted = new Set<string>();
  for (const row of i.ingest.rollCalls) if (row.measure_key !== null) voted.add(row.measure_key);
  const primaries = new Map<string, string[]>();
  for (const sponsor of i.ingest.sponsors) {
    if (sponsor.role !== 'primary') continue;
    const list = primaries.get(sponsor.measure_key) ?? [];
    list.push(sponsor.person_key);
    primaries.set(sponsor.measure_key, list);
  }
  const bodyOf = new Map(i.ingest.measures.map((row) => [row.source_key, row.body_key]));
  const sponsored: SponsoredSelection[] = [];
  for (const measureKey of [...bodyOf.keys()].sort(byteOrder)) {
    if (voted.has(measureKey)) continue;
    const sponsor = [...(primaries.get(measureKey) ?? [])]
      .sort(byteOrder)
      .find((person) => currentMembers.has(person));
    const bodyKey = sponsor === undefined ? undefined : currentMembers.get(sponsor);
    if (bodyKey !== undefined) sponsored.push({ measureKey, bodyKey, reason: 'sponsorship' });
  }
  const executive = i.executive === null ? [] : executiveMeasures(i.executive, i.scope);
  const executiveDates = new Map<string, string>();
  for (const row of i.executive?.rows ?? []) {
    if (row.measure_key === null) continue;
    const before = executiveDates.get(row.measure_key);
    if (before === undefined || row.action_date > before) {
      executiveDates.set(row.measure_key, row.action_date);
    }
  }
  const chambers = new Set(i.bodies.map((body) => body.key));
  const local = new Set(i.localBodies.map((body) => body.key));
  let executiveLocal = 0;
  let executiveUnplaced = 0;
  for (const entry of executive) {
    const body = bodyOf.get(entry.measureKey) ?? null;
    if (body !== null && chambers.has(body)) continue;
    if (body !== null && local.has(body)) executiveLocal += 1;
    else executiveUnplaced += 1;
  }
  return {
    sponsored,
    executive,
    bodyOfMeasure: (key) => bodyOf.get(key) ?? null,
    executiveDates,
    executiveLocal,
    executiveUnplaced,
  };
}

/** One body's selection with rules 6 and 7 joined, and the texts the rule-selected measures take. */
export type BodySelection = {
  /** Rules 1 to 5's rows, then the rows rules 6 and 7 add or select, by measure key. */
  readonly rows: SelectionRow[];
  /** Each rule 6 or 7 measure's text: the newest (or the enrolled) version (PIPE-version-match rule 4). */
  readonly ruleVersions: Map<string, RuleVersion>;
  readonly counts: {
    readonly selected_sponsorship: number;
    readonly selected_executive: number;
    /** A rule 6 or 7 measure whose ingest has no version: nothing to label yet. */
    readonly rule_no_version: number;
  };
};

/**
 * Rules 6 and 7 after rules 1 to 5 for one chamber (selectByRules): a measure keeps the first rule
 * that selected it. Each measure a rule 6 or 7 row selects is labelled at labelVersionOf's text,
 * dated by its latest executive action, else by the version's own date.
 */
export function bodySelection(i: {
  readonly entry: Pick<RecordsBodyEntry, 'key' | 'tier' | 'screen'>;
  readonly voted: readonly SelectionRow[];
  readonly inputs: SelectionInputs;
  readonly versions: readonly VersionRow[];
}): BodySelection {
  const { entry, inputs } = i;
  const ruled = selectByRules({
    bodies: [entry],
    voted: i.voted,
    sponsored: inputs.sponsored.filter((row) => row.bodyKey === entry.key),
    executive: inputs.executive.filter((row) => inputs.bodyOfMeasure(row.measureKey) === entry.key),
    bodyOfMeasure: inputs.bodyOfMeasure,
  });
  const byMeasure = new Map<string, VersionRow[]>();
  for (const version of i.versions) {
    const list = byMeasure.get(version.measure_key) ?? [];
    list.push(version);
    byMeasure.set(version.measure_key, list);
  }
  const ruleVersions = new Map<string, RuleVersion>();
  const counts = { selected_sponsorship: 0, selected_executive: 0, rule_no_version: 0 };
  for (const selected of ruled.selected) {
    if (selected.versionHint === 'voted') continue;
    if (selected.reason === 'sponsorship') counts.selected_sponsorship += 1;
    else counts.selected_executive += 1;
    const own = byMeasure.get(selected.measureKey) ?? [];
    const key = labelVersionOf(own, selected.measureKey, selected.versionHint);
    const version = key === null ? undefined : own.find((row) => row.source_key === key);
    if (version === undefined) {
      counts.rule_no_version += 1;
      continue;
    }
    ruleVersions.set(selected.measureKey, {
      version,
      date: inputs.executiveDates.get(selected.measureKey) ?? version.version_date,
    });
  }
  return { rows: ruled.rows, ruleVersions, counts };
}

// --- the executive orders' texts (PIPE-ai-label 5.3 for an executive document) -------------------

/** One stored executive document text, by the URL it was read from. */
export const ExecutiveTextRowSchema = z.strictObject({
  url: SafeUrlSchema,
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  chars: z.int().min(1),
  basis: z.enum(['text', 'capped']),
});

/** `pipeline-state/records/executive-texts/<scope>.ndjson.gz`: the scope's executive texts by URL. */
export function executiveTextsKey(scope: string): string {
  if (!/^(US|[A-Z]{2})$/.test(scope)) throw new RangeError('not a scope code');
  return `pipeline-state/records/executive-texts/${scope.toLowerCase()}.ndjson.gz`;
}

/** The scope's stored executive texts by URL; empty when none were read yet. */
export async function readExecutiveTexts(
  ctx: Pick<RunContext, 'bucket'>,
  scope: string,
): Promise<Map<string, ExecutiveText>> {
  const out = new Map<string, ExecutiveText>();
  const found = await ctx.bucket.getStream(executiveTextsKey(scope));
  if (found === null) return out;
  for await (const row of readNdjsonGz(found.body, ExecutiveTextRowSchema)) out.set(row.url, row);
  return out;
}

export type ExecutiveTextsRun = ExecutiveTextCounts & {
  /** The executive orders of the scope's newest complete executive output with a document URL. */
  orders: number;
};

/**
 * The text step of `records-executive` for one scope: every executive order of the scope's newest
 * complete executive output with a document URL not read before is read through the run's fetcher
 * and the text cache (fetchExecutiveTexts), and the scope's texts by URL are written back when one
 * was added. A scope with no readable output, or none with an order, reads and writes nothing.
 */
export async function fetchExecutiveDocumentTexts(
  ctx: RunContext,
  scope: string,
  labelBlockChars: number,
): Promise<ExecutiveTextsRun> {
  const none: ExecutiveTextsRun = {
    orders: 0,
    fetched: 0,
    known: 0,
    refused: 0,
    unavailable: 0,
    empty: 0,
  };
  let latest;
  try {
    latest = await latestExecutiveOutput(ctx, scope);
  } catch (error) {
    if (error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError) {
      ctx.log.warn('records.executive_output_unreadable', { scope });
      return none;
    }
    throw error;
  }
  const orders = (latest?.rows ?? []).filter(isLabelledDocument);
  if (orders.length === 0) return none;
  const known = await readExecutiveTexts(ctx, scope);
  const { texts, counts } = await fetchExecutiveTexts(ctx, orders, {
    fixedBlockChars: labelBlockChars,
    known,
  });
  if (counts.fetched > 0) {
    const merged = new Map(known);
    for (const text of texts.values()) merged.set(text.url, text);
    await writeRecordsState(
      ctx,
      executiveTextsKey(scope),
      [...merged.values()].sort((a, b) => byteOrder(a.url, b.url)),
      ExecutiveTextRowSchema,
    );
  }
  const run = { orders: orders.length, ...counts };
  ctx.log.info('records.executive_texts', { scope, ...run });
  return run;
}

// --- the executive orders' queue entries ---------------------------------------------------------

export type ExecutiveDocuments = {
  /** One `label_a` entry per distinct text, with the tier of the scope's executive. */
  readonly entries: LabelQueueEntry[];
  /** Each executive order with a stored text, by action key. */
  readonly texts: ReadonlyMap<string, ExecutiveText>;
  readonly counts: { readonly orders: number; readonly text_missing: number };
};

/** The executive's tier (PIPE-ai-label 5.2): the President's documents 0, a governor's 1. */
export function executiveTier(scope: string): TierRank {
  return scope === 'US' ? TIER_RANK.federal : TIER_RANK.statewide;
}

/**
 * The scope's executive orders for pass A: each order of the copied executive output whose text
 * `records-executive` stored, one entry per text (executiveDocumentEntries), carrying the
 * executive's tier since the entry has no body. An order with no stored text waits for the next
 * `records-executive` (`text_missing`).
 */
export async function enqueueExecutiveDocuments(
  ctx: Pick<RunContext, 'bucket' | 'now'>,
  scope: string,
  executive: Pick<ScopeExecutive, 'rows'> | null,
  labelBlockChars: number,
): Promise<ExecutiveDocuments> {
  const orders = (executive?.rows ?? []).filter(isLabelledDocument);
  if (orders.length === 0) {
    return { entries: [], texts: new Map(), counts: { orders: 0, text_missing: 0 } };
  }
  const stored = await readExecutiveTexts(ctx, scope);
  const texts = new Map<string, ExecutiveText>();
  let textMissing = 0;
  for (const order of orders) {
    const text = order.document_url === null ? undefined : stored.get(order.document_url);
    if (text === undefined) textMissing += 1;
    else texts.set(order.key, text);
  }
  const tier = executiveTier(scope);
  const entries = executiveDocumentEntries(orders, texts, labelBlockChars, ctx.now).map(
    (entry) => ({ ...entry, tier }),
  );
  return { entries, texts, counts: { orders: orders.length, text_missing: textMissing } };
}

// --- the executive action labels -----------------------------------------------------------------

export type ExecutiveLabelWork = {
  /** The scope part's `executive_action_labels` rows, by source key. */
  readonly labels: BExecutiveActionLabel[];
  /** Each order text with pass A findings, for the re-labelling plan. */
  readonly labelled: LabelledText[];
  readonly counts: {
    two_pass: number;
    tag_only: number;
    rule: number;
    /** An order whose text has no pass A findings yet. */
    pass_a_pending: number;
    /** An order whose pass A gave a label and whose pass B has not answered. */
    pass_b_pending: number;
    /** A label whose family is no longer in the rubric: left out until it is labelled again. */
    family_retired: number;
  };
};

/**
 * The scope's executive action labels: each executive order's labels from its text's stored
 * findings (assembleExecutiveLabels, with the family versions pass A was sent with), once pass B
 * has answered whenever pass A gave a label, so a label never stands as `tag_only` only because its
 * confirmation is still queued; then the `rule` labels of the rule file. A family the rubric no
 * longer has is left out. Nothing is read but findings; no row holds a direction (R2).
 */
export async function assembleExecutiveActionLabels(i: {
  readonly reads: Pick<BuildReads, 'findings'>;
  readonly executive: Pick<ScopeExecutive, 'rows'> | null;
  readonly texts: ReadonlyMap<string, ExecutiveText>;
  readonly ruleFile: ExecutiveActionIssuesFile | null;
  /** The rubric's family ids to their versions now. */
  readonly familyVersions: ReadonlyMap<string, string>;
}): Promise<ExecutiveLabelWork> {
  const rows = i.executive?.rows ?? [];
  const counts = {
    two_pass: 0,
    tag_only: 0,
    rule: 0,
    pass_a_pending: 0,
    pass_b_pending: 0,
    family_retired: 0,
  };
  const labels = new Map<string, BExecutiveActionLabel>();
  const labelled = new Map<string, LabelledText>();
  const orders = rows.filter(isLabelledDocument).sort((a, b) => byteOrder(a.key, b.key));
  for (const order of orders) {
    const text = i.texts.get(order.key);
    if (text === undefined) continue;
    const passA = await i.reads.findings(text.sha256, 'LA');
    if (passA === null) {
      counts.pass_a_pending += 1;
      continue;
    }
    labelled.set(text.sha256, {
      textSha256: text.sha256,
      issueIds: [...new Set(passA.labels.map((label) => label.issue))].sort(byteOrder),
      familyVersions: passA.rubric_versions,
    });
    const passB = await i.reads.findings(text.sha256, 'LB');
    if (passA.status === 'ok' && passA.labels.length > 0 && passB === null) {
      counts.pass_b_pending += 1;
      continue;
    }
    for (const label of assembleExecutiveLabels({
      actionKey: order.key,
      passA,
      passB,
      familyVersions: new Map(Object.entries(passA.rubric_versions)),
    })) {
      if (label.family_id !== null && !i.familyVersions.has(label.family_id)) {
        counts.family_retired += 1;
        continue;
      }
      labels.set(label.source_key, label);
      counts[label.method === 'two_pass' ? 'two_pass' : 'tag_only'] += 1;
    }
  }
  for (const label of ruleLabels(rows, i.ruleFile)) {
    labels.set(label.source_key, label);
    counts.rule += 1;
  }
  return {
    labels: [...labels.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    labelled: [...labelled.values()],
    counts,
  };
}

// --- the labels plan (`records-build --labels-plan`) ---------------------------------------------

/** The tier names of PIPE-ai-label 5.2, by rank; `unknown` after them. */
const TIER_NAMES: readonly string[] = Object.entries(TIER_RANK)
  .sort(([, a], [, b]) => a - b)
  .map(([name]) => name);
const UNKNOWN_TIER = 'unknown';
/** The kinds in the order the queue serves them (PIPE-ai-label 5.2): pass B first. */
const PLAN_KIND_ORDER: readonly LabelKind[] = [
  'label_b',
  'label_a',
  'issue_screen',
  'own_words',
  'tag_only',
];

export type LabelsPlanLine = {
  readonly kind: LabelKind;
  readonly tier: string;
  readonly entries: number;
  /** What `ai-submit --kind label` would reserve for them at the batch price, in micro-dollars. */
  readonly reservedMicroUsd: number;
};

export type LabelsPlan = {
  /** By kind in the queue's order, then tier rank; only the pairs the queue holds. */
  readonly lines: LabelsPlanLine[];
  readonly entries: number;
  readonly reservedMicroUsd: number;
};

/** What the plan reads besides the queue: each body's tier and each kind's fixed block. */
export type LabelsPlanInputs = {
  readonly bodyTiers: ReadonlyMap<string, TierRank>;
  /** The estimated tokens of each kind's fixed block, as the label source sends it. */
  readonly fixedTokens: Readonly<Record<LabelKind, number>>;
};

function maxTokensOf(entry: LabelQueueEntry): number {
  switch (entry.kind) {
    case 'label_a':
    case 'label_b':
      return labelMaxTokens(entry);
    case 'issue_screen':
      return SCREEN_MAX_TOKENS;
    case 'own_words':
      return EXTRACTION_MAX_TOKENS;
    case 'tag_only':
      return TAG_ONLY_MAX_TOKENS;
    case 'minutes_a':
    case 'minutes_b':
      // Never planned here: the minutes passes are on the `minutes` line (D-942 O-Q).
      return 0;
  }
}

/** Whether a kind's fixed block is sent as a cached system block (the label source's choice). */
function cacheOn(kind: LabelKind): boolean {
  if (kind === 'own_words') return true;
  return (kind === 'label_a' || kind === 'label_b') && LABEL_CACHE === true;
}

function tierOf(entry: LabelQueueEntry, tiers: ReadonlyMap<string, TierRank>): string {
  let rank: number | undefined;
  if (entry.body === null) {
    rank = entry.tier;
  } else {
    rank = tiers.get(entry.body);
    if (rank === undefined) {
      const chamber = parseBodyKey(entry.body);
      if (chamber !== null) {
        rank = chamber.scope === 'US' ? TIER_RANK.federal : TIER_RANK.state_legislature;
      } else if (entry.body.startsWith('legistar:')) {
        rank = TIER_RANK.local;
      }
    }
  }
  return rank === undefined ? UNKNOWN_TIER : (TIER_NAMES[rank] ?? UNKNOWN_TIER);
}

/**
 * The plan of the labels queue: its entries counted by kind and tier (an entry with a body takes
 * the body's tier, one with none its own), and what each group would reserve at the batch price
 * (labelReservationMicroUsd over the entry's estimate, its kind's fixed block and output cap, and
 * the prompt cache as the label source sets it). Pure; it reserves nothing.
 */
export function planLabels(
  entries: readonly LabelQueueEntry[],
  inputs: LabelsPlanInputs,
): LabelsPlan {
  const groups = new Map<string, { kind: LabelKind; tier: string; n: number; micro: number }>();
  let micro = 0;
  for (const entry of entries) {
    // The minutes passes reserve on the `minutes` line, not on `labels` (D-942 O-Q).
    if (isMinutesKind(entry.kind)) continue;
    const tier = tierOf(entry, inputs.bodyTiers);
    const fixed = Math.min(inputs.fixedTokens[entry.kind], entry.est_input_tokens);
    const reserved = labelReservationMicroUsd({
      fixedTokens: fixed,
      variableTokens: Math.max(0, entry.est_input_tokens - fixed),
      maxTokens: maxTokensOf(entry),
      cacheOn: cacheOn(entry.kind),
    });
    const key = `${entry.kind}|${tier}`;
    const group = groups.get(key) ?? { kind: entry.kind, tier, n: 0, micro: 0 };
    group.n += 1;
    group.micro += reserved;
    groups.set(key, group);
    micro += reserved;
  }
  const tierRank = (tier: string): number => {
    const at = TIER_NAMES.indexOf(tier);
    return at === -1 ? TIER_NAMES.length : at;
  };
  const lines = [...groups.values()]
    .sort(
      (a, b) =>
        PLAN_KIND_ORDER.indexOf(a.kind) - PLAN_KIND_ORDER.indexOf(b.kind) ||
        tierRank(a.tier) - tierRank(b.tier),
    )
    .map((group) => ({
      kind: group.kind,
      tier: group.tier,
      entries: group.n,
      reservedMicroUsd: group.micro,
    }));
  return { lines, entries: entries.length, reservedMicroUsd: micro };
}

/** Each kind's fixed block in estimated tokens, from the block's length in characters. */
export function fixedTokensOf(
  blockChars: Readonly<Record<LabelKind, number>>,
): Record<LabelKind, number> {
  return {
    label_a: estimateTokens(blockChars.label_a),
    label_b: estimateTokens(blockChars.label_b),
    issue_screen: estimateTokens(blockChars.issue_screen),
    own_words: estimateTokens(blockChars.own_words),
    tag_only: estimateTokens(blockChars.tag_only),
  };
}

/**
 * The plan's inputs from the repository: each body's tier (`bodies.yaml` and the office types'
 * levels) and each kind's fixed block as the records label source builds it.
 */
export async function repositoryPlanInputs(root: string = repoRoot()): Promise<LabelsPlanInputs> {
  const dir = join(root, 'data');
  const issues = [...(await loadIssues(dir))].sort((a, b) => a.sort - b.sort);
  const families = rubricFamilies(
    await loadRubricFiles(dir),
    issues.map((issue) => issue.id),
  );
  const labelChars = labelFixedBlock(rubricForPrompt(families)).length;
  const bodies = loadRecordsFiles(root).bodies ?? [];
  return {
    bodyTiers: labelQueueBodies(bodies, await loadOwnWordsOfficeLevels(dir)).tier,
    fixedTokens: fixedTokensOf({
      label_a: labelChars,
      label_b: labelChars,
      issue_screen: screenFixedBlock().length,
      own_words: ownWordsFixedBlock(issues.map((issue) => ({ id: issue.id, name: issue.name })))
        .length,
      tag_only: tagOnlyFixedBlock(SCREEN_ISSUE_LINES).length,
    }),
  };
}

/** The labels queue's plan, read-only: the queue as stored, planned by planLabels. */
export async function labelsPlan(
  ctx: Pick<RunContext, 'bucket'>,
  inputs: LabelsPlanInputs,
): Promise<LabelsPlan> {
  return planLabels(await readLabelQueue(ctx.bucket), inputs);
}

/** The plan as printed lines: one per kind and tier, then the total; dollars to the cent. */
export function labelsPlanLines(plan: LabelsPlan): string[] {
  const usd = (micro: number): string => (micro / 1_000_000).toFixed(2);
  return [
    ...plan.lines.map(
      (line) =>
        `kind=${line.kind} tier=${line.tier} entries=${String(line.entries)} reserved_usd=${usd(line.reservedMicroUsd)}`,
    ),
    `total entries=${String(plan.entries)} reserved_usd=${usd(plan.reservedMicroUsd)}`,
  ];
}
