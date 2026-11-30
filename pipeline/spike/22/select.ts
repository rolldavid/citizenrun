// `spike-labels --part select` (PIPE-spike-labels step 2 and step 3's keyword half): the listed
// versions' texts, prepared and stored exactly as a request sends them, the roll-call facts of
// every listed measure, the keyword screen, and the plan with its two halves. Runs without the key.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { measureKeyDisplay } from '@citizenrun/ai';
import {
  parseMeasureKey,
  parseMeasureVersionKey,
  parseRollCallKey,
  textVersionCode,
} from '@citizenrun/shared/record';
import type { CongressMeasureType } from '@citizenrun/shared/record';
import { z } from 'zod';
import { storeText } from '../../crawlers/text-store.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import { loadMotionRules, loadScreenKeywords } from '../../lib/data-files-records.ts';
import type { ScreenKeywordsFile } from '../../lib/data-files-records.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import { compileMotionRules } from '../../records/motion-rules.ts';
import type { CompiledMotionRules } from '../../records/motion-rules.ts';
import { congressRollCallFacts, stateRollCallFacts } from '../../records/select.ts';
import type { RollCallFacts } from '../../records/select.ts';
import { congressLabelText, stateLabelText } from '../../records/versions.ts';
import type { LabelText } from '../../records/versions.ts';
import { loadBillStatuses } from '../../sources/govinfo.ts';
import type { BillStatus } from '../../sources/govinfo.ts';
import { BillTextUnavailable, loadBillText } from '../../sources/govinfo-text.ts';
import { DumpFetchFailed, DumpRangeRefused } from '../../sources/openstates-dump/range.ts';
import { parseTextArray } from '../../sources/openstates-dump/tables.ts';
import type { DumpRow } from '../../sources/openstates-dump/tables.ts';
import {
  DumpUnavailable,
  chamberBodyKey,
  extractWashington,
} from '../../sources/openstates-dump/washington.ts';
import type { WashingtonExtract } from '../../sources/openstates-dump/washington.ts';
import { VOTEVIEW_CONGRESSES, loadVoteview } from '../../sources/voteview.ts';
import type { VoteviewRollCall } from '../../sources/voteview.ts';
import { MEASURES_FILE, loadMeasureList } from './measures.ts';
import type { MeasureEntry, MeasureList } from './measures.ts';
import { SPIKE_SEEDS, byKey, seededShuffle } from './random.ts';
import {
  ROLLCALLS_FILE,
  VERSIONS_FILE,
  VersionRowSchema,
  loadSpikeRubric,
  writePlan,
} from './resolver.ts';
import type { SpikePlan, VersionRow } from './resolver.ts';

const NDJSON_GZ = 'application/gzip';

export type WashingtonTexts = {
  readonly abstract: string | null;
  readonly rawText: string | null;
};

function longest(values: readonly (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const value of values) {
    if (value === null || value === undefined || value.trim() === '') continue;
    if (best === null || value.length > best.length) best = value;
  }
  return best;
}

/** A bill's longest abstract and longest searchable text (rows taken in id order). */
export function washingtonTexts(
  tables: WashingtonExtract['tables'],
  billId: string,
): WashingtonTexts {
  return {
    abstract: longest(
      tables.opencivicdata_billabstract
        .filter((r) => r['bill_id'] === billId)
        .map((r) => r['abstract']),
    ),
    rawText: longest(
      tables.opencivicdata_searchablebill
        .filter((r) => r['bill_id'] === billId)
        .map((r) => r['raw_text']),
    ),
  };
}

/**
 * A Washington version code: `t` and the text's hash, or with no text the abstract's, or `title`
 * (PIPE-version-match rule 4).
 */
export function washingtonVersionCode(t: WashingtonTexts): string {
  if (t.rawText !== null) return textVersionCode(sha256(t.rawText));
  if (t.abstract !== null) return textVersionCode(sha256(t.abstract));
  return 'title';
}

/** Every pattern of the keyword file is matched without regard to case (DATA-records-screen-keywords). */
const FLAGS = 'iu';

/**
 * The issues a measure is a keyword hit for: any `keywords` pattern of the issue matches the
 * title, a subject or the abstract, and no `negatives` pattern of that issue matches any of them.
 */
