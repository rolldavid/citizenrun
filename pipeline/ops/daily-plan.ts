// Cross-lane 95% gap-closure planner that inspects the local repository state with zero network
// access and emits a deterministic ranked work queue ordered by exact lift toward the 95% floor.
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { repoRoot as defaultRepoRoot } from '../lib/paths.ts';
import { OWNER_SAVES_FILE } from '../lib/data-files-owner-saves.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { STATE_ADAPTERS, adapterScope } from '../money/state/adapters.ts';
import { scanTemplateDir } from '../templates/load.ts';
import {
  DEFAULT_POST_TURNOVER_OFFSETS_DAYS,
  OfficeSpineWatchSchema,
  loadTurnoverWindows,
  planDailyEngineDispatch,
  type DailyEngineDispatchPlan,
  type OfficeSpineWatch,
  type TurnoverWindowsFile,
} from './collection/engine-spine.ts';
import type { SiteHealthSnapshot } from './collection/site-health.ts';
import { z } from 'zod';

export const DEFAULT_TARGET_FLOOR = 0.95;
export const DEFAULT_MIN_ADAPTERS_PER_STATE = 4;

export type PlannerLane =
  | 'filing-basics'
  | 'templates-powers'
  | 'templates-pay'
  | 'funding-donors'
  | 'owner-saves'
  | 'state-results'
  | 'state-adapters';

export type FilingBasicsFileGap = {
  readonly file: string;
  readonly feeNull: number;
  readonly signaturesNull: number;
  readonly whereToFileNull: number;
  readonly formNull: number;
  readonly totalNull: number;
  readonly totalSlots: number;
};

export type FilingBasicsStateAudit = {
  readonly state: string;
  readonly filesScanned: number;
  readonly feeNull: number;
  readonly feeTotal: number;
  readonly signaturesNull: number;
  readonly signaturesTotal: number;
  readonly whereToFileNull: number;
  readonly whereToFileTotal: number;
  readonly formNull: number;
  readonly formTotal: number;
  readonly closesTimeNull: number;
  readonly totalSlots: number;
  readonly nullSlots: number;
  readonly filledSlots: number;
  readonly nullDensity: number;
  readonly coverageRatio: number;
  readonly gapToFloor: number;
  readonly topGapFiles: readonly FilingBasicsFileGap[];
};

export type TemplateFileGap = {
  readonly file: string;
  readonly totalOffices: number;
  readonly missingPowers: number;
  readonly missingPay: number;
};

export type TemplateStateAudit = {
  readonly state: string;
  readonly layout: 'folder' | 'flat';
  readonly filesScanned: number;
  readonly totalOffices: number;
  readonly placeholderOffices: number;
  readonly missingPowers: number;
  readonly missingPay: number;
  readonly localPayOffices: number;
  readonly rulePayOffices: number;
  readonly explicitPayOffices: number;
  readonly powersCoverageRatio: number;
  readonly payCoverageRatio: number;
  readonly powersGapToFloor: number;
  readonly payGapToFloor: number;
  readonly hasOpenPowersGap: boolean;
  readonly hasOpenPayGap: boolean;
  readonly gapFiles: readonly TemplateFileGap[];
};

export type FundingDonorScopeStatus = 'live_reviewed' | 'draft_unreviewed' | 'missing_donor_table';

export type FundingDonorScopeAudit = {
  readonly scope: string;
  readonly state: string;
  readonly adapterId: string;
  readonly status: FundingDonorScopeStatus;
  readonly reviewedOn: string | null;
  readonly donorCount: number;
  readonly hasReportDates: boolean;
};

export type OwnerSavePriority = 'P0' | 'P1' | 'P2';

export type OwnerSaveCategory =
  | 'dataset_with_consumer'
  | 'form_with_consumer'
  | 'dataset_unwired'
  | 'form_unwired'
  | 'reference_only';

export type OwnerSaveCategorySummary = {
  readonly category: OwnerSaveCategory;
  readonly priority: OwnerSavePriority;
  readonly total: number;
  readonly open: number;
  readonly closed: number;
  readonly closureRatio: number;
};

export type OwnerSaveStateSummary = {
  readonly state: string;
  readonly total: number;
  readonly open: number;
  readonly closed: number;
  readonly p0Open: number;
  readonly p1Open: number;
  readonly p2Open: number;
};

export type StateResultsParserStatus = 'full' | 'stub' | 'missing';

export type StateResultsSourceStatus = 'export' | 'robots' | 'terms' | 'delegated' | 'missing';

export type StateResultsStateAudit = {
  readonly state: string;
  readonly status: StateResultsParserStatus;
  readonly sourceStatus: StateResultsSourceStatus;
  readonly file: string | null;
};

export type StateAdapterCoverageAudit = {
  readonly state: string;
  readonly adapterCount: number;
  readonly crawlHostAdapterCount: number;
  readonly activeAdapterCount: number;
  readonly meetsMinimum: boolean;
  readonly adaptersNeeded: number;
};

export type LaneSummary = {
  readonly lane: PlannerLane;
  readonly totalUnits: number;
  readonly coveredUnits: number;
  readonly openGaps: number;
  readonly coverageRatio: number;
  readonly targetFloor: number;
  readonly gapToFloor: number;
  readonly meetsFloor: boolean;
};

export type DailyPlanWorkItem = {
  readonly rank: number;
  readonly lane: PlannerLane;
  readonly scope: string;
  readonly state: string;
  readonly currentCoverage: number;
  readonly targetFloor: number;
  readonly shortfallRatio: number;
  readonly openGaps: number;
  readonly itemsToFloor: number;
  readonly projectedLaneLift: number;
  readonly priorityScore: number;
  readonly action: string;
  readonly targets: readonly string[];
};

export type DailyGapPlan = {
  readonly targetFloor: number;
  readonly laneSummaries: readonly LaneSummary[];
  readonly filingBasics: {
    readonly statesScanned: number;
    readonly statesBelowFloor: number;
    readonly totalSlots: number;
    readonly nullSlots: number;
    readonly coverageRatio: number;
    readonly byState: readonly FilingBasicsStateAudit[];
  };
  readonly templates: {
    readonly statesScanned: number;
    readonly totalOffices: number;
    readonly missingPowers: number;
    readonly missingPay: number;
    readonly statesWithOpenPowersGap: readonly string[];
    readonly statesWithOpenPayGap: readonly string[];
    readonly powersCoverageRatio: number;
    readonly payCoverageRatio: number;
    readonly byState: readonly TemplateStateAudit[];
  };
  readonly fundingDonors: {
    readonly registeredAdapters: number;
    readonly liveReviewed: number;
    readonly draftUnreviewed: number;
    readonly missingDonorTable: number;
    readonly activationRatio: number;
    readonly byScope: readonly FundingDonorScopeAudit[];
  };
  readonly ownerSaves: {
    readonly total: number;
    readonly open: number;
    readonly closed: number;
    readonly closureRatio: number;
    readonly byCategory: readonly OwnerSaveCategorySummary[];
    readonly byState: readonly OwnerSaveStateSummary[];
  };
  readonly stateResults: {
    readonly totalStates: number;
    readonly fullParsers: number;
    readonly stubParsers: number;
    readonly missingStates: number;
    readonly coverageRatio: number;
    readonly stubStateCodes: readonly string[];
    readonly missingStateCodes: readonly string[];
    readonly byState: readonly StateResultsStateAudit[];
  };
  readonly stateAdapters: {
    readonly totalStates: number;
    readonly totalAdapterEntries: number;
    readonly statesMeetingMinimum: number;
    readonly minAdaptersPerState: number;
    readonly coverageRatio: number;
    readonly lowestCoveredStates: readonly StateAdapterCoverageAudit[];
    readonly byState: readonly StateAdapterCoverageAudit[];
  };
  readonly workQueue: readonly DailyPlanWorkItem[];
  /** Present when engine-spine office watches are provided or present in `pipeline-state/`. */
  readonly engineDispatch?: DailyEngineDispatchPlan;
};

