// The texts, screen, queue and labels of one body for `records-build` (PIPE-records steps 6 to 10
// as the build runs them): only cached texts and stored findings are read, so a voted version
// whose text is not cached waits for the next ingest (`text_missing`), and a unit whose findings
// do not exist yet waits in the labels queue. Nothing here makes a request.
import { gunzipSync } from 'node:zlib';
import type { BMeasureLabel } from '@citizenrun/shared/kinds';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RecordsBodyEntry, ScreenKeywordsFile } from '../lib/data-files-records.ts';
import { assembleLabels, LabelFindingsFileSchema } from './label-collect.ts';
import type { LabelFindingsFile } from './label-collect.ts';
import { labelAEntries, screenEntries } from './label-queue.ts';
import type { LabelAJob, LabelQueueEntry } from './label-queue.ts';
import { byteOrder } from './build-rows.ts';
import type { RecordsMeasureRow, RecordsRollCallRow } from './rows.ts';
import { keywordScreen, modelFlags, screenApplies, screenBlocks, screenUnion } from './screen.ts';
import type { ScreenMeasure } from './screen.ts';
import type { RecallPoolRow } from './audit-draws.ts';
import type { SelectionRow, VersionRow } from './types.ts';
import { appendAll } from '../lib/arrays.ts';

/** Default maximum number of concurrent bucket reads during label assembly. */
export const BUILD_READ_CONCURRENCY = 16;

async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(Math.floor(concurrency), items.length));
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index] as T);
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

/** The bucket reads of one build, each object read once: cached texts and label findings. */
export class BuildReads {
  readonly #bucket: DataBucket;
  readonly #cached = new Map<string, boolean>();
  readonly #cachedPending = new Map<string, Promise<boolean>>();
  readonly #texts = new Map<string, string | null>();
  readonly #textsPending = new Map<string, Promise<string | null>>();
  readonly #findings = new Map<string, LabelFindingsFile | null>();
  readonly #findingsPending = new Map<string, Promise<LabelFindingsFile | null>>();
  /** Findings files that failed their schema, read as absent. */
  invalidFindings = 0;

  constructor(bucket: DataBucket) {
    this.#bucket = bucket;
  }

