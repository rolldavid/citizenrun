// PIPE-rubric: the families of `data/rubric/<issue id>.yaml` as rows, the label vocabulary and the
// prompt's rubric, and the version rule that decides which measures are labelled again (5.5).
// The phrase scan runs in RubricFileSchema at every load; this module does not repeat it.
import type { LabelVocabulary, RubricForPrompt } from '@citizenrun/ai';
import type { RubricFile } from '../lib/data-files-records.ts';
import type { LabelQueueEntry } from './label-queue-entry.ts';

export type RubricFamily = {
  readonly issueId: string;
  readonly issueTopicName: string;
  readonly familyId: string;
  readonly topicName: string;
  readonly effectPhrase: string;
  readonly reversePhrase: string;
  readonly outcomeName: string;
  readonly exclusions: readonly string[];
  readonly country: string | null;
  readonly auditFull: boolean;
  readonly sort: number;
  readonly version: string;
  readonly examples: {
    readonly counted: readonly string[];
    readonly notCounted: readonly string[];
  };
};

/** The families spike 22 needs (D-415 row 7); each must exist in the committed rubric. */
export const SPIKE_REQUIRED_FAMILIES: readonly string[] = [
  'defund-israel.military-aid-israel',
  'defund-israel.anti-boycott-laws',
  'medicare-for-all.single-payer',
  'medicare-for-all.public-option',
  'medicare-for-all.premium-help',
  'foreign-wars.remove-forces-iran',
  'foreign-wars.remove-forces-venezuela',
  'climate.emission-limits',
  'rent-housing.limit-rent-increases',
  'rent-housing.allow-more-homes',
];

function byCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** One row per family: issues in `issueOrder` (the order of data/issues.yaml), then family id. */
export function rubricFamilies(
  files: ReadonlyMap<string, RubricFile>,
  issueOrder: readonly string[],
): readonly RubricFamily[] {
  const place = new Map(issueOrder.map((issue, i) => [issue, i]));
  for (const issue of files.keys()) {
    if (!place.has(issue)) {
      throw new RangeError('a rubric file names an issue outside the issue order');
    }
  }
  const rows: RubricFamily[] = [];
  for (const file of files.values()) {
    for (const family of file.families) {
      rows.push({
        issueId: file.issue,
        issueTopicName: file.topic_name,
        familyId: family.id,
        topicName: family.topic_name,
        effectPhrase: family.effect_phrase,
        reversePhrase: family.reverse_phrase,
        outcomeName: family.outcome_name,
        exclusions: [...family.exclusions],
        country: family.country,
        auditFull: family.audit_full,
        sort: family.sort,
        version: family.version,
        examples: {
          counted: [...family.examples.counted],
          notCounted: [...family.examples.not_counted],
        },
      });
    }
  }
  return rows.sort(
    (a, b) =>
      (place.get(a.issueId) ?? 0) - (place.get(b.issueId) ?? 0) ||
      byCodeUnits(a.familyId, b.familyId),
  );
}

function distinct<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/** The ids a label may name, in the families' order, and each family's rubric version. */
export function labelVocabulary(
  families: readonly RubricFamily[],
): LabelVocabulary & { rubricVersions: Readonly<Record<string, string>> } {
  return {
    issues: distinct(families.map((family) => family.issueId)),
    families: families.map((family) => family.familyId),
    countries: distinct(
      families.flatMap((family) => (family.country === null ? [] : [family.country])),
    ),
    rubricVersions: Object.fromEntries(families.map((family) => [family.familyId, family.version])),
  };
}