export type RegisteredAdapterRef = {
  readonly id: string;
  readonly state: string;
  readonly scope?: string;
};

export type DailyPlanOptions = {
  readonly repoRoot?: string;
  readonly targetFloor?: number;
  readonly minAdaptersPerState?: number;
  readonly registeredAdapters?: readonly RegisteredAdapterRef[];
  readonly maxWorkItems?: number;
  readonly engineWatches?: readonly OfficeSpineWatch[];
  readonly siteHealth?: SiteHealthSnapshot | null;
  readonly turnoverWindows?: TurnoverWindowsFile;
  readonly today?: string;
};

const STATE_FILE_RE = /^([a-z]{2})(?:\.run-plan)?\.ts$/u;
const STATE_DIR_RE = /^[a-z]{2}$/u;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

function roundMetric(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function coverageOf(covered: number, total: number): number {
  if (total <= 0) return 1;
  return roundMetric(covered / total);
}

function itemsNeededForFloor(covered: number, total: number, floor: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.ceil(floor * total) - covered);
}

/**
 * Strips line comments, block comments, and string/template literals while preserving line breaks
 * so property-assignment scanning never matches prose inside quotes or comments.
 */
function stripCommentsAndStrings(source: string): string {
  let out = '';
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += quote;
      i += 1;
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      if (i < len) {
        out += quote;
        i += 1;
      }
      continue;
    }
    out += ch ?? '';
    i += 1;
  }
  return out;
}

const TRACK_FIELD_RE = /^\s*(fee|signatures|whereToFile|form|closesTime)\s*:\s*([^,\n}]+)/gmu;
const TYPE_ANNOTATION_RE =
  /^(?:Computed<|FeeRule|SignatureRule|LocalTime|string|null\s*\||readonly\b)/u;

function scanRulesSource(source: string): {
  feeNull: number;
  feeTotal: number;
  signaturesNull: number;
  signaturesTotal: number;
  whereToFileNull: number;
  whereToFileTotal: number;
  formNull: number;
  formTotal: number;
  closesTimeNull: number;
} {
  const cleaned = stripCommentsAndStrings(source);
  const counts = {
    feeNull: 0,
    feeTotal: 0,
    signaturesNull: 0,
    signaturesTotal: 0,
    whereToFileNull: 0,
    whereToFileTotal: 0,
    formNull: 0,
    formTotal: 0,
    closesTimeNull: 0,
  };

  for (const match of cleaned.matchAll(TRACK_FIELD_RE)) {
    const field = match[1];
    const rhs = (match[2] ?? '').trim();
    if (!field || !rhs || TYPE_ANNOTATION_RE.test(rhs)) continue;
    const isNull = rhs === 'null' || rhs === 'null as const';
    if (field === 'fee') {
      counts.feeTotal += 1;
      if (isNull) counts.feeNull += 1;
    } else if (field === 'signatures') {
      counts.signaturesTotal += 1;
      if (isNull) counts.signaturesNull += 1;
    } else if (field === 'whereToFile') {
      counts.whereToFileTotal += 1;
      if (isNull) counts.whereToFileNull += 1;
    } else if (field === 'form') {
      counts.formTotal += 1;
      if (isNull) counts.formNull += 1;
    } else if (field === 'closesTime') {
      if (isNull) counts.closesTimeNull += 1;
    }
  }
  return counts;
}

/**
 * Audits `packages/rules/src/states/` for filing-basics `null` density across all states.
 */