export function keywordIssues(
  file: ScreenKeywordsFile,
  m: { title: string; subjects: readonly string[]; abstract: string | null },
): readonly string[] {
  const fields = [m.title, ...m.subjects, ...(m.abstract === null ? [] : [m.abstract])];
  const matches = (pattern: string) => {
    const re = new RegExp(pattern, FLAGS);
    return fields.some((field) => re.test(field));
  };
  return file
    .filter((row) => row.keywords.some(matches) && !row.negatives.some(matches))
    .map((row) => row.issue);
}

export const SelectJsonSchema = z.strictObject({
  run_id: z.string(),
  created_at: z.string(),
  entries: z.strictObject({ congress: z.int(), washington: z.int() }),
  versions: z.int(),
  parts: z.int(),
  bases: z.record(z.string(), z.int()),
  capped: z.strictObject({ congress: z.int(), washington: z.int() }),
  larger_bills: z.int(),
  no_version: z.int(),
  version_changed: z.int(),
  text_unavailable: z.int(),
  keyword_hits: z.int(),
  roll_calls: z.int(),
  dump_month: z.string().nullable(),
  dump_toc_sha256: z.string().nullable(),
  washington_failed: z.string().nullable(),
});
export type SelectJson = z.infer<typeof SelectJsonSchema>;