  /** True when `cache/text/<sha>.txt.gz` exists. */
  async cached(sha: string): Promise<boolean> {
    const known = this.#cached.get(sha);
    if (known !== undefined) return known;
    const inflight = this.#cachedPending.get(sha);
    if (inflight !== undefined) return inflight;
    const promise = (async () => {
      try {
        const found = (await this.#bucket.head(bucketKeys.textCache(sha))) !== null;
        this.#cached.set(sha, found);
        return found;
      } finally {
        this.#cachedPending.delete(sha);
      }
    })();
    this.#cachedPending.set(sha, promise);
    return promise;
  }

  /** The cached text, or null when it is not cached. */
  async text(sha: string): Promise<string | null> {
    if (this.#texts.has(sha)) return this.#texts.get(sha) ?? null;
    const inflight = this.#textsPending.get(sha);
    if (inflight !== undefined) return inflight;
    const promise = (async () => {
      try {
        const bytes = await this.#bucket.getBytes(bucketKeys.textCache(sha));
        const text = bytes === null ? null : gunzipSync(bytes).toString('utf8');
        this.#texts.set(sha, text);
        this.#cached.set(sha, text !== null);
        return text;
      } finally {
        this.#textsPending.delete(sha);
      }
    })();
    this.#textsPending.set(sha, promise);
    return promise;
  }

  /** `labels/findings/<sha>/<pass>.json`, or null when it is absent or fails its schema. */
  async findings(sha: string, pass: 'LA' | 'LB' | 'S'): Promise<LabelFindingsFile | null> {
    const key = `${sha}|${pass}`;
    if (this.#findings.has(key)) return this.#findings.get(key) ?? null;
    const inflight = this.#findingsPending.get(key);
    if (inflight !== undefined) return inflight;
    const promise = (async () => {
      try {
        let found: LabelFindingsFile | null;
        try {
          found = await this.#bucket.getJson(
            bucketKeys.labelFindings(sha, pass),
            LabelFindingsFileSchema,
          );
        } catch (error) {
          if (!(error instanceof BucketJsonError)) throw error;
          this.invalidFindings += 1;
          found = null;
        }
        this.#findings.set(key, found);
        return found;
      } finally {
        this.#findingsPending.delete(key);
      }
    })();
    this.#findingsPending.set(key, promise);
    return promise;
  }
}

/**
 * The text units of a version (PIPE-version-match rule 5): each division's hash when the version
 * was labelled by divisions, else its one text; none for a `title` basis; null when no text was
 * read for it.
 */
export function versionUnits(version: VersionRow): readonly string[] | null {
  if (version.text_basis === 'title') return [];
  if (version.text_basis === null) return null;
  if (version.division_text_sha256.length > 0) return [...version.division_text_sha256];
  return version.text_sha256 === null ? null : [version.text_sha256];
}

function codePoints(text: string): number {
  return Array.from(text).length;
}

/** The text and findings of one stored label unit, for the re-labelling plan. */
export type LabelledText = {
  textSha256: string;
  issueIds: readonly string[];
  familyVersions: Readonly<Record<string, string>>;
};

export type BodyLabelWork = {
  /** The body's assembled labels, `tagged`, before promotion. */
  labels: BMeasureLabel[];
  /** The `label_a` entries of every unit of a voted version with cached text. */
  labelEntries: LabelQueueEntry[];
  /** The `issue_screen` entries of the screen blocks with no findings. */
  screenEntries: LabelQueueEntry[];
  /** Every unit with stored pass A findings. */
  labelled: LabelledText[];
  /** The measures the screen left out (state bodies with the screen on). */
  screenedOut: ReadonlySet<string>;
  recallPool: RecallPoolRow[];
  counts: {
    measures_to_label: number;
    text_missing: number;
    labels_read: number;
    screen_pending: number;
  };
};

type MeasureVersions = {
  measureKey: string;
  /** `lastVoteOn`: the last vote on the version; for a rule 6 or 7 text, its own date (or null). */
  versions: { version: VersionRow; lastVoteOn: string | null }[];
};

/** A rule 6 or 7 measure's text with no voted version: the version its rule labels and its date. */
export type RuleVersion = { readonly version: VersionRow; readonly date: string | null };

/** The voted versions of each measure: the versions the body's roll calls on it are tied to. */
function votedVersions(
  measureKeys: readonly string[],
  rollCalls: readonly RecordsRollCallRow[],
  versionsByKey: ReadonlyMap<string, VersionRow>,
): MeasureVersions[] {
  const last = new Map<string, string>();
  for (const rollCall of rollCalls) {
    if (rollCall.version_key === null) continue;
    const before = last.get(rollCall.version_key);
    if (before === undefined || rollCall.vote_date > before) {
      last.set(rollCall.version_key, rollCall.vote_date);
    }
  }
  const byMeasure = new Map<string, MeasureVersions['versions']>();
  for (const [key, lastVoteOn] of last) {
    const version = versionsByKey.get(key);
    if (version === undefined) continue;
    let list = byMeasure.get(version.measure_key);
    if (list === undefined) {
      list = [];
      byMeasure.set(version.measure_key, list);
    }
    list.push({ version, lastVoteOn });
  }
  for (const list of byMeasure.values()) {
    list.sort((a, b) => byteOrder(a.version.source_key, b.version.source_key));
  }
  return measureKeys.map((measureKey) => ({
    measureKey,
    versions: byMeasure.get(measureKey) ?? [],
  }));
}

/** The newest voted version: the one voted on last, then the greater key. */
function newestVersion(versions: MeasureVersions['versions']): VersionRow | null {
  let best: MeasureVersions['versions'][number] | null = null;
  for (const entry of versions) {
    const on = entry.lastVoteOn ?? '';
    const bestOn = best?.lastVoteOn ?? '';
    if (
      best === null ||
      on > bestOn ||
      (on === bestOn && byteOrder(entry.version.source_key, best.version.source_key) > 0)
    ) {
      best = entry;
    }
  }
  return best?.version ?? null;
}

/**
 * PIPE-issue-screen for a state body with the screen on: keyword hits go on; the rest go to the
 * model in blocks, a block with `S` findings answers, one without is queued and its measures wait;
 * flagged by either goes on, flagged by neither is screened out.
 */
async function runScreen(
  reads: BuildReads,
  measures: readonly ScreenMeasure[],
  keywords: ScreenKeywordsFile | null,
  concurrency: number,
): Promise<{
  toLabel: Set<string>;
  screenedOut: Set<string>;
  blocks: ReturnType<typeof screenBlocks>;
  pending: number;
}> {
  const { flagged, toModel } = keywordScreen(measures, keywords ?? []);
  const toModelSet = new Set(toModel);
  const blocks = screenBlocks(measures.filter((m) => toModelSet.has(m.measureKey)));
  const blockFindings = await mapConcurrent(blocks, concurrency, (block) =>
    reads.findings(block.sha256, 'S'),
  );
  const model = new Map<string, readonly string[]>();
  const answered = new Set<string>(flagged.keys());
  const unanswered: typeof blocks = [];
  for (const [idx, block] of blocks.entries()) {
    const found = blockFindings[idx] ?? null;
    if (found === null) {
      unanswered.push(block);
      continue;
    }
    for (const key of block.items) answered.add(key);
    for (const [key, issues] of modelFlags(found, block.items)) model.set(key, issues);
  }
  const union = screenUnion(
    flagged,
    model,
    measures.map((m) => m.measureKey).filter((key) => answered.has(key)),
  );
  const toLabel = new Set<string>();
  const screenedOut = new Set<string>();
  for (const [key, value] of union) {
    if (value === 'dropped') screenedOut.add(key);
    else toLabel.add(key);
  }
  return {
    toLabel,
    screenedOut,
    blocks: unanswered,
    pending: unanswered.reduce((n, block) => n + block.items.length, 0),
  };
}

/**
 * Steps 6 to 10 for one body whose rule file and fixtures passed: the measures to label (the
 * selected ones, through the screen for a state body with it on), each voted version's units with
 * cached text queued for pass A, the labels of each version whose every unit has pass A findings,
 * and the recall pool.
 */
export async function bodyLabelWork(i: {
  readonly reads: BuildReads;
  readonly entry: RecordsBodyEntry;
  readonly rollCalls: readonly RecordsRollCallRow[];
  readonly selection: readonly SelectionRow[];
  readonly measuresByKey: ReadonlyMap<string, RecordsMeasureRow>;
  readonly versionsByKey: ReadonlyMap<string, VersionRow>;
  /**
   * PIPE-records-select rules 6 and 7: the text each selected measure with no voted version is
   * labelled at; a measure with a voted version keeps its voted versions.
   */
  readonly ruleVersions?: ReadonlyMap<string, RuleVersion>;
  readonly screenKeywords: ScreenKeywordsFile | null;
  readonly familyVersions: ReadonlyMap<string, string>;
  readonly familyCountries: ReadonlyMap<string, string | null>;
  readonly labelBlockChars: number;
  readonly screenBlockChars: number;
  readonly now: Date;
  /** Maximum concurrent bucket reads; defaults to BUILD_READ_CONCURRENCY (16). */
  readonly concurrency?: number;
}): Promise<BodyLabelWork> {
  const { reads, entry } = i;
  const concurrency = Math.max(1, Math.floor(i.concurrency ?? BUILD_READ_CONCURRENCY));
  // A measure with no https source is never sent out, so it is neither labelled nor drawn.
  const selected = i.selection.filter(
    (row) => row.selected && (i.measuresByKey.get(row.measure_key)?.source_url ?? null) !== null,
  );
  // The recall pool draws from contested votes only: a rule 6 or 7 measure is not one.
  const contested = new Set(
    selected
      .filter((row) => !row.lopsided_only && (row.reason ?? 'vote') === 'vote')
      .map((row) => row.measure_key),
  );
  const selectedKeys = selected.map((row) => row.measure_key);
  const voted = votedVersions(selectedKeys, i.rollCalls, i.versionsByKey);
  const votedByMeasure = new Map<string, MeasureVersions['versions']>(
    voted.map((row) => [row.measureKey, row.versions]),
  );
  for (const key of selectedKeys) {
    const rule = i.ruleVersions?.get(key);
    if (rule === undefined || (votedByMeasure.get(key)?.length ?? 0) > 0) continue;
    votedByMeasure.set(key, [{ version: rule.version, lastVoteOn: rule.date }]);
  }

  let toLabel = new Set(selectedKeys);
  let screenedOut = new Set<string>();
  let screenQueued: LabelQueueEntry[] = [];
  let screenPending = 0;
  if (screenApplies(entry)) {
    const builtMeasures = await mapConcurrent(
      selectedKeys,
      concurrency,
      async (key): Promise<ScreenMeasure | null> => {
        const measure = i.measuresByKey.get(key);
        if (measure === undefined) return null;
        const versions = votedByMeasure.get(key) ?? [];
        const abstract =
          measure.summary_source === 'abstract' && measure.summary_sha256 !== null
            ? await reads.text(measure.summary_sha256)
            : null;
        const newest = newestVersion(versions);
        const firstUnit = newest === null ? null : (versionUnits(newest)?.[0] ?? null);
        const text = abstract === null && firstUnit !== null ? await reads.text(firstUnit) : null;
        return {
          measureKey: key,
          body: entry.key,
          identifier: measure.identifier,
          title: measure.title,
          subjects: measure.subjects,
          abstract,
          text,
          lastVoteOn: versions.reduce<string | null>(
            (n, v) =>
              v.lastVoteOn !== null && (n === null || v.lastVoteOn > n) ? v.lastVoteOn : n,
            null,
          ),
        };
      },
    );
    const measures = builtMeasures.filter((m): m is ScreenMeasure => m !== null);
    const screen = await runScreen(reads, measures, i.screenKeywords, concurrency);
    toLabel = screen.toLabel;
    screenedOut = screen.screenedOut;
    screenPending = screen.pending;
    screenQueued = screenEntries(screen.blocks, i.screenBlockChars, i.now);
  }

  const sortedToLabel = [...toLabel].sort(byteOrder);
  const measureWork = await mapConcurrent(sortedToLabel, concurrency, async (measureKey) => {
    const versions = votedByMeasure.get(measureKey) ?? [];
    const localJobs: LabelAJob[] = [];
    const localLabelled: LabelledText[] = [];
    const localLabels: BMeasureLabel[] = [];
    let localTextMissing = 0;
    let measureLabels = 0;
    let unlabelled: VersionRow | null = null;
    for (const { version, lastVoteOn } of versions) {
      const units = versionUnits(version);
      if (units === null) {
        localTextMissing += 1;
        continue;
      }
      if (units.length === 0) continue; // a title basis: no unit to label
      let allCached = true;
      for (const sha of units) {
        if (!(await reads.cached(sha))) allCached = false;
      }
      if (!allCached) {
        localTextMissing += 1;
        continue;
      }
      for (const sha of units) {
        const textChars =
          units.length === 1 && version.text_chars !== null
            ? version.text_chars
            : codePoints((await reads.text(sha)) ?? '');
        localJobs.push({
          body: entry.key,
          versionKey: version.source_key,
          textSha256: sha,
          textChars: Math.max(1, textChars),
          lastVoteOn,
        });
      }
      const passA: LabelFindingsFile[] = [];
      for (const sha of units) {
        const la = await reads.findings(sha, 'LA');
        if (la === null) continue;
        passA.push(la);
        localLabelled.push({
          textSha256: sha,
          issueIds: [...new Set(la.labels.map((label) => label.issue))].sort(byteOrder),
          familyVersions: la.rubric_versions,
        });
      }
      if (passA.length !== units.length || version.text_basis === null) continue; // waiting
      const first = passA[0];
      if (first === undefined) continue;
      const passB: (LabelFindingsFile | null)[] = [];
      for (const sha of units) passB.push(await reads.findings(sha, 'LB'));
      const rows = assembleLabels({
        version: {
          key: version.source_key,
          measureKey,
          textBasis: version.text_basis,
          units: units.length,
          unitsFromSummary: version.units_from_summary,
          codeHalf: version.code_half ?? { mixed: false, quote: null },
        },
        passA,
        passB,
        familyVersions: i.familyVersions,
        familyCountries: i.familyCountries,
        model: first.model,
        checkedAt: first.collected_at,
      });
      appendAll(localLabels, rows);
      measureLabels += rows.length;
      // A pass A that answered (a label or none) and left nothing grounded.
      if (
        rows.length === 0 &&
        passA.every((la) => la.status === 'ok' || la.status === 'no_label')
      ) {
        unlabelled = version;
      }
    }
    return {
      measureKey,
      jobs: localJobs,
      labelled: localLabelled,
      labels: localLabels,
      textMissing: localTextMissing,
      noLabelVersion: measureLabels === 0 ? unlabelled : null,
    };
  });

  const jobs: LabelAJob[] = [];
  const labelled: LabelledText[] = [];
  const labels: BMeasureLabel[] = [];
  const noLabel = new Map<string, VersionRow>();
  let textMissing = 0;
  for (const item of measureWork) {
    appendAll(jobs, item.jobs);
    appendAll(labelled, item.labelled);
    appendAll(labels, item.labels);
    textMissing += item.textMissing;
    if (item.noLabelVersion !== null) noLabel.set(item.measureKey, item.noLabelVersion);
  }

  const recallPool: RecallPoolRow[] = [];
  const poolRow = (
    measureKey: string,
    versionKey: string | null,
    reason: RecallPoolRow['reason'],
  ): void => {
    const measure = i.measuresByKey.get(measureKey);
    if (measure?.source_url === undefined || measure.source_url === null) return;
    recallPool.push({
      body_key: entry.key,
      measure_key: measureKey,
      identifier: measure.identifier,
      title: measure.title,
      version_key: versionKey,
      reason,
      source_url: measure.source_url,
    });
  };
  for (const [measureKey, version] of noLabel) {
    if (contested.has(measureKey)) poolRow(measureKey, version.source_key, 'no_label');
  }
  for (const measureKey of [...screenedOut].sort(byteOrder)) {
    if (!contested.has(measureKey)) continue;
    poolRow(
      measureKey,
      newestVersion(votedByMeasure.get(measureKey) ?? [])?.source_key ?? null,
      'screened_out',
    );
  }

  return {
    labels,
    labelEntries: labelAEntries(jobs, i.labelBlockChars, i.now),
    screenEntries: screenQueued,
    labelled,
    screenedOut,
    recallPool,
    counts: {
      measures_to_label: toLabel.size,
      text_missing: textMissing,
      labels_read: labels.length,
      screen_pending: screenPending,
    },
  };
}