export async function auditFilingBasics(
  root: string,
  targetFloor = DEFAULT_TARGET_FLOOR,
): Promise<DailyGapPlan['filingBasics']> {
  const statesDir = join(root, 'packages', 'rules', 'src', 'states');
  if (!existsSync(statesDir)) {
    return {
      statesScanned: 0,
      statesBelowFloor: 0,
      totalSlots: 0,
      nullSlots: 0,
      coverageRatio: 1,
      byState: [],
    };
  }

  const entries = await readdir(statesDir, { withFileTypes: true });
  const filesByState = new Map<string, string[]>();
  const addFile = (state: string, relPath: string) => {
    const list = filesByState.get(state) ?? [];
    list.push(relPath);
    filesByState.set(state, list);
  };

  for (const entry of entries) {
    if (entry.isDirectory() && STATE_DIR_RE.test(entry.name)) {
      const state = entry.name.toUpperCase();
      const subDir = join(statesDir, entry.name);
      const subFiles = await readdir(subDir);
      for (const file of subFiles.sort(byteOrder)) {
        if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
        addFile(state, `packages/rules/src/states/${entry.name}/${file}`);
      }
      continue;
    }
    if (!entry.isFile() || entry.name.endsWith('.test.ts')) continue;
    const match = STATE_FILE_RE.exec(entry.name);
    if (match?.[1]) {
      addFile(match[1].toUpperCase(), `packages/rules/src/states/${entry.name}`);
    }
  }

  const byState: FilingBasicsStateAudit[] = [];
  let grandSlots = 0;
  let grandNulls = 0;

  for (const state of [...filesByState.keys()].sort(byteOrder)) {
    const relFiles = (filesByState.get(state) ?? []).sort(byteOrder);
    let feeNull = 0;
    let feeTotal = 0;
    let signaturesNull = 0;
    let signaturesTotal = 0;
    let whereToFileNull = 0;
    let whereToFileTotal = 0;
    let formNull = 0;
    let formTotal = 0;
    let closesTimeNull = 0;
    const gapFiles: FilingBasicsFileGap[] = [];

    for (const rel of relFiles) {
      const text = await readFile(join(root, rel), 'utf8');
      const scanned = scanRulesSource(text);
      feeNull += scanned.feeNull;
      feeTotal += scanned.feeTotal;
      signaturesNull += scanned.signaturesNull;
      signaturesTotal += scanned.signaturesTotal;
      whereToFileNull += scanned.whereToFileNull;
      whereToFileTotal += scanned.whereToFileTotal;
      formNull += scanned.formNull;
      formTotal += scanned.formTotal;
      closesTimeNull += scanned.closesTimeNull;

      const fileNull =
        scanned.feeNull + scanned.signaturesNull + scanned.whereToFileNull + scanned.formNull;
      const fileSlots =
        scanned.feeTotal + scanned.signaturesTotal + scanned.whereToFileTotal + scanned.formTotal;
      if (fileNull > 0) {
        gapFiles.push({
          file: rel,
          feeNull: scanned.feeNull,
          signaturesNull: scanned.signaturesNull,
          whereToFileNull: scanned.whereToFileNull,
          formNull: scanned.formNull,
          totalNull: fileNull,
          totalSlots: fileSlots,
        });
      }
    }

    const totalSlots = feeTotal + signaturesTotal + whereToFileTotal + formTotal;
    const nullSlots = feeNull + signaturesNull + whereToFileNull + formNull;
    const filledSlots = Math.max(0, totalSlots - nullSlots);
    const nullDensity = totalSlots > 0 ? roundMetric(nullSlots / totalSlots) : 0;
    const coverageRatio = coverageOf(filledSlots, totalSlots);
    const gapToFloor = itemsNeededForFloor(filledSlots, totalSlots, targetFloor);

    grandSlots += totalSlots;
    grandNulls += nullSlots;
    gapFiles.sort((a, b) => b.totalNull - a.totalNull || byteOrder(a.file, b.file));

    byState.push({
      state,
      filesScanned: relFiles.length,
      feeNull,
      feeTotal,
      signaturesNull,
      signaturesTotal,
      whereToFileNull,
      whereToFileTotal,
      formNull,
      formTotal,
      closesTimeNull,
      totalSlots,
      nullSlots,
      filledSlots,
      nullDensity,
      coverageRatio,
      gapToFloor,
      topGapFiles: gapFiles.slice(0, 5),
    });
  }

  byState.sort(
    (a, b) =>
      a.coverageRatio - b.coverageRatio || b.nullSlots - a.nullSlots || byteOrder(a.state, b.state),
  );

  return {
    statesScanned: byState.length,
    statesBelowFloor: byState.filter((s) => s.gapToFloor > 0).length,
    totalSlots: grandSlots,
    nullSlots: grandNulls,
    coverageRatio: coverageOf(grandSlots - grandNulls, grandSlots),
    byState,
  };
}

type RawOfficeLike = {
  readonly powers?: unknown;
  readonly pay?: unknown;
  readonly pay_range?: unknown;
  readonly placeholder?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectTemplateOffices(parsed: unknown): RawOfficeLike[] {
  if (!isRecord(parsed)) return [];
  const offices: RawOfficeLike[] = [];
  const pushList = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      if (isRecord(entry)) offices.push(entry);
    }
  };

  if (Array.isArray(parsed['government_types'])) {
    for (const gt of parsed['government_types']) {
      if (isRecord(gt)) pushList(gt['offices']);
    }
  }
  pushList(parsed['statewide']);
  pushList(parsed['legislature']);
  if (Array.isArray(parsed['special_districts'])) {
    for (const sd of parsed['special_districts']) {
      if (isRecord(sd)) pushList(sd['offices']);
    }
  }
  if (isRecord(parsed['party_committee'])) {
    pushList(parsed['party_committee']['offices']);
  }
  return offices;
}

/**
 * Audits `data/templates/` for missing `powers` and `pay` entries across all state templates.
 */
export async function auditTemplates(
  root: string,
  targetFloor = DEFAULT_TARGET_FLOOR,
): Promise<DailyGapPlan['templates']> {
  const templatesDir = join(root, 'data', 'templates');
  const scan = await scanTemplateDir(templatesDir);
  const stateEntries: {
    readonly state: string;
    readonly layout: 'folder' | 'flat';
    readonly files: readonly string[];
  }[] = [];

  const folderStates = new Set<string>();
  for (const folder of scan.folders) {
    if (!folder.complete) continue;
    folderStates.add(folder.state);
    const yamlFiles = folder.files
      .filter((name) => name.endsWith('.yaml'))
      .map((name) => `data/templates/${folder.state.toLowerCase()}/${name}`);
    stateEntries.push({ state: folder.state, layout: 'folder', files: yamlFiles });
  }
  for (const file of scan.files) {
    if (folderStates.has(file.state)) continue;
    stateEntries.push({
      state: file.state,
      layout: 'flat',
      files: [`data/templates/${file.name}`],
    });
  }
  stateEntries.sort((a, b) => byteOrder(a.state, b.state));

  const byState: TemplateStateAudit[] = [];
  let grandOffices = 0;
  let grandMissingPowers = 0;
  let grandMissingPay = 0;

  for (const entry of stateEntries) {
    let totalOffices = 0;
    let placeholderOffices = 0;
    let missingPowers = 0;
    let missingPay = 0;
    let localPayOffices = 0;
    let rulePayOffices = 0;
    let explicitPayOffices = 0;
    const gapFiles: TemplateFileGap[] = [];

    const fileContents = await Promise.all(
      entry.files.map(async (rel) => ({ rel, raw: await readFile(join(root, rel), 'utf8') })),
    );
    for (const { rel, raw } of fileContents) {
      const parsed: unknown = parseYaml(raw, { uniqueKeys: false });
      const offices = collectTemplateOffices(parsed);
      let fileMissingPowers = 0;
      let fileMissingPay = 0;

      for (const office of offices) {
        totalOffices += 1;
        if (office.placeholder === true) placeholderOffices += 1;

        const powers = office.powers;
        if (!Array.isArray(powers) || powers.length === 0) {
          missingPowers += 1;
          fileMissingPowers += 1;
        }

        const pay = office.pay;
        const payRange = office.pay_range;
        if ((pay === null || pay === undefined) && (payRange === null || payRange === undefined)) {
          missingPay += 1;
          fileMissingPay += 1;
        } else if (isRecord(pay) && pay['local'] === true) {
          localPayOffices += 1;
        } else if (isRecord(pay) && pay['rule'] === 'county_pay') {
          rulePayOffices += 1;
        } else {
          explicitPayOffices += 1;
        }
      }

      if (fileMissingPowers > 0 || fileMissingPay > 0) {
        gapFiles.push({
          file: rel,
          totalOffices: offices.length,
          missingPowers: fileMissingPowers,
          missingPay: fileMissingPay,
        });
      }
    }

    const powersCovered = Math.max(0, totalOffices - missingPowers);
    const payCovered = Math.max(0, totalOffices - missingPay);
    grandOffices += totalOffices;
    grandMissingPowers += missingPowers;
    grandMissingPay += missingPay;
    gapFiles.sort(
      (a, b) =>
        b.missingPowers + b.missingPay - (a.missingPowers + a.missingPay) ||
        byteOrder(a.file, b.file),
    );

    byState.push({
      state: entry.state,
      layout: entry.layout,
      filesScanned: entry.files.length,
      totalOffices,
      placeholderOffices,
      missingPowers,
      missingPay,
      localPayOffices,
      rulePayOffices,
      explicitPayOffices,
      powersCoverageRatio: coverageOf(powersCovered, totalOffices),
      payCoverageRatio: coverageOf(payCovered, totalOffices),
      powersGapToFloor: itemsNeededForFloor(powersCovered, totalOffices, targetFloor),
      payGapToFloor: itemsNeededForFloor(payCovered, totalOffices, targetFloor),
      hasOpenPowersGap: missingPowers > 0,
      hasOpenPayGap: missingPay > 0,
      gapFiles,
    });
  }

  byState.sort(
    (a, b) =>
      Math.min(a.powersCoverageRatio, a.payCoverageRatio) -
        Math.min(b.powersCoverageRatio, b.payCoverageRatio) ||
      b.missingPowers + b.missingPay - (a.missingPowers + a.missingPay) ||
      byteOrder(a.state, b.state),
  );

  return {
    statesScanned: byState.length,
    totalOffices: grandOffices,
    missingPowers: grandMissingPowers,
    missingPay: grandMissingPay,
    statesWithOpenPowersGap: byState
      .filter((s) => s.hasOpenPowersGap)
      .map((s) => s.state)
      .sort(byteOrder),
    statesWithOpenPayGap: byState
      .filter((s) => s.hasOpenPayGap)
      .map((s) => s.state)
      .sort(byteOrder),
    powersCoverageRatio: coverageOf(grandOffices - grandMissingPowers, grandOffices),
    payCoverageRatio: coverageOf(grandOffices - grandMissingPay, grandOffices),
    byState,
  };
}