/** `H.R. 6126` from `congress:118:hr:6126`. */
export function congressIdentifier(measureKey: string): string {
  return measureKeyDisplay(measureKey).replace(/ \(\d+(?:st|nd|rd|th) Congress\)$/u, '');
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The dump month of a Washington entry's `text_url`. */
export function dumpMonthOf(url: string): string | null {
  return /\/monthly\/(\d{4}-\d{2})-public\.pgdump$/u.exec(url)?.[1] ?? null;
}

/** The two halves: the first and last 150 of the seeded shuffle of the version keys (PC12B-12). */
export function planHalves(versionKeys: readonly string[]): { one: string[]; two: string[] } {
  const shuffled = seededShuffle([...versionKeys].sort(byKey), SPIKE_SEEDS.halves);
  const half = Math.ceil(shuffled.length / 2);
  return { one: shuffled.slice(0, half), two: shuffled.slice(half) };
}

function lastDate(facts: readonly RollCallFacts[], keys: readonly string[]): string | null {
  const dates = facts.filter((f) => keys.includes(f.key)).map((f) => f.date);
  return dates.length === 0 ? null : (dates.sort(byKey).at(-1) ?? null);
}

async function storeParts(ctx: RunContext, text: LabelText): Promise<VersionRow['parts']> {
  const parts: VersionRow['parts'] = [];
  for (const part of text.parts) {
    parts.push({
      text_sha256: await storeText(ctx.bucket, part.text),
      heading: part.heading,
      quote_source: part.quoteSource,
      chars: part.text.length,
    });
  }
  return parts;
}

type Counts = {
  no_version: number;
  version_changed: number;
  text_unavailable: number;
};

function chamberOf(entry: MeasureEntry): 'us-house' | 'us-senate' {
  const first = parseRollCallKey(entry.roll_calls[0] ?? '');
  return first?.source === 'congress' && first.chamber === 'senate' ? 'us-senate' : 'us-house';
}

async function congressHalf(
  ctx: RunContext,
  entries: readonly MeasureEntry[],
  rules: readonly CompiledMotionRules[],
  fixedBlockChars: number,
  counts: Counts,
  dataDir: string,
): Promise<{ versions: VersionRow[]; facts: RollCallFacts[] }> {
  const sources = await loadSources(dataDir);
  const listed = new Set(entries.map((e) => e.measure_key));
  const rollCalls = new Map<string, VoteviewRollCall[]>();
  for (const congress of VOTEVIEW_CONGRESSES) {
    for (const rc of (await loadVoteview(ctx, congress, sources)).rollCalls) {
      if (rc.measureKey === null || !listed.has(rc.measureKey)) continue;
      const list = rollCalls.get(rc.measureKey) ?? [];
      list.push(rc);
      rollCalls.set(rc.measureKey, list);
    }
  }
  const groups = new Map<
    string,
    { congress: number; type: CongressMeasureType; numbers: Set<number> }
  >();
  for (const key of [...listed].sort(byKey)) {
    const m = parseMeasureKey(key);
    if (m?.source !== 'congress') continue;
    const id = `${String(m.congress)}:${m.type}`;
    const group = groups.get(id) ?? { congress: m.congress, type: m.type, numbers: new Set() };
    group.numbers.add(m.number);
    groups.set(id, group);
  }
  const bills = new Map<string, BillStatus>();
  for (const id of [...groups.keys()].sort(byKey)) {
    const group = groups.get(id);
    if (group === undefined) continue;
    for (const [key, bill] of await loadBillStatuses(
      ctx,
      group.congress,
      group.type,
      group.numbers,
    )) {
      bills.set(key, bill);
    }
  }
  const facts: RollCallFacts[] = [];
  for (const key of [...listed].sort(byKey)) {
    const bill = bills.get(key) ?? null;
    for (const r of rules) {
      facts.push(...congressRollCallFacts({ rules: r, rollCalls: rollCalls.get(key) ?? [], bill }));
    }
  }

  const versions: VersionRow[] = [];
  for (const entry of entries) {
    const measure = parseMeasureKey(entry.measure_key);
    const version = parseMeasureVersionKey(entry.version_key);
    const bill = bills.get(entry.measure_key);
    if (
      measure?.source !== 'congress' ||
      version?.version.kind !== 'congress' ||
      bill === undefined
    ) {
      counts.no_version += 1;
      continue;
    }
    const code = version.version.code;
    const known = bill.versions.find((v) => v.code === code);
    const lastVote = lastDate(facts, entry.roll_calls);
    const versionDate = known?.date ?? lastVote;
    if (known === undefined || versionDate === null) {
      counts.no_version += 1;
      continue;
    }
    let text;
    try {
      text = await loadBillText(ctx, {
        congress: measure.congress,
        type: measure.type,
        number: measure.number,
        code,
        versionDate,
      });
    } catch (error) {
      if (!(error instanceof BillTextUnavailable)) throw error;
      counts.text_unavailable += 1;
      continue;
    }
    const summaries = [...bill.summaries].sort((a, b) => byKey(a.date, b.date));
    const labelText = congressLabelText(
      {
        text: text.text,
        divisions: text.divisions,
        titleHeadings: text.titleHeadings,
        summaryText: summaries.at(-1)?.text ?? null,
        title: bill.title,
      },
      fixedBlockChars,
    );
    versions.push(
      VersionRowSchema.parse({
        version_key: entry.version_key,
        measure_key: entry.measure_key,
        group: 'congress',
        body: chamberOf(entry),
        identifier: congressIdentifier(entry.measure_key),
        title: bill.title,
        version_code: code,
        text_url: entry.text_url,
        basis: labelText.basis,
        code_mixed: labelText.codeMixed,
        parts: await storeParts(ctx, labelText),
        last_vote_on: lastVote,
        subjects: [...bill.subjects],
        keyword_issues: null,
      }),
    );
  }
  return { versions, facts };
}

function groupBy(rows: readonly DumpRow[], column: string): Map<string, DumpRow[]> {
  const out = new Map<string, DumpRow[]>();
  for (const row of rows) {
    const key = row[column] ?? '';
    const list = out.get(key) ?? [];
    list.push(row);
    out.set(key, list);
  }
  return out;
}

function subjectsOf(bill: DumpRow): string[] {
  try {
    return [...parseTextArray(bill['subject'] ?? '{}')];
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return [];
  }
}

/** The hash `tieStateVersion` reads: the text's, or with no text the abstract's. */
function tieSha(t: WashingtonTexts): string | null {
  if (t.rawText !== null) return sha256(t.rawText);
  return t.abstract === null ? null : sha256(t.abstract);
}

function washingtonHalf(
  extract: WashingtonExtract,
  entries: readonly MeasureEntry[],
  rules: CompiledMotionRules,
): {
  prepared: { entry: MeasureEntry; text: LabelText; row: Omit<VersionRow, 'parts'> }[];
  facts: RollCallFacts[];
  versionChanged: number;
} {
  const { tables } = extract;
  const houseOrgs = new Set(
    tables.opencivicdata_organization
      .filter((org) => chamberBodyKey(org['classification'] ?? '') === rules.body)
      .map((org) => org['id'] ?? ''),
  );
  const bills = new Map(tables.opencivicdata_bill.map((bill) => [bill['id'] ?? '', bill]));
  const votesByBill = groupBy(
    tables.opencivicdata_voteevent.filter((v) => houseOrgs.has(v['organization_id'] ?? '')),
    'bill_id',
  );
  const countsByVote = groupBy(tables.opencivicdata_votecount, 'vote_event_id');
  const versionsByBill = groupBy(tables.opencivicdata_billversion, 'bill_id');
  const prepared: { entry: MeasureEntry; text: LabelText; row: Omit<VersionRow, 'parts'> }[] = [];
  const facts: RollCallFacts[] = [];
  let versionChanged = 0;
  for (const entry of entries) {
    const billId = entry.measure_key.slice('openstates:'.length);
    const bill = bills.get(billId);
    const texts = washingtonTexts(tables, billId);
    const code = washingtonVersionCode(texts);
    if (bill === undefined || `${entry.measure_key}@${code}` !== entry.version_key) {
      versionChanged += 1;
      continue;
    }
    const votes = votesByBill.get(billId) ?? [];
    const billFacts = stateRollCallFacts({
      rules,
      votes,
      voteCounts: votes.flatMap((v) => countsByVote.get(v['id'] ?? '') ?? []),
      bill,
      billVersions: versionsByBill.get(billId) ?? [],
      textSha256: tieSha(texts),
      hasAbstract: texts.abstract !== null,
    });
    facts.push(...billFacts);
    const title = bill['title'] ?? '';
    const subjects = subjectsOf(bill);
    const labelText = stateLabelText({ abstract: texts.abstract, rawText: texts.rawText, title });
    prepared.push({
      entry,
      text: labelText,
      row: {
        version_key: entry.version_key,
        measure_key: entry.measure_key,
        group: 'washington',
        body: 'wa-house',
        identifier: bill['identifier'] ?? billId,
        title,
        version_code: code,
        text_url: entry.text_url,
        basis: labelText.basis,
        code_mixed: labelText.codeMixed,
        last_vote_on: lastDate(
          billFacts,
          billFacts.map((f) => f.key),
        ),
        subjects,
        keyword_issues: null,
      },
    });
  }
  return { prepared, facts, versionChanged };
}

function compiled(
  files: Awaited<ReturnType<typeof loadMotionRules>>,
  body: string,
): CompiledMotionRules {
  const file = files.get(body);
  if (file === undefined) throw new RangeError(`no motion rules for ${body}`);
  return compileMotionRules(file);
}

/**
 * Prepares every listed version and writes the run's files, `plan.json` last. Exit 1 when the
 * Washington half failed (a refused byte range among the reasons) and no plan is written.
 */
export async function runSpikeSelect(
  ctx: RunContext,
  deps: {
    repoRoot: string;
    /** The list reader; tests pass a short list through it. */
    loadList?: (repoRoot: string) => Promise<MeasureList>;
  },
): Promise<{ runId: string; exitCode: 0 | 1 }> {
  const dataDir = join(deps.repoRoot, 'data');
  const listText = await readFile(join(deps.repoRoot, ...MEASURES_FILE), 'utf8');
  const list = await (deps.loadList ?? loadMeasureList)(deps.repoRoot);
  const ruleFiles = await loadMotionRules(dataDir);
  const rubric = await loadSpikeRubric(dataDir);
  const keywords = (await loadScreenKeywords(dataDir)) ?? [];
  const counts: Counts = { no_version: 0, version_changed: 0, text_unavailable: 0 };

  const congressEntries = list.entries.filter((e) => e.group === 'congress');
  const washingtonEntries = list.entries.filter((e) => e.group === 'washington');
  const congress = await congressHalf(
    ctx,
    congressEntries,
    [compiled(ruleFiles, 'us-house'), compiled(ruleFiles, 'us-senate')],
    rubric.fixedBlock.length,
    counts,
    dataDir,
  );

  const month = dumpMonthOf(washingtonEntries[0]?.text_url ?? '');
  let extract: WashingtonExtract | null = null;
  let washingtonFailed: string | null = null;
  try {
    if (month === null) throw new RangeError('no dump month');
    extract = await extractWashington(ctx, {
      month,
      textFor: new Set(washingtonEntries.map((e) => e.measure_key.slice('openstates:'.length))),
    });
  } catch (error) {
    if (error instanceof DumpRangeRefused) washingtonFailed = 'dump_range_refused';
    else if (error instanceof DumpFetchFailed) washingtonFailed = 'dump_fetch_failed';
    else if (error instanceof DumpUnavailable) washingtonFailed = 'dump_unavailable';
    else throw error;
  }

  const versions: VersionRow[] = [...congress.versions];
  const facts: RollCallFacts[] = [...congress.facts];
  let keywordHits = 0;
  if (extract !== null) {
    const wa = washingtonHalf(extract, washingtonEntries, compiled(ruleFiles, 'wa-house'));
    counts.version_changed += wa.versionChanged;
    facts.push(...wa.facts);
    for (const item of wa.prepared) {
      const issues = keywordIssues(keywords, {
        title: item.row.title,
        subjects: item.row.subjects,
        abstract: washingtonTexts(extract.tables, item.entry.measure_key.slice(11)).abstract,
      });
      if (issues.length > 0) keywordHits += 1;
      versions.push(
        VersionRowSchema.parse({
          ...item.row,
          parts: await storeParts(ctx, item.text),
          keyword_issues: [...issues],
        }),
      );
    }
  }

  const select: SelectJson = {
    run_id: ctx.runId,
    created_at: ctx.now.toISOString(),
    entries: { congress: congressEntries.length, washington: washingtonEntries.length },
    versions: versions.length,
    parts: versions.reduce((n, v) => n + v.parts.length, 0),
    bases: versions.reduce<Record<string, number>>((out, v) => {
      out[v.basis] = (out[v.basis] ?? 0) + 1;
      return out;
    }, {}),
    capped: {
      congress: versions.filter((v) => v.group === 'congress' && v.basis === 'capped').length,
      washington: versions.filter((v) => v.group === 'washington' && v.basis === 'capped').length,
    },
    larger_bills: versions.filter((v) => v.group === 'congress' && v.parts.length > 1).length,
    no_version: counts.no_version,
    version_changed: counts.version_changed,
    text_unavailable: counts.text_unavailable,
    keyword_hits: keywordHits,
    roll_calls: facts.length,
    dump_month: extract?.month ?? month,
    dump_toc_sha256: extract?.tocSha256 ?? null,
    washington_failed: washingtonFailed,
  };
  const { runId } = ctx;
  const order = (a: VersionRow, b: VersionRow) =>
    (a.group === b.group ? 0 : a.group === 'congress' ? -1 : 1) ||
    byKey(a.measure_key, b.measure_key) ||
    byKey(a.version_key, b.version_key);
  await ctx.bucket.putBytes(
    bucketKeys.spikeReport(runId, VERSIONS_FILE),
    encodeNdjsonGz([...versions].sort(order)),
    NDJSON_GZ,
  );
  await ctx.bucket.putBytes(
    bucketKeys.spikeReport(runId, ROLLCALLS_FILE),
    encodeNdjsonGz([...facts].sort((a, b) => byKey(a.key, b.key))),
    NDJSON_GZ,
  );
  await ctx.bucket.putJson(bucketKeys.spikeReport(runId, 'select.json'), select, SelectJsonSchema);
  ctx.log.info('spike_labels.select', {
    runId,
    versions: select.versions,
    parts: select.parts,
    noVersion: select.no_version,
    versionChanged: select.version_changed,
    textUnavailable: select.text_unavailable,
    keywordHits: select.keyword_hits,
    rollCalls: select.roll_calls,
    washingtonFailed,
  });
  if (washingtonFailed !== null) return { runId, exitCode: 1 };

  const plan: SpikePlan = {
    run_id: runId,
    created_at: ctx.now.toISOString(),
    seed: 20261115,
    measures_sha256: sha256(listText),
    dump_month: select.dump_month,
    halves: planHalves(list.entries.map((e) => e.version_key)),
    status: 'selected',
    screen_submitted_at: null,
    half_one_submitted_at: null,
    half_two_submitted_at: null,
    counts_made_at: null,
  };
  // plan.json last: a run with a plan has every file it reads.
  await writePlan(ctx.bucket, plan);
  return { runId, exitCode: 0 };
}
