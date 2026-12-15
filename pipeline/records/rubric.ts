// PIPE-rubric: the families of `data/rubric/<issue id>.yaml` as rows, the label vocabulary and the
// prompt's rubric, and the version rule that decides which measures are labelled again (5.5).
// The phrase scan runs in RubricFileSchema at every load; this module does not repeat it.
import type { LabelVocabulary, RubricForPrompt } from '@citizenrun/ai';
import { BIssueFamilySchema } from '@citizenrun/shared/kinds';
import type { BIssueFamily } from '@citizenrun/shared/kinds';
import { loadIssues } from '../lib/data-files.ts';
import { loadRubricFiles } from '../lib/data-files-records.ts';
import type { RubricFile } from '../lib/data-files-records.ts';
import { dataDir } from '../lib/paths.ts';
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

/** Every family's version by family id (PIPE-rubric step 4). */
export function familyVersionMap(
  files: ReadonlyMap<string, RubricFile>,
): ReadonlyMap<string, string> {
  const versions = new Map<string, string>();
  for (const file of files.values()) {
    for (const family of file.families) versions.set(family.id, family.version);
  }
  return versions;
}

/** Every family's country by family id: its code, or null for a family that takes none. */
export function familyCountryMap(
  files: ReadonlyMap<string, RubricFile>,
): ReadonlyMap<string, string | null> {
  const countries = new Map<string, string | null>();
  for (const file of files.values()) {
    for (const family of file.families) countries.set(family.id, family.country);
  }
  return countries;
}

/**
 * One `issue_families` row per family, issues by id and families by `sort`; `audit_full` and the
 * examples are not loaded (PC12A-11).
 */
export function issueFamilyRows(files: ReadonlyMap<string, RubricFile>): BIssueFamily[] {
  const rows: BIssueFamily[] = [];
  const issues = [...files.values()].sort((a, b) => byCodeUnits(a.issue, b.issue));
  for (const file of issues) {
    const families = [...file.families].sort((a, b) => a.sort - b.sort);
    for (const family of families) {
      rows.push(
        BIssueFamilySchema.parse({
          source_key: family.id,
          issue_id: file.issue,
          topic_name: family.topic_name,
          issue_topic_name: file.topic_name,
          effect_phrase: family.effect_phrase,
          reverse_phrase: family.reverse_phrase,
          outcome_name: family.outcome_name,
          exclusions: [...family.exclusions],
          country: family.country,
          sort: family.sort,
          version: family.version,
          topic_name_es: family.topic_name_es,
          issue_topic_name_es: file.topic_name_es,
          effect_phrase_es: family.effect_phrase_es,
          reverse_phrase_es: family.reverse_phrase_es,
          outcome_name_es: family.outcome_name_es,
        }),
      );
    }
  }
  return rows;
}

/** The issue ids, in the order given, with no rubric file or a file with no family (D-784). */
export function rubricMissingIssues(
  issueIds: readonly string[],
  files: ReadonlyMap<string, RubricFile>,
): string[] {
  return issueIds.filter((issue) => (files.get(issue)?.families.length ?? 0) === 0);
}

/** The rubric gate's inputs: the issue ids of data/issues.yaml in `sort` order and the rubric files. */
export type RubricGateInputs = {
  readonly issueIds: readonly string[];
  readonly files: ReadonlyMap<string, RubricFile>;
};

/** Reads the rubric gate's inputs as the label block's loaders read them. */
export async function loadRubricGateInputs(dir: string = dataDir()): Promise<RubricGateInputs> {
  const issues = [...(await loadIssues(dir))].sort((a, b) => a.sort - b.sort);
  return { issueIds: issues.map((issue) => issue.id), files: await loadRubricFiles(dir) };
}