/**
 * Audits `data/funding/states/<SCOPE>/donors.yaml` activation coverage against registered adapters.
 */
export async function auditFundingDonors(
  root: string,
  adapters: readonly RegisteredAdapterRef[] = STATE_ADAPTERS,
): Promise<DailyGapPlan['fundingDonors']> {
  const fundingStatesDir = join(root, 'data', 'funding', 'states');
  const byScope: FundingDonorScopeAudit[] = [];

  for (const adapter of adapters) {
    const scope = adapterScope(adapter);
    const scopeDir = join(fundingStatesDir, scope);
    const donorsPath = join(scopeDir, 'donors.yaml');
    const reportDatesPath = join(scopeDir, 'report-dates.yaml');
    const hasReportDates = existsSync(reportDatesPath);

    if (!existsSync(donorsPath)) {
      byScope.push({
        scope,
        state: adapter.state,
        adapterId: adapter.id,
        status: 'missing_donor_table',
        reviewedOn: null,
        donorCount: 0,
        hasReportDates,
      });
      continue;
    }

    const raw = await readFile(donorsPath, 'utf8');
    const parsed: unknown = parseYaml(raw);
    const reviewedRaw = isRecord(parsed) ? parsed['reviewed_on'] : null;
    const reviewedOn =
      typeof reviewedRaw === 'string' && ISO_DATE_RE.test(reviewedRaw) ? reviewedRaw : null;
    const donorsRaw = isRecord(parsed) ? parsed['donors'] : null;
    const donorCount = Array.isArray(donorsRaw) ? donorsRaw.length : 0;

    byScope.push({
      scope,
      state: adapter.state,
      adapterId: adapter.id,
      status: reviewedOn !== null ? 'live_reviewed' : 'draft_unreviewed',
      reviewedOn,
      donorCount,
      hasReportDates,
    });
  }

  const statusOrder: Readonly<Record<FundingDonorScopeStatus, number>> = {
    draft_unreviewed: 0,
    missing_donor_table: 1,
    live_reviewed: 2,
  };
  byScope.sort(
    (a, b) =>
      statusOrder[a.status] - statusOrder[b.status] ||
      Number(b.hasReportDates) - Number(a.hasReportDates) ||
      byteOrder(a.scope, b.scope),
  );

  const liveReviewed = byScope.filter((s) => s.status === 'live_reviewed').length;
  const draftUnreviewed = byScope.filter((s) => s.status === 'draft_unreviewed').length;
  const missingDonorTable = byScope.filter((s) => s.status === 'missing_donor_table').length;

  return {
    registeredAdapters: byScope.length,
    liveReviewed,
    draftUnreviewed,
    missingDonorTable,
    activationRatio: coverageOf(liveReviewed, byScope.length),
    byScope,
  };
}

function classifyOwnerSaveCategory(item: Record<string, unknown>): {
  readonly category: OwnerSaveCategory;
  readonly priority: OwnerSavePriority;
} {
  const seed = isRecord(item['seed']) ? item['seed'] : null;
  const seedKind = typeof seed?.['kind'] === 'string' ? seed['kind'] : 'none';
  const hasConsumer = isRecord(item['consumer']);

  if (seedKind === 'dataset') {
    return hasConsumer
      ? { category: 'dataset_with_consumer', priority: 'P0' }
      : { category: 'dataset_unwired', priority: 'P1' };
  }
  if (seedKind === 'form') {
    return hasConsumer
      ? { category: 'form_with_consumer', priority: 'P0' }
      : { category: 'form_unwired', priority: 'P1' };
  }
  return { category: 'reference_only', priority: 'P2' };
}

/**
 * Audits `data/owner-saves.yaml` open vs closed items by priority/category and state.
 */
