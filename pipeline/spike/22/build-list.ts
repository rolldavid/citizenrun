// Builds the spike's measure list once (PIPE-spike-labels step 1; PC12B-11). A script, not a
// command: pnpm --filter @citizenrun/pipeline exec tsx spike/22/build-list.ts --out <file>
// [--candidates-out <file>]. The draws are pure cores over the loaded facts; the wrapper fetches
// only through PIPE-fetch.
import { realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { measureVersionKey, parseMeasureKey } from '@citizenrun/shared/record';
import type { CongressMeasureType } from '@citizenrun/shared/record';
import { defaultCliDeps } from '../../cli.ts';
import { loadEnv } from '../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import { loadMotionRules, loadRubricFiles } from '../../lib/data-files-records.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { compileMotionRules } from '../../records/motion-rules.ts';
import type { CompiledMotionRules } from '../../records/motion-rules.ts';
import { congressRollCallFacts, stateRollCallFacts } from '../../records/select.ts';
import type { RollCallFacts } from '../../records/select.ts';
import { loadBillStatuses } from '../../sources/govinfo.ts';
import type { BillStatus, BillTextVersion } from '../../sources/govinfo.ts';
import { billTextUrl, sessionOfDate } from '../../sources/govinfo-text.ts';
import { dumpUrl } from '../../sources/openstates-dump/range.ts';
import type { DumpRow } from '../../sources/openstates-dump/tables.ts';
import {
  DumpUnavailable,
  chamberBodyKey,
  extractWashington,
} from '../../sources/openstates-dump/washington.ts';
import type { WashingtonExtract } from '../../sources/openstates-dump/washington.ts';
import { VOTEVIEW_CONGRESSES, loadVoteview } from '../../sources/voteview.ts';
import type { VoteviewRollCall } from '../../sources/voteview.ts';
import {
  APPENDIX_WASHINGTON,
  PER_GROUP,
  WASHINGTON_APPENDIX_KEY,
  measureListProblems,
  measureListYaml,
} from './measures.ts';
import type { MeasureEntry, MeasureList } from './measures.ts';
import { SPIKE_SEEDS, byKey, seededShuffle } from './random.ts';
import { WALKED } from './walk-expected.ts';
import { factOrder, findWalked } from './walk.ts';
import { washingtonTexts, washingtonVersionCode } from './select.ts';
import type { WalkAssertion } from './walk-expected.ts';

type Reason = MeasureEntry['reason'];
export type FamilyVerdict = 'israel_family' | 'war_powers_family' | 'drop';

/**
 * The reading of each family candidate (title and latest CRS summary against the
 * rubric's families and exclusions); the reasons are kept with the spike's record, not here.
 */
export const FAMILY_REVIEW: Readonly<Record<string, FamilyVerdict>> = {
  'congress:118:hconres:21': 'war_powers_family',
  'congress:118:hconres:30': 'war_powers_family',
  'congress:118:hconres:57': 'drop',
  'congress:118:hr:6126': 'israel_family',
  'congress:118:hr:6679': 'drop',
  'congress:118:hr:7217': 'israel_family',
  'congress:118:hr:8034': 'israel_family',
  'congress:118:hr:8369': 'israel_family',
  'congress:118:hres:1125': 'drop',
  'congress:118:hres:1137': 'drop',
  'congress:118:hres:1143': 'drop',
  'congress:118:hres:1149': 'drop',
  'congress:118:hres:1160': 'drop',
  'congress:118:hres:1227': 'drop',
  'congress:118:hres:311': 'drop',
  'congress:118:hres:771': 'israel_family',
  'congress:118:hres:793': 'drop',
  'congress:118:hres:838': 'drop',
  'congress:118:hres:845': 'drop',
  'congress:118:hres:888': 'drop',
  'congress:118:hres:966': 'drop',
  'congress:118:hres:980': 'drop',
  'congress:118:sjres:111': 'israel_family',
  'congress:118:sjres:113': 'israel_family',
  'congress:118:sjres:115': 'israel_family',
  'congress:118:sjres:44': 'war_powers_family',
  'congress:118:sjres:51': 'war_powers_family',
  'congress:118:sres:417': 'drop',
  'congress:118:sres:504': 'drop',
  'congress:119:hconres:108': 'war_powers_family',
  'congress:119:hconres:38': 'war_powers_family',
  'congress:119:hconres:40': 'war_powers_family',
  'congress:119:hconres:61': 'drop',
  'congress:119:hconres:64': 'war_powers_family',
  'congress:119:hconres:68': 'war_powers_family',
  'congress:119:hconres:75': 'war_powers_family',
  'congress:119:hconres:84': 'war_powers_family',
  'congress:119:hconres:86': 'war_powers_family',
  'congress:119:hconres:89': 'war_powers_family',
  'congress:119:hconres:93': 'war_powers_family',
  'congress:119:hr:4795': 'israel_family',
  'congress:119:hres:1499': 'drop',
  'congress:119:sjres:104': 'war_powers_family',
  'congress:119:sjres:114': 'war_powers_family',
  'congress:119:sjres:116': 'war_powers_family',
  'congress:119:sjres:118': 'war_powers_family',
  'congress:119:sjres:123': 'war_powers_family',
  'congress:119:sjres:124': 'war_powers_family',
  'congress:119:sjres:138': 'israel_family',
  'congress:119:sjres:163': 'war_powers_family',
  'congress:119:sjres:172': 'war_powers_family',
  'congress:119:sjres:180': 'war_powers_family',
  'congress:119:sjres:181': 'war_powers_family',
  'congress:119:sjres:184': 'war_powers_family',
  'congress:119:sjres:185': 'war_powers_family',
  'congress:119:sjres:26': 'israel_family',
  'congress:119:sjres:32': 'israel_family',
  'congress:119:sjres:33': 'israel_family',
  'congress:119:sjres:34': 'israel_family',
  'congress:119:sjres:41': 'israel_family',
  'congress:119:sjres:59': 'war_powers_family',
  'congress:119:sjres:83': 'drop',
  'congress:119:sjres:90': 'war_powers_family',
  'congress:119:sjres:98': 'war_powers_family',
  'congress:119:sres:852': 'drop',
};

// --- facts ---------------------------------------------------------------------------------

export type CongressMeasure = {
  readonly measureKey: string;
  readonly title: string;
  readonly facts: readonly RollCallFacts[];
  readonly versions: readonly BillTextVersion[];
  readonly voteDescs: readonly string[];
};

export type FamilyCandidate = {
  readonly measureKey: string;
  readonly israel: boolean;
  readonly warPowers: boolean;
};

const ISRAEL = /\bIsrael\b/u;
const WAR_POWERS = /\bWar Powers\b/iu;
const LISTED_KINDS: ReadonlySet<string> = new Set(['passage', 'fast_track', 'killing']);

function last<T>(items: readonly T[]): T | null {
  return items.length === 0 ? null : (items[items.length - 1] ?? null);
}

/**
 * The measures in an Israel or war-powers family by their Voteview `vote_desc` or bill status
 * title, plus every counted example of those families, in key order.
 */
export function familyCandidates(
  measures: readonly CongressMeasure[],
  p: {
    israelExamples: ReadonlySet<string>;
    warPowersExamples: ReadonlySet<string>;
    warPowersPatterns: readonly RegExp[];
  },
): FamilyCandidate[] {
  const out: FamilyCandidate[] = [];
  for (const m of measures) {
    const texts = [m.title, ...m.voteDescs];
    const israel = p.israelExamples.has(m.measureKey) || texts.some((t) => ISRAEL.test(t));
    const warPowers =
      p.warPowersExamples.has(m.measureKey) ||
      texts.some((t) => WAR_POWERS.test(t) || p.warPowersPatterns.some((re) => re.test(t)));
    if (israel || warPowers) out.push({ measureKey: m.measureKey, israel, warPowers });
  }
  return out.sort((a, b) => byKey(a.measureKey, b.measureKey));
}

/** The latest text version dated on or before the day; null when none. */
function latestOnOrBefore(
  versions: readonly BillTextVersion[],
  day: string,
): BillTextVersion | null {
  let best: BillTextVersion | null = null;
  for (const v of versions) {
    if (v.date === null || v.date > day) continue;
    if (best === null || (best.date ?? '') <= v.date) best = v;
  }
  return best;
}

type Chosen = { code: string; rollCalls: string[]; date: string };

/** The roll calls of the measure tied to `code`, with the extra keys given, sorted. */
function tiedRollCalls(m: CongressMeasure, code: string, extra: readonly string[]): string[] {
  const keys = new Set([
    ...m.facts.filter((f) => f.versionCode === code).map((f) => f.key),
    ...extra,
  ]);
  return [...keys].sort((a, b) => {
    const fa = m.facts.find((f) => f.key === a);
    const fb = m.facts.find((f) => f.key === b);
    return fa !== undefined && fb !== undefined ? factOrder(fa, fb) : byKey(a, b);
  });
}

/** The version a roll call ties to; with none, the latest version dated on or before it. */
function versionOf(m: CongressMeasure, fact: RollCallFacts): Chosen | null {
  const code = fact.versionCode ?? latestOnOrBefore(m.versions, fact.date)?.code ?? null;
  if (code === null) return null;
  return { code, rollCalls: tiedRollCalls(m, code, [fact.key]), date: dateOf(m, code, fact.date) };
}

function dateOf(m: CongressMeasure, code: string, fallback: string): string {
  return m.versions.find((v) => v.code === code)?.date ?? fallback;
}

/** The version a family measure contributes: its deciding roll call's, else its last listed one's. */
function familyVersion(m: CongressMeasure): Chosen | null {
  const ordered = [...m.facts].sort(factOrder);
  const deciding = last(ordered.filter((f) => f.isDecidingVote && f.versionCode !== null));
  if (deciding !== null) return versionOf(m, deciding);
  const listed = ordered.filter((f) => LISTED_KINDS.has(f.kind) && f.contest !== 'unanimous');
  const tied = last(listed.filter((f) => f.versionCode !== null));
  if (tied !== null) return versionOf(m, tied);
  const any = last(listed);
  return any === null ? null : versionOf(m, any);
}

export class FamiliesOverCount extends Error {
  override readonly name = 'FamiliesOverCount';
  readonly count: number;

  constructor(count: number) {
    super(`the appendix and family measures are ${String(count)}, over the list's count`);
    this.count = count;
  }
}

export class AppendixNotFound extends Error {
  override readonly name = 'AppendixNotFound';

  constructor(what: string) {
    super(`appendix roll call not found: ${what}`);
  }
}

export type CongressDraw = {
  readonly entries: MeasureEntry[];
  readonly unreviewed: readonly string[];
  readonly kept: readonly { measureKey: string; verdict: FamilyVerdict; version: string | null }[];
  readonly skippedNoVersion: number;
};

/**
 * The Congress half: (a) the appendix measures with their walked roll calls' versions, (b) the
 * reviewed family measures, (c) the seeded draw of measures with a non-unanimous passage roll
 * call, skipping a measure whose version is no_version, until `count`.
 */
export function drawCongress(input: {
  measures: readonly CongressMeasure[];
  candidates: readonly FamilyCandidate[];
  review: Readonly<Record<string, FamilyVerdict>>;
  walked: readonly WalkAssertion[];
  count: number;
  textUrl: (measureKey: string, code: string, date: string) => string;
}): CongressDraw {
  const byMeasure = new Map(input.measures.map((m) => [m.measureKey, m]));
  const entries = new Map<string, MeasureEntry>();
  const add = (m: CongressMeasure, chosen: Chosen, reason: Reason) => {
    const key = measureVersionKey(m.measureKey, chosen.code);
    const known = entries.get(key);
    if (known !== undefined) {
      const rollCalls = [...new Set([...known.roll_calls, ...chosen.rollCalls])];
      entries.set(key, { ...known, roll_calls: rollCalls });
      return;
    }
    entries.set(key, {
      group: 'congress',
      measure_key: m.measureKey,
      version_key: key,
      text_url: input.textUrl(m.measureKey, chosen.code, chosen.date),
      roll_calls: chosen.rollCalls,
      reason,
    });
  };

  // (a) the appendix
  for (const a of input.walked.filter((row) => row.group === 'congress')) {
    const m = a.measureKey === null ? undefined : byMeasure.get(a.measureKey);
    const fact = m === undefined ? null : findWalked(m.facts, a);
    const chosen = m === undefined || fact === null ? null : versionOf(m, fact);
    if (m === undefined || chosen === null) throw new AppendixNotFound(a.id);
    add(m, chosen, 'appendix');
  }
  const inList = new Set([...entries.values()].map((e) => e.measure_key));

  // (b) the families
  const unreviewed: string[] = [];
  const kept: { measureKey: string; verdict: FamilyVerdict; version: string | null }[] = [];
  for (const candidate of input.candidates) {
    const verdict = input.review[candidate.measureKey];
    if (verdict === undefined) {
      unreviewed.push(candidate.measureKey);
      continue;
    }
    const m = byMeasure.get(candidate.measureKey);
    if (verdict === 'drop' || m === undefined || inList.has(candidate.measureKey)) {
      kept.push({ measureKey: candidate.measureKey, verdict, version: null });
      continue;
    }
    const chosen = familyVersion(m);
    kept.push({ measureKey: m.measureKey, verdict, version: chosen?.code ?? null });
    if (chosen !== null) {
      add(m, chosen, verdict);
      inList.add(m.measureKey);
    }
  }
  if (entries.size > input.count) throw new FamiliesOverCount(entries.size);
  if (unreviewed.length > 0) {
    return { entries: [...entries.values()], unreviewed, kept, skippedNoVersion: 0 };
  }

  // (c) the seeded draw
  const population = input.measures
    .filter(
      (m) =>
        !inList.has(m.measureKey) &&
        m.facts.some((f) => f.kind === 'passage' && f.contest !== 'unanimous'),
    )
    .sort((a, b) => byKey(a.measureKey, b.measureKey));
  let skippedNoVersion = 0;
  for (const m of seededShuffle(population, SPIKE_SEEDS.congress)) {
    if (entries.size >= input.count) break;
    const passages = [...m.facts]
      .filter((f) => f.kind === 'passage' && f.contest !== 'unanimous')
      .sort(factOrder);
    const lastPassage = last(passages);
    if (lastPassage === null || lastPassage.versionCode === null) {
      skippedNoVersion += 1;
      continue;
    }
    add(
      m,
      {
        code: lastPassage.versionCode,
        rollCalls: tiedRollCalls(m, lastPassage.versionCode, [lastPassage.key]),
        date: dateOf(m, lastPassage.versionCode, lastPassage.date),
      },
      'random',
    );
  }
  return { entries: [...entries.values()], unreviewed, kept, skippedNoVersion };
}

// --- Washington ----------------------------------------------------------------------------

export type WashingtonBill = {
  readonly measureKey: string;
  readonly billId: string;
  readonly identifier: string;
  readonly session: string;
  readonly facts: readonly RollCallFacts[];
  readonly hasDatedVersion: boolean;
  /** How many version rows the dump lists for the bill. */
  readonly versionCount: number;
};

/**
 * How a drawn bill's version was tied: `dated` by PIPE-version-match rule 4, or `undated_last`,
 * the last listed version of a bill whose every version row is undated (the spike's Washington
 * draw only, D-416).
 */
export type WashingtonVersionBasis = 'dated' | 'undated_last';

/** The basis of a bill's version, or null when the bill lists no version at all (no_version). */
export function washingtonVersionBasis(bill: WashingtonBill): WashingtonVersionBasis | null {
  if (bill.hasDatedVersion) return 'dated';
  return bill.versionCount > 0 ? 'undated_last' : null;
}

const DATED = /^\d{4}-\d{2}-\d{2}/;

/** True when the bill has a version row with a date (PIPE-version-match rule 4). */
export function hasDatedVersion(versions: readonly DumpRow[]): boolean {
  return versions.some((row) => DATED.test(row['date'] ?? ''));
}

/**
 * The Washington half: E2SHB 1110 first, then the seeded draw of the bills with a contested
 * `wa-house` passage roll call. A bill whose every version is undated is drawn on its last listed
 * version (`undated_last`); a bill with no version row at all (no_version) is replaced by the next.
 */
export function drawWashington(input: {
  bills: readonly WashingtonBill[];
  appendixKey: string;
  count: number;
}): {
  drawn: WashingtonBill[];
  skippedNoVersion: number;
  undatedLast: number;
  population: number;
} {
  const appendix = input.bills.find((bill) => bill.measureKey === input.appendixKey);
  if (appendix === undefined) throw new AppendixNotFound('e2shb1110');
  const population = input.bills
    .filter(
      (bill) =>
        bill.measureKey !== input.appendixKey &&
        bill.facts.some((f) => f.kind === 'passage' && f.contest === 'contested'),
    )
    .sort((a, b) => byKey(a.measureKey, b.measureKey));
  const drawn: WashingtonBill[] = [appendix];
  let skippedNoVersion = 0;
  for (const bill of seededShuffle(population, SPIKE_SEEDS.washington)) {
    if (drawn.length >= input.count) break;
    if (washingtonVersionBasis(bill) === null) {
      skippedNoVersion += 1;
      continue;
    }
    drawn.push(bill);
  }
  const undatedLast = drawn.filter((b) => washingtonVersionBasis(b) === 'undated_last').length;
  return { drawn, skippedNoVersion, undatedLast, population: population.length };
}

/** The `wa-house` roll calls of every bill, grouped by bill, with their facts. */
export function washingtonBills(
  tables: WashingtonExtract['tables'],
  rules: CompiledMotionRules,
): WashingtonBill[] {
  const houseOrgs = new Set(
    tables.opencivicdata_organization
      .filter((org) => chamberBodyKey(org['classification'] ?? '') === 'wa-house')
      .map((org) => org['id'] ?? ''),
  );
  const sessions = new Map(
    tables.opencivicdata_legislativesession.map((s) => [s['id'] ?? '', s['identifier'] ?? '']),
  );
  const votesByBill = groupBy(
    tables.opencivicdata_voteevent.filter((v) => houseOrgs.has(v['organization_id'] ?? '')),
    'bill_id',
  );
  const countsByVote = groupBy(tables.opencivicdata_votecount, 'vote_event_id');
  const versionsByBill = groupBy(tables.opencivicdata_billversion, 'bill_id');
  const out: WashingtonBill[] = [];
  for (const bill of tables.opencivicdata_bill) {
    const billId = bill['id'] ?? '';
    const votes = votesByBill.get(billId) ?? [];
    if (votes.length === 0) continue;
    const versions = versionsByBill.get(billId) ?? [];
    const facts = stateRollCallFacts({
      rules,
      votes,
      voteCounts: votes.flatMap((v) => countsByVote.get(v['id'] ?? '') ?? []),
      bill,
      billVersions: versions,
      // The population needs kinds and contests only; the version is tied once the text is read.
      textSha256: null,
      hasAbstract: false,
    });
    out.push({
      measureKey: `openstates:${billId}`,
      billId,
      identifier: bill['identifier'] ?? '',
      session: sessions.get(bill['legislative_session_id'] ?? '') ?? '',
      facts,
      hasDatedVersion: hasDatedVersion(versions),
      versionCount: versions.length,
    });
  }
  return out.sort((a, b) => byKey(a.measureKey, b.measureKey));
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

/** The Washington entries of the drawn bills with their versions. */
export function washingtonEntries(
  drawn: readonly WashingtonBill[],
  versionCodes: ReadonlyMap<string, string>,
  appendixKey: string,
  textUrl: string,
): MeasureEntry[] {
  return drawn.map((bill) => {
    const code = versionCodes.get(bill.measureKey);
    if (code === undefined) throw new RangeError('a drawn bill has no version');
    return {
      group: 'washington',
      measure_key: bill.measureKey,
      version_key: measureVersionKey(bill.measureKey, code),
      text_url: textUrl,
      roll_calls: [...bill.facts].sort(factOrder).map((f) => f.key),
      reason: bill.measureKey === appendixKey ? 'appendix' : 'random',
    };
  });
}

// --- the wrapper ---------------------------------------------------------------------------

function congressFacts(
  rollCalls: readonly VoteviewRollCall[],
  bill: BillStatus | null,
  rules: readonly CompiledMotionRules[],
): RollCallFacts[] {
  return rules.flatMap((r) => congressRollCallFacts({ rules: r, rollCalls, bill }));
}

function measureTypeKey(measureKey: string): {
  congress: number;
  type: CongressMeasureType;
  number: number;
} {
  const parsed = parseMeasureKey(measureKey);
  if (parsed?.source !== 'congress') throw new RangeError('not a Congress measure key');
  return parsed;
}

function congressTextUrl(measureKey: string, code: string, date: string): string {
  const m = measureTypeKey(measureKey);
  return billTextUrl(m.congress, sessionOfDate(m.congress, date), m.type, m.number, code);
}

async function loadCongress(
  ctx: RunContext,
  rules: readonly CompiledMotionRules[],
): Promise<{ measures: CongressMeasure[]; bills: ReadonlyMap<string, BillStatus> }> {
  const sources = await loadSources();
  const rollCalls: VoteviewRollCall[] = [];
  for (const congress of VOTEVIEW_CONGRESSES) {
    rollCalls.push(...(await loadVoteview(ctx, congress, sources)).rollCalls);
  }
  const byMeasure = new Map<string, VoteviewRollCall[]>();
  for (const rc of rollCalls) {
    if (rc.measureKey === null) continue;
    const list = byMeasure.get(rc.measureKey) ?? [];
    list.push(rc);
    byMeasure.set(rc.measureKey, list);
  }
  const wanted = new Map<
    string,
    { congress: number; type: CongressMeasureType; numbers: Set<number> }
  >();
  for (const key of byMeasure.keys()) {
    const m = measureTypeKey(key);
    const group = `${String(m.congress)}:${m.type}`;
    const entry = wanted.get(group) ?? { congress: m.congress, type: m.type, numbers: new Set() };
    entry.numbers.add(m.number);
    wanted.set(group, entry);
  }
  const bills = new Map<string, BillStatus>();
  for (const group of [...wanted.keys()].sort()) {
    const w = wanted.get(group);
    if (w === undefined) continue;
    for (const [key, bill] of await loadBillStatuses(ctx, w.congress, w.type, w.numbers)) {
      bills.set(key, bill);
    }
  }
  const measures: CongressMeasure[] = [];
  for (const [measureKey, list] of [...byMeasure].sort(([a], [b]) => byKey(a, b))) {
    const bill = bills.get(measureKey) ?? null;
    measures.push({
      measureKey,
      title: bill === null ? '' : (bill.officialTitle ?? bill.title),
      facts: congressFacts(list, bill, rules),
      versions: bill?.versions ?? [],
      voteDescs: [...new Set(list.map((rc) => rc.voteDesc).filter((d) => d !== ''))],
    });
  }
  return { measures, bills };
}

function previousMonth(month: string): string {
  const [y = 0, m = 1] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

async function extractMonth(
  ctx: RunContext,
  month: string,
  textFor: ReadonlySet<string> | null,
): Promise<WashingtonExtract> {
  try {
    return await extractWashington(ctx, { month, textFor });
  } catch (error) {
    if (!(error instanceof DumpUnavailable)) throw error;
    return extractWashington(ctx, { month: previousMonth(month), textFor });
  }
}

function candidatesReport(
  measures: readonly CongressMeasure[],
  bills: ReadonlyMap<string, BillStatus>,
  candidates: readonly FamilyCandidate[],
): string {
  const lines: string[] = [];
  for (const c of candidates) {
    const m = measures.find((x) => x.measureKey === c.measureKey);
    const bill = bills.get(c.measureKey);
    const summary = bill?.summaries.at(-1)?.text ?? '';
    lines.push(
      `## ${c.measureKey} (${c.israel ? 'israel ' : ''}${c.warPowers ? 'war_powers' : ''})`,
      `title: ${m?.title ?? ''}`,
      `vote_desc: ${(m?.voteDescs ?? []).join(' | ')}`,
      `kinds: ${(m?.facts ?? []).map((f) => `${f.key} ${f.kind} ${f.contest} ${f.versionCode ?? '-'}`).join('; ')}`,
      `summary: ${summary.slice(0, 1200)}`,
      '',
    );
  }
  return `${lines.join('\n')}\n`;
}

async function main(argv: readonly string[]): Promise<number> {
  const flag = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? (argv[i + 1] ?? null) : null;
  };
  const out = flag('out');
  if (out === null) {
    process.stderr.write(
      'usage: tsx spike/22/build-list.ts --out <file> [--candidates-out <file>]\n',
    );
    return 2;
  }
  const log = createLogger({ service: 'pipeline', level: 'info' });
  const env = loadEnv();
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: false, log });
  const fetcher = await defaultCliDeps().makeFetcher(env, bucket, log);
  const ctx = createRunContext({
    env,
    now: new Date(),
    bucket,
    fetcher: fetcher ?? NO_FETCHER,
    log,
  });

  const ruleFiles = await loadMotionRules();
  const compiled = (body: string) => {
    const file = ruleFiles.get(body);
    if (file === undefined) throw new RangeError(`no motion rules for ${body}`);
    return compileMotionRules(file);
  };
  const house = compiled('us-house');
  const senate = compiled('us-senate');
  const waHouse = compiled('wa-house');
  const rubric = await loadRubricFiles();
  const examples = (issue: string, prefix: string) =>
    new Set(
      (rubric.get(issue)?.families ?? [])
        .filter((family) => family.id.startsWith(prefix))
        .flatMap((family) => family.examples.counted),
    );

  const { measures, bills } = await loadCongress(ctx, [house, senate]);
  const candidates = familyCandidates(measures, {
    israelExamples: examples('defund-israel', 'defund-israel.'),
    warPowersExamples: examples('foreign-wars', 'foreign-wars.remove-forces-'),
    warPowersPatterns: [...house.statutes, ...senate.statutes]
      .filter(([code]) => code === 'war_powers')
      .flatMap(([, patterns]) => patterns),
  });
  const candidatesOut = flag('candidates-out');
  if (candidatesOut !== null) {
    writeFileSync(candidatesOut, candidatesReport(measures, bills, candidates));
  }
  const congress = drawCongress({
    measures,
    candidates,
    review: FAMILY_REVIEW,
    walked: WALKED,
    count: PER_GROUP,
    textUrl: congressTextUrl,
  });
  log.info('build_list.congress', {
    measures: measures.length,
    candidates: candidates.length,
    unreviewed: congress.unreviewed.length,
    kept: congress.kept.filter((k) => k.verdict !== 'drop').length,
    entries: congress.entries.length,
    skippedNoVersion: congress.skippedNoVersion,
  });
  if (congress.unreviewed.length > 0) {
    log.error('build_list.unreviewed', { candidates: congress.unreviewed.length });
    return 1;
  }

  const month = ctx.today.slice(0, 7);
  const first = await extractMonth(ctx, month, null);
  const waBills = washingtonBills(first.tables, waHouse);
  const appendix = waBills.find((bill) => {
    return (
      bill.session === APPENDIX_WASHINGTON.session &&
      bill.identifier === APPENDIX_WASHINGTON.identifier
    );
  });
  if (appendix?.measureKey !== WASHINGTON_APPENDIX_KEY) {
    log.error('build_list.appendix_key', { found: appendix?.measureKey ?? null });
    return 1;
  }
  const wa = drawWashington({
    bills: waBills,
    appendixKey: WASHINGTON_APPENDIX_KEY,
    count: PER_GROUP,
  });
  const withText = await extractMonth(ctx, first.month, new Set(wa.drawn.map((b) => b.billId)));
  const codes = new Map(
    wa.drawn.map((bill) => [
      bill.measureKey,
      washingtonVersionCode(washingtonTexts(withText.tables, bill.billId)),
    ]),
  );
  const washington = washingtonEntries(
    wa.drawn,
    codes,
    WASHINGTON_APPENDIX_KEY,
    dumpUrl(withText.month),
  );
  log.info('build_list.washington', {
    month: withText.month,
    bills: waBills.length,
    population: wa.population,
    drawn: wa.drawn.length,
    skippedNoVersion: wa.skippedNoVersion,
    undatedLast: wa.undatedLast,
  });

  const list: MeasureList = {
    seed: 20261115,
    built_on: ctx.today,
    entries: [...congress.entries, ...washington],
  };
  const problems = measureListProblems(list, WASHINGTON_APPENDIX_KEY);
  if (list.entries.length !== 2 * PER_GROUP || problems.length > 0) {
    log.error('build_list.invalid', { entries: list.entries.length, problems });
    return 1;
  }
  writeFileSync(out, measureListYaml(list));
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    const name = error instanceof Error ? error.name : 'Error';
    const reason = error instanceof Error ? error.message : 'unknown error';
    process.stderr.write(`${name}: ${reason}\n`);
    process.exitCode = 1;
  }
}