/** The rubric as the label block reads it: issues in the families' order, each with its families. */
export function rubricForPrompt(families: readonly RubricFamily[]): RubricForPrompt {
  const issues: {
    id: string;
    topicName: string;
    families: RubricForPrompt['issues'][number]['families'][number][];
  }[] = [];
  for (const family of families) {
    let issue = issues.find((entry) => entry.id === family.issueId);
    if (issue === undefined) {
      issue = { id: family.issueId, topicName: family.issueTopicName, families: [] };
      issues.push(issue);
    }
    issue.families.push({
      id: family.familyId,
      topicName: family.topicName,
      effectPhrase: family.effectPhrase,
      reversePhrase: family.reversePhrase,
      outcomeName: family.outcomeName,
      exclusions: family.exclusions,
      country: family.country,
      counted: family.examples.counted,
      notCounted: family.examples.notCounted,
    });
  }
  return { issues };
}

export type RubricChange = {
  readonly familyId: string;
  readonly issueId: string;
  readonly change: 'added' | 'removed' | 'changed';
  readonly versionRaised: boolean;
};

function versionParts(version: string): [number, number] {
  const match = /^(\d{4})\.([1-9]\d*)$/.exec(version);
  if (match === null) {
    throw new RangeError('not a rubric version YYYY.n');
  }
  return [Number(match[1]), Number(match[2])];
}

/** True when `next` is a greater `YYYY.n` than `previous`, compared numerically. */
function versionGreater(next: string, previous: string): boolean {
  const [nextYear, nextN] = versionParts(next);
  const [prevYear, prevN] = versionParts(previous);
  return nextYear > prevYear || (nextYear === prevYear && nextN > prevN);
}

function withoutVersion(family: RubricFamily): string {
  return JSON.stringify({ ...family, version: null });
}

/** The families added, removed or changed (any field but `version`) between two rubrics, by id. */
export function rubricChanges(
  previous: readonly RubricFamily[],
  next: readonly RubricFamily[],
): readonly RubricChange[] {
  const before = new Map(previous.map((family) => [family.familyId, family]));
  const after = new Map(next.map((family) => [family.familyId, family]));
  const changes: RubricChange[] = [];
  for (const family of next) {
    const old = before.get(family.familyId);
    if (old === undefined) {
      changes.push({
        familyId: family.familyId,
        issueId: family.issueId,
        change: 'added',
        versionRaised: false,
      });
    } else if (withoutVersion(old) !== withoutVersion(family)) {
      changes.push({
        familyId: family.familyId,
        issueId: family.issueId,
        change: 'changed',
        versionRaised: versionGreater(family.version, old.version),
      });
    }
  }
  for (const family of previous) {
    if (!after.has(family.familyId)) {
      changes.push({
        familyId: family.familyId,
        issueId: family.issueId,
        change: 'removed',
        versionRaised: false,
      });
    }
  }
  return changes.sort((a, b) => byCodeUnits(a.familyId, b.familyId));
}

/** The ids of changed families whose version did not rise; a pipeline check fails on any. */
export function missingVersionBumps(changes: readonly RubricChange[]): readonly string[] {
  return changes
    .filter((change) => change.change === 'changed' && !change.versionRaised)
    .map((change) => change.familyId);
}

/**
 * One pass-A entry for each tagged text whose issues include an issue of a change, and none for
 * any other: a rubric edit re-labels only measures tagged to that family's issue (5.5).
 */
export function relabelEntries(
  changes: readonly RubricChange[],
  tagged: readonly {
    versionKey: string;
    textSha256: string;
    body: string;
    lastVoteOn: string | null;
    issues: readonly string[];
    estInputTokens: number;
  }[],
  now: string,
): readonly LabelQueueEntry[] {
  const changed = new Set(changes.map((change) => change.issueId));
  return tagged
    .filter((text) => text.issues.some((issue) => changed.has(issue)))
    .map((text) => ({
      kind: 'label_a',
      text_sha256: text.textSha256,
      body: text.body,
      version_key: text.versionKey,
      items: null,
      page_url: null,
      last_vote_on: text.lastVoteOn,
      est_input_tokens: text.estInputTokens,
      attempt: 1,
      enqueued_at: now,
    }));
}