export async function auditOwnerSaves(root: string): Promise<DailyGapPlan['ownerSaves']> {
  const path = join(root, 'data', OWNER_SAVES_FILE);
  if (!existsSync(path)) {
    return {
      total: 0,
      open: 0,
      closed: 0,
      closureRatio: 1,
      byCategory: [],
      byState: [],
    };
  }
  const raw = await readFile(path, 'utf8');
  const parsed: unknown = parseYaml(raw);
  const items = Array.isArray(parsed) ? parsed.filter(isRecord) : [];

  const categoryMeta: Readonly<Record<OwnerSaveCategory, OwnerSavePriority>> = {
    dataset_with_consumer: 'P0',
    form_with_consumer: 'P0',
    dataset_unwired: 'P1',
    form_unwired: 'P1',
    reference_only: 'P2',
  };
  const catOrder: readonly OwnerSaveCategory[] = [
    'dataset_with_consumer',
    'form_with_consumer',
    'dataset_unwired',
    'form_unwired',
    'reference_only',
  ];

  const catCounts = new Map<OwnerSaveCategory, { total: number; open: number; closed: number }>();
  const stateCounts = new Map<
    string,
    { total: number; open: number; closed: number; p0Open: number; p1Open: number; p2Open: number }
  >();

  let open = 0;
  let closed = 0;
  for (const item of items) {
    const isClosed = item['closed'] === true;
    const state = typeof item['state'] === 'string' ? item['state'].toUpperCase() : 'US';
    const { category, priority } = classifyOwnerSaveCategory(item);

    if (isClosed) closed += 1;
    else open += 1;

    const cc = catCounts.get(category) ?? { total: 0, open: 0, closed: 0 };
    cc.total += 1;
    if (isClosed) cc.closed += 1;
    else cc.open += 1;
    catCounts.set(category, cc);

    const sc = stateCounts.get(state) ?? {
      total: 0,
      open: 0,
      closed: 0,
      p0Open: 0,
      p1Open: 0,
      p2Open: 0,
    };
    sc.total += 1;
    if (isClosed) {
      sc.closed += 1;
    } else {
      sc.open += 1;
      if (priority === 'P0') sc.p0Open += 1;
      else if (priority === 'P1') sc.p1Open += 1;
      else sc.p2Open += 1;
    }
    stateCounts.set(state, sc);
  }

  const byCategory: OwnerSaveCategorySummary[] = catOrder
    .filter((cat) => catCounts.has(cat))
    .map((cat) => {
      const c = catCounts.get(cat) ?? { total: 0, open: 0, closed: 0 };
      return {
        category: cat,
        priority: categoryMeta[cat],
        total: c.total,
        open: c.open,
        closed: c.closed,
        closureRatio: coverageOf(c.closed, c.total),
      };
    });

  const byState: OwnerSaveStateSummary[] = [...stateCounts.entries()]
    .map(([state, sc]) => ({ state, ...sc }))
    .sort(
      (a, b) =>
        b.p0Open - a.p0Open ||
        b.p1Open - a.p1Open ||
        b.open - a.open ||
        byteOrder(a.state, b.state),
    );

  return {
    total: items.length,
    open,
    closed,
    closureRatio: coverageOf(closed, items.length),
    byCategory,
    byState,
  };
}

const STUB_PARSE_RE =
  /\bparse\s*\([^)]*\)[^{]*\{\s*return\s+Promise\.reject\s*\(\s*new\s+ResultsFormatError\b/su;
const SOURCE_STATUS_RE = /\bstatus\s*:\s*'(export|robots|terms)'/u;

/**
 * Audits `pipeline/sources/state-results/` across all 50 states and DC, classifying each state's
 * statewide certified results module as a full parser, a stub, or missing.
 */
export async function auditStateResults(root: string): Promise<DailyGapPlan['stateResults']> {
  const resultsDir = join(root, 'pipeline', 'sources', 'state-results');
  const stateCodes = PIPELINE_STATES.map((entry) => entry.code).sort(byteOrder);

  const byState: StateResultsStateAudit[] = [];
  let fullParsers = 0;
  let stubParsers = 0;
  let missingStates = 0;

  for (const state of stateCodes) {
    const rel = `pipeline/sources/state-results/${state.toLowerCase()}.ts`;
    const abs = join(resultsDir, `${state.toLowerCase()}.ts`);
    if (!existsSync(abs)) {
      missingStates += 1;
      byState.push({ state, status: 'missing', sourceStatus: 'missing', file: null });
      continue;
    }

    const raw = await readFile(abs, 'utf8');
    const cleaned = stripCommentsAndStrings(raw);
    const isStub = STUB_PARSE_RE.test(cleaned);
    const statusMatch = SOURCE_STATUS_RE.exec(raw);
    const sourceStatus: StateResultsSourceStatus =
      statusMatch?.[1] === 'export' || statusMatch?.[1] === 'robots' || statusMatch?.[1] === 'terms'
        ? statusMatch[1]
        : 'delegated';

    if (isStub) {
      stubParsers += 1;
      byState.push({ state, status: 'stub', sourceStatus, file: rel });
    } else {
      fullParsers += 1;
      byState.push({ state, status: 'full', sourceStatus, file: rel });
    }
  }

  const statusOrder: Readonly<Record<StateResultsParserStatus, number>> = {
    stub: 0,
    missing: 1,
    full: 2,
  };
  byState.sort(
    (a, b) => statusOrder[a.status] - statusOrder[b.status] || byteOrder(a.state, b.state),
  );

  return {
    totalStates: stateCodes.length,
    fullParsers,
    stubParsers,
    missingStates,
    coverageRatio: coverageOf(fullParsers, stateCodes.length),
    stubStateCodes: byState
      .filter((entry) => entry.status === 'stub')
      .map((entry) => entry.state)
      .sort(byteOrder),
    missingStateCodes: byState
      .filter((entry) => entry.status === 'missing')
      .map((entry) => entry.state)
      .sort(byteOrder),
    byState,
  };
}

/**
 * Audits `data/sources.yaml` for per-state open-data roster and party adapter coverage
 * (`fetch_class: adapter`) across all 50 states and DC, surfacing the lowest-covered states.
 */
export async function auditStateAdapters(
  root: string,
  minAdaptersPerState = DEFAULT_MIN_ADAPTERS_PER_STATE,
): Promise<DailyGapPlan['stateAdapters']> {
  const threshold = Math.max(1, Math.floor(minAdaptersPerState));
  const sourcesPath = join(root, 'data', 'sources.yaml');
  const stateCodes = PIPELINE_STATES.map((entry) => entry.code).sort(byteOrder);
  const stateSet = new Set<string>(stateCodes);

  const counts = new Map<
    string,
    { adapterCount: number; crawlHostAdapterCount: number; activeAdapterCount: number }
  >();
  for (const state of stateCodes) {
    counts.set(state, { adapterCount: 0, crawlHostAdapterCount: 0, activeAdapterCount: 0 });
  }

  let totalAdapterEntries = 0;
  if (existsSync(sourcesPath)) {
    const raw = await readFile(sourcesPath, 'utf8');
    const parsed: unknown = parseYaml(raw);
    const entries = Array.isArray(parsed) ? parsed.filter(isRecord) : [];
    for (const entry of entries) {
      if (entry['fetch_class'] !== 'adapter') continue;
      totalAdapterEntries += 1;
      const stateRaw = entry['state'];
      if (typeof stateRaw !== 'string') continue;
      const state = stateRaw.toUpperCase();
      if (!stateSet.has(state)) continue;
      const bucket = counts.get(state);
      if (!bucket) continue;
      bucket.adapterCount += 1;
      if (entry['kind'] === 'crawl_host') {
        bucket.crawlHostAdapterCount += 1;
      }
      const isInactive =
        entry['forbidden'] === true || entry['link_only'] === true || entry['adapter'] === 'none';
      if (!isInactive) {
        bucket.activeAdapterCount += 1;
      }
    }
  }

  const byState: StateAdapterCoverageAudit[] = stateCodes.map((state) => {
    const c = counts.get(state) ?? {
      adapterCount: 0,
      crawlHostAdapterCount: 0,
      activeAdapterCount: 0,
    };
    const meetsMinimum = c.adapterCount >= threshold;
    return {
      state,
      adapterCount: c.adapterCount,
      crawlHostAdapterCount: c.crawlHostAdapterCount,
      activeAdapterCount: c.activeAdapterCount,
      meetsMinimum,
      adaptersNeeded: Math.max(0, threshold - c.adapterCount),
    };
  });

  byState.sort(
    (a, b) =>
      a.adapterCount - b.adapterCount ||
      a.activeAdapterCount - b.activeAdapterCount ||
      byteOrder(a.state, b.state),
  );

  const statesMeetingMinimum = byState.filter((entry) => entry.meetsMinimum).length;
  const belowMinimum = byState.filter((entry) => !entry.meetsMinimum);

  return {
    totalStates: stateCodes.length,
    totalAdapterEntries,
    statesMeetingMinimum,
    minAdaptersPerState: threshold,
    coverageRatio: coverageOf(statesMeetingMinimum, stateCodes.length),
    lowestCoveredStates: belowMinimum.length > 0 ? belowMinimum : byState.slice(0, 10),
    byState,
  };
}

/**
 * Inspects the local repository across filing basics, templates (powers and pay), funding donor
 * activation, owner saves, certified state results parsers, and per-state open-data adapter
 * coverage, emitting a ranked daily work queue ordered by exact lift toward the target floor.
 */
export async function buildDailyPlan(options: DailyPlanOptions = {}): Promise<DailyGapPlan> {
  const root = options.repoRoot ?? defaultRepoRoot();
  const targetFloor = Math.min(1, Math.max(0.5, options.targetFloor ?? DEFAULT_TARGET_FLOOR));
  const minAdaptersPerState = Math.max(
    1,
    Math.floor(options.minAdaptersPerState ?? DEFAULT_MIN_ADAPTERS_PER_STATE),
  );
  const maxWorkItems = Math.max(1, Math.floor(options.maxWorkItems ?? 100));

  const [filingBasics, templates, fundingDonors, ownerSaves, stateResults, stateAdapters] =
    await Promise.all([
      auditFilingBasics(root, targetFloor),
      auditTemplates(root, targetFloor),
      auditFundingDonors(root, options.registeredAdapters),
      auditOwnerSaves(root),
      auditStateResults(root),
      auditStateAdapters(root, minAdaptersPerState),
    ]);

  const laneSummaries: LaneSummary[] = [
    {
      lane: 'filing-basics',
      totalUnits: filingBasics.totalSlots,
      coveredUnits: filingBasics.totalSlots - filingBasics.nullSlots,
      openGaps: filingBasics.nullSlots,
      coverageRatio: filingBasics.coverageRatio,
      targetFloor,
      gapToFloor: itemsNeededForFloor(
        filingBasics.totalSlots - filingBasics.nullSlots,
        filingBasics.totalSlots,
        targetFloor,
      ),
      meetsFloor: filingBasics.coverageRatio >= targetFloor,
    },
    {
      lane: 'templates-powers',
      totalUnits: templates.totalOffices,
      coveredUnits: templates.totalOffices - templates.missingPowers,
      openGaps: templates.missingPowers,
      coverageRatio: templates.powersCoverageRatio,
      targetFloor,
      gapToFloor: itemsNeededForFloor(
        templates.totalOffices - templates.missingPowers,
        templates.totalOffices,
        targetFloor,
      ),
      meetsFloor: templates.powersCoverageRatio >= targetFloor,
    },
    {
      lane: 'templates-pay',
      totalUnits: templates.totalOffices,
      coveredUnits: templates.totalOffices - templates.missingPay,
      openGaps: templates.missingPay,
      coverageRatio: templates.payCoverageRatio,
      targetFloor,
      gapToFloor: itemsNeededForFloor(
        templates.totalOffices - templates.missingPay,
        templates.totalOffices,
        targetFloor,
      ),
      meetsFloor: templates.payCoverageRatio >= targetFloor,
    },
    {
      lane: 'funding-donors',
      totalUnits: fundingDonors.registeredAdapters,
      coveredUnits: fundingDonors.liveReviewed,
      openGaps: fundingDonors.draftUnreviewed + fundingDonors.missingDonorTable,
      coverageRatio: fundingDonors.activationRatio,
      targetFloor,
      gapToFloor: itemsNeededForFloor(
        fundingDonors.liveReviewed,
        fundingDonors.registeredAdapters,
        targetFloor,
      ),
      meetsFloor: fundingDonors.activationRatio >= targetFloor,
    },
    {
      lane: 'owner-saves',
      totalUnits: ownerSaves.total,
      coveredUnits: ownerSaves.closed,
      openGaps: ownerSaves.open,
      coverageRatio: ownerSaves.closureRatio,
      targetFloor,
      gapToFloor: itemsNeededForFloor(ownerSaves.closed, ownerSaves.total, targetFloor),
      meetsFloor: ownerSaves.closureRatio >= targetFloor,
    },
    {
      lane: 'state-results',
      totalUnits: stateResults.totalStates,
      coveredUnits: stateResults.fullParsers,
      openGaps: stateResults.stubParsers + stateResults.missingStates,
      coverageRatio: stateResults.coverageRatio,
      targetFloor,
      gapToFloor: itemsNeededForFloor(
        stateResults.fullParsers,
        stateResults.totalStates,
        targetFloor,
      ),
      meetsFloor: stateResults.coverageRatio >= targetFloor,
    },
    {
      lane: 'state-adapters',
      totalUnits: stateAdapters.totalStates,
      coveredUnits: stateAdapters.statesMeetingMinimum,
      openGaps: stateAdapters.totalStates - stateAdapters.statesMeetingMinimum,
      coverageRatio: stateAdapters.coverageRatio,
      targetFloor,
      gapToFloor: itemsNeededForFloor(
        stateAdapters.statesMeetingMinimum,
        stateAdapters.totalStates,
        targetFloor,
      ),
      meetsFloor: stateAdapters.coverageRatio >= targetFloor,
    },
  ];

  const laneTotalByLane = new Map(laneSummaries.map((s) => [s.lane, Math.max(1, s.totalUnits)]));
  const laneShortfallByLane = new Map(
    laneSummaries.map((s) => [s.lane, Math.max(0, targetFloor - s.coverageRatio)]),
  );

  type UnrankedItem = Omit<DailyPlanWorkItem, 'rank'>;
  const candidates: UnrankedItem[] = [];

  const computeScore = (
    lane: PlannerLane,
    shortfallRatio: number,
    projectedLaneLift: number,
    itemsToFloor: number,
    bonusMultiplier = 1,
  ): number => {
    const laneShortfall = laneShortfallByLane.get(lane) ?? 0;
    const belowFloorBonus = itemsToFloor > 0 ? 1 : 0.15;
    // Exact lift toward the 95% floor weighted by both scope shortfall and national lane shortfall.
    const raw =
      belowFloorBonus *
      bonusMultiplier *
      (projectedLaneLift * (1 + shortfallRatio * 4 + laneShortfall * 4) + shortfallRatio * 0.05);
    return roundMetric(raw * 100);
  };

  // 1. Filing basics items by state.
  const fbTotal = laneTotalByLane.get('filing-basics') ?? 1;
  for (const st of filingBasics.byState) {
    if (st.nullSlots <= 0) continue;
    const shortfall = Math.max(0, roundMetric(targetFloor - st.coverageRatio));
    const lift = roundMetric(st.nullSlots / fbTotal);
    candidates.push({
      lane: 'filing-basics',
      scope: st.state,
      state: st.state,
      currentCoverage: st.coverageRatio,
      targetFloor,
      shortfallRatio: shortfall,
      openGaps: st.nullSlots,
      itemsToFloor: st.gapToFloor,
      projectedLaneLift: lift,
      priorityScore: computeScore('filing-basics', shortfall, lift, st.gapToFloor),
      action: `Fill ${String(st.nullSlots)} filing-basics nulls (fee: ${String(st.feeNull)}, signatures: ${String(st.signaturesNull)}, whereToFile: ${String(st.whereToFileNull)}, form: ${String(st.formNull)})`,
      targets: st.topGapFiles.map((f) => f.file),
    });
  }

  // 2. Template powers & pay items by state.
  const powersTotal = laneTotalByLane.get('templates-powers') ?? 1;
  const payTotal = laneTotalByLane.get('templates-pay') ?? 1;
  for (const st of templates.byState) {
    if (st.missingPowers > 0) {
      const shortfall = Math.max(0, roundMetric(targetFloor - st.powersCoverageRatio));
      const lift = roundMetric(st.missingPowers / powersTotal);
      candidates.push({
        lane: 'templates-powers',
        scope: st.state,
        state: st.state,
        currentCoverage: st.powersCoverageRatio,
        targetFloor,
        shortfallRatio: shortfall,
        openGaps: st.missingPowers,
        itemsToFloor: st.powersGapToFloor,
        projectedLaneLift: lift,
        priorityScore: computeScore('templates-powers', shortfall, lift, st.powersGapToFloor),
        action: `Add cited powers to ${String(st.missingPowers)} of ${String(st.totalOffices)} offices`,
        targets: st.gapFiles.filter((f) => f.missingPowers > 0).map((f) => f.file),
      });
    }
    if (st.missingPay > 0) {
      const shortfall = Math.max(0, roundMetric(targetFloor - st.payCoverageRatio));
      const lift = roundMetric(st.missingPay / payTotal);
      candidates.push({
        lane: 'templates-pay',
        scope: st.state,
        state: st.state,
        currentCoverage: st.payCoverageRatio,
        targetFloor,
        shortfallRatio: shortfall,
        openGaps: st.missingPay,
        itemsToFloor: st.payGapToFloor,
        projectedLaneLift: lift,
        priorityScore: computeScore('templates-pay', shortfall, lift, st.payGapToFloor),
        action: `Add cited pay/local pay status to ${String(st.missingPay)} of ${String(st.totalOffices)} offices`,
        targets: st.gapFiles.filter((f) => f.missingPay > 0).map((f) => f.file),
      });
    }
  }

  // 3. Funding donor activation items per remaining registered adapter scope.
  const donorTotal = laneTotalByLane.get('funding-donors') ?? 1;
  for (const sc of fundingDonors.byScope) {
    if (sc.status === 'live_reviewed') continue;
    const shortfall = targetFloor;
    const lift = roundMetric(1 / donorTotal);
    // Scopes that already have report-dates.yaml or a draft donors.yaml are fastest to activate.
    const readinessBonus = sc.status === 'draft_unreviewed' ? 1.25 : sc.hasReportDates ? 1.1 : 1;
    candidates.push({
      lane: 'funding-donors',
      scope: sc.scope,
      state: sc.state,
      currentCoverage: 0,
      targetFloor,
      shortfallRatio: shortfall,
      openGaps: 1,
      itemsToFloor: 1,
      projectedLaneLift: lift,
      priorityScore: computeScore('funding-donors', shortfall, lift, 1, readinessBonus),
      action:
        sc.status === 'draft_unreviewed'
          ? `Review draft donor table for ${sc.adapterId} (${String(sc.donorCount)} donors)`
          : `Create and review donor table for registered adapter ${sc.adapterId}`,
      targets: [`data/funding/states/${sc.scope}/donors.yaml`],
    });
  }

  // 4. Owner-saves open queue items by state (weighted by P0/P1 priority).
  const ownerTotal = laneTotalByLane.get('owner-saves') ?? 1;
  for (const st of ownerSaves.byState) {
    if (st.open <= 0) continue;
    const cov = coverageOf(st.closed, st.total);
    const shortfall = Math.max(0, roundMetric(targetFloor - cov));
    const lift = roundMetric(st.open / ownerTotal);
    const toFloor = itemsNeededForFloor(st.closed, st.total, targetFloor);
    const priorityBonus = st.p0Open > 0 ? 1.25 : st.p1Open > 0 ? 1.1 : 0.85;
    candidates.push({
      lane: 'owner-saves',
      scope: st.state,
      state: st.state,
      currentCoverage: cov,
      targetFloor,
      shortfallRatio: shortfall,
      openGaps: st.open,
      itemsToFloor: toFloor,
      projectedLaneLift: lift,
      priorityScore: computeScore('owner-saves', shortfall, lift, toFloor, priorityBonus),
      action: `Close ${String(st.open)} open owner-save items (P0: ${String(st.p0Open)}, P1: ${String(st.p1Open)}, P2: ${String(st.p2Open)})`,
      targets: [`data/${OWNER_SAVES_FILE}`],
    });
  }

  // 5. Certified state results parser gaps (stubs first due to readiness bonus, then missing).
  const resultsTotal = laneTotalByLane.get('state-results') ?? 1;
  for (const st of stateResults.byState) {
    if (st.status === 'full') continue;
    const shortfall = targetFloor;
    const lift = roundMetric(1 / resultsTotal);
    const readinessBonus = st.status === 'stub' ? 1.15 : 1;
    const targetFile = st.file ?? `pipeline/sources/state-results/${st.state.toLowerCase()}.ts`;
    candidates.push({
      lane: 'state-results',
      scope: st.state,
      state: st.state,
      currentCoverage: 0,
      targetFloor,
      shortfallRatio: shortfall,
      openGaps: 1,
      itemsToFloor: 1,
      projectedLaneLift: lift,
      priorityScore: computeScore('state-results', shortfall, lift, 1, readinessBonus),
      action:
        st.status === 'stub'
          ? `Replace ${st.sourceStatus} stub with certified results parser for ${st.state}`
          : `Build statewide certified results parser for ${st.state}`,
      targets: [targetFile],
    });
  }

  // 6. Lowest-covered states for open-data roster & party adapters.
  const adapterStatesTotal = laneTotalByLane.get('state-adapters') ?? 1;
  for (const st of stateAdapters.byState) {
    if (st.meetsMinimum) continue;
    const cov = coverageOf(st.adapterCount, stateAdapters.minAdaptersPerState);
    const shortfall = Math.max(0, roundMetric(targetFloor - cov));
    const lift = roundMetric(1 / adapterStatesTotal);
    const scarcityBonus = st.adapterCount === 0 ? 1.25 : st.adapterCount === 1 ? 1.1 : 1;
    candidates.push({
      lane: 'state-adapters',
      scope: st.state,
      state: st.state,
      currentCoverage: cov,
      targetFloor,
      shortfallRatio: shortfall,
      openGaps: st.adaptersNeeded,
      itemsToFloor: st.adaptersNeeded,
      projectedLaneLift: lift,
      priorityScore: computeScore(
        'state-adapters',
        shortfall,
        lift,
        st.adaptersNeeded,
        scarcityBonus,
      ),
      action: `Add ${String(st.adaptersNeeded)} open-data/party adapters for ${st.state} (currently ${String(st.adapterCount)}/${String(stateAdapters.minAdaptersPerState)})`,
      targets: ['data/sources.yaml'],
    });
  }

  candidates.sort(
    (a, b) =>
      b.priorityScore - a.priorityScore ||
      b.projectedLaneLift - a.projectedLaneLift ||
      b.shortfallRatio - a.shortfallRatio ||
      b.openGaps - a.openGaps ||
      byteOrder(a.lane, b.lane) ||
      byteOrder(a.scope, b.scope),
  );

  const workQueue: DailyPlanWorkItem[] = candidates
    .slice(0, maxWorkItems)
    .map((item, idx) => ({ rank: idx + 1, ...item }));

  let engineDispatch: DailyEngineDispatchPlan | undefined;
  let watches = options.engineWatches;
  if (watches === undefined) {
    const defaultWatchesPath = join(root, 'pipeline-state', 'engine-watches.json');
    if (existsSync(defaultWatchesPath)) {
      const raw: unknown = JSON.parse(await readFile(defaultWatchesPath, 'utf8'));
      watches = z.array(OfficeSpineWatchSchema).parse(raw);
    }
  }
  if (watches !== undefined) {
    const windows: TurnoverWindowsFile = options.turnoverWindows ??
      (await loadTurnoverWindows(join(root, 'data'))) ?? {
        schema_version: 1,
        verification_offsets_days: [...DEFAULT_POST_TURNOVER_OFFSETS_DAYS],
        windows: [],
      };
    const day = options.today ?? new Date().toISOString().slice(0, 10);
    engineDispatch = planDailyEngineDispatch(watches, options.siteHealth ?? null, windows, day);
  }

  return {
    targetFloor,
    laneSummaries,
    filingBasics,
    templates,
    fundingDonors,
    ownerSaves,
    stateResults,
    stateAdapters,
    workQueue,
    ...(engineDispatch !== undefined ? { engineDispatch } : {}),
  };
}

/**
 * Renders a concise Markdown report for the cross-lane 95% gap-closure plan.
 */
export function renderDailyPlanMarkdown(
  plan: DailyGapPlan,
  opts: { readonly topQueue?: number } = {},
): string {
  const topQueue = Math.max(1, Math.floor(opts.topQueue ?? 20));
  const floorPct = `${(plan.targetFloor * 100).toFixed(0)}%`;
  const lines: string[] = [
    `## Cross-Lane ${floorPct} Gap-Closure Plan`,
    '',
    '### Lane Scorecard',
    '',
    `| Lane | Covered | Total | Coverage | Open gaps | To ${floorPct} floor | Status |`,
    '|---|---:|---:|---:|---:|---:|---|',
  ];

  for (const lane of plan.laneSummaries) {
    lines.push(
      `| ${lane.lane} | ${String(lane.coveredUnits)} | ${String(lane.totalUnits)} | ${(lane.coverageRatio * 100).toFixed(1)}% | ${String(lane.openGaps)} | ${String(lane.gapToFloor)} | ${lane.meetsFloor ? 'meets-floor' : 'below-floor'} |`,
    );
  }

  lines.push(
    '',
    '### Top Prioritized Work Queue (Ordered by Lift Toward 95% Floor)',
    '',
    '| Rank | Lane | Scope | Coverage | Open gaps | Lane lift | Score | Action |',
    '|---:|---|---|---:|---:|---:|---:|---|',
  );

  for (const item of plan.workQueue.slice(0, topQueue)) {
    lines.push(
      `| ${String(item.rank)} | ${item.lane} | ${item.scope} | ${(item.currentCoverage * 100).toFixed(1)}% | ${String(item.openGaps)} | +${(item.projectedLaneLift * 100).toFixed(2)}% | ${item.priorityScore.toFixed(2)} | ${item.action} |`,
    );
  }

  lines.push(
    '',
    '### Owner Saves by Priority & Category',
    '',
    '| Priority | Category | Open | Closed | Total | Closure |',
    '|---|---|---:|---:|---:|---:|',
  );
  for (const cat of plan.ownerSaves.byCategory) {
    lines.push(
      `| ${cat.priority} | ${cat.category} | ${String(cat.open)} | ${String(cat.closed)} | ${String(cat.total)} | ${(cat.closureRatio * 100).toFixed(1)}% |`,
    );
  }

  lines.push(
    '',
    '### Certified State Results Parser Coverage',
    '',
    `- Full parsers: ${String(plan.stateResults.fullParsers)} / ${String(plan.stateResults.totalStates)} (${(plan.stateResults.coverageRatio * 100).toFixed(1)}%)`,
    `- Stubs (${String(plan.stateResults.stubParsers)}): ${plan.stateResults.stubStateCodes.join(', ') || 'none'}`,
    `- Missing (${String(plan.stateResults.missingStates)}): ${plan.stateResults.missingStateCodes.join(', ') || 'none'}`,
    '',
    `### Statewide Open-Data & Party Adapter Coverage (Target >= ${String(plan.stateAdapters.minAdaptersPerState)} per state)`,
    '',
    `Total adapter entries: ${String(plan.stateAdapters.totalAdapterEntries)} | States meeting minimum: ${String(plan.stateAdapters.statesMeetingMinimum)} / ${String(plan.stateAdapters.totalStates)} (${(plan.stateAdapters.coverageRatio * 100).toFixed(1)}%)`,
    '',
    '| State | Adapters | Crawl-host adapters | Active adapters | Needed |',
    '|---|---:|---:|---:|---:|',
  );
  for (const st of plan.stateAdapters.lowestCoveredStates.slice(0, 15)) {
    lines.push(
      `| ${st.state} | ${String(st.adapterCount)} | ${String(st.crawlHostAdapterCount)} | ${String(st.activeAdapterCount)} | ${String(st.adaptersNeeded)} |`,
    );
  }

  return lines.join('\n') + '\n';
}
