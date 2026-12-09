// Stage s05-finance-reports (PIPE-finance-reports): per state, the campaign-finance reports the
// candidates of each office level and type must file, dated from the state's elections of
// PIPE-expand step 8's window and the calendar reports of the window's years. The state's rules
// module gives its state, county and local reports, the FEC's rules the congressional ones. Each
// row is one (level, office-type set, election or calendar year, rule, due date); the API joins it
// to an office. The agency's published calendar (the module's fixture) is the second source (R2):
// a report it prints on the same date counts as an agreement, a declared conflict keeps both dates.
// The stage also makes a conditional request of every page the fixtures name, so a changed statute
// or calendar page is counted for re-grounding (D-945).
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BFinanceReportDeadlineSchema,
  ElectionKindSchema,
  IsoDateSchema,
  IsoInstantSchema,
  RefIdSchema,
  SafeUrlSchema,
  SlugSchema,
  financeReportSourceKey,
} from '@citizenrun/shared';
import type { BFinanceReportDeadline, FieldMetaRow } from '@citizenrun/shared';
import {
  addDays,
  federalFinanceRules,
  federalHolidays,
  financeReportsFor,
  financeRulesFor,
  rulesFor,
} from '@citizenrun/rules';
import type {
  FinanceElection,
  FinanceReportDue,
  FinanceReportRule,
  HolidayCalendar,
} from '@citizenrun/rules';
import { z } from 'zod';
import { RECORD_HOST_CLASSES } from '../lib/fetch/hosts.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import {
  FetcherUnavailableError,
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageRows,
} from '../lib/runner.ts';
import type { RunContext, StageId, StageModule, StageResult } from '../lib/runner.ts';
import { loadOfficeLevels } from './s10-derive.ts';
import { OFFICE_REFS_FILE } from './shared/office-ref.ts';
import { repoRoot } from './shared/repo.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';

export const FINANCE_REPORTS_STAGE: StageId = 's05-finance-reports';

/** The files this stage writes, by their `writeRows` names. */
export const S05_FINANCE_FILES = Object.freeze({
  reports: 'finance_report_deadlines',
  pages: 'pages',
  coverage: 'coverage',
});

export type FinanceLevel = 'federal' | 'state' | 'county' | 'local';
const FINANCE_LEVELS: ReadonlySet<string> = new Set(['federal', 'state', 'county', 'local']);

/** PIPE-expand step 8's window: from the year of today − 400 days to the year of today + 1,095 days. */
const WINDOW_BACK_DAYS = 400;
const WINDOW_AHEAD_DAYS = 1095;

/** The jurisdiction of the FEC's fixtures. */
const FEDERAL = 'US';

// --- inputs ---

/** The two office-ref columns this stage reads; the others are not parsed. */
const OfficeTypeRefSchema = z.object({ slug: SlugSchema, office_type_id: RefIdSchema });
/** The three B-elections columns this stage reads. */
const ElectionDateSchema = z.object({
  office_key: SlugSchema,
  election_date: IsoDateSchema,
  kind: ElectionKindSchema,
});

export type FinanceOffice = {
  readonly slug: string;
  readonly officeTypeId: string;
};
export type FinanceElectionRow = z.infer<typeof ElectionDateSchema>;

/**
 * An agency's published calendar as `packages/rules/src/finance/__fixtures__/<st>-<cycle>.json`
 * saves it (PIPE-finance-reports), read as data: the parts this stage compares and cites.
 */
export const FinanceFixtureFileSchema = z.object({
  jurisdiction: z.string().regex(/^[A-Z]{2}$/),
  cycle: z.int(),
  calendar: z.enum(['read', 'refused']),
  sources: z.array(
    z.object({
      id: z.string().min(1),
      url: SafeUrlSchema,
      retrievedOn: IsoDateSchema,
      sha256: z.string(),
    }),
  ),
  reports: z.array(
    z.object({
      source: z.string().min(1),
      label: z.string().min(1),
      state: z.string().nullable(),
      rule: z.string().min(1),
      election: z.object({ date: IsoDateSchema, kind: ElectionKindSchema }).nullable(),
      dueOn: IsoDateSchema,
      periodEnd: IsoDateSchema.nullable(),
    }),
  ),
  conflicts: z.array(
    z.object({
      rule: z.string().min(1),
      label: z.string().min(1),
      computed: IsoDateSchema.nullable(),
      published: IsoDateSchema,
    }),
  ),
});
export type FinanceFixtureFile = z.infer<typeof FinanceFixtureFileSchema>;

const FIXTURE_NAME = /^([a-z]{2})-(\d{4})\.json$/;

/** Every finance fixture of a jurisdiction (`US` for the FEC's), by cycle; none without a folder. */
export async function loadFinanceFixtures(
  root: string,
  jurisdiction: string,
): Promise<readonly FinanceFixtureFile[]> {
  const dir = join(root, 'packages', 'rules', 'src', 'finance', '__fixtures__');
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
  const out: FinanceFixtureFile[] = [];
  for (const name of names.sort()) {
    const match = FIXTURE_NAME.exec(name);
    if (match?.[1] !== jurisdiction.toLowerCase()) continue;
    const raw: unknown = JSON.parse(await readFile(join(dir, name), 'utf8'));
    out.push(FinanceFixtureFileSchema.parse(raw));
  }
  return out.sort((a, b) => a.cycle - b.cycle);
}

// --- the rows ---

/** One rules family the stage applies: the state's module or the FEC's. */
type Family = {
  readonly jurisdiction: string;
  readonly rules: readonly FinanceReportRule[];
  readonly holidays: (year: number) => HolidayCalendar;
  readonly fixtures: readonly FinanceFixtureFile[];
};

export type FinanceRowsInput = {
  readonly state: string;
  readonly now: Date;
  readonly years: readonly number[];
  readonly offices: readonly FinanceOffice[];
  readonly elections: readonly FinanceElectionRow[];
  /** Each office type's level (`data/office-types.yaml`). */
  readonly levels: ReadonlyMap<string, string>;
  /** The state's module; null when its statute has not been read. */
  readonly stateRules: readonly FinanceReportRule[] | null;
  readonly federalRules: readonly FinanceReportRule[];
  readonly stateHolidays: (year: number) => HolidayCalendar;
  readonly stateFixtures: readonly FinanceFixtureFile[];
  readonly federalFixtures: readonly FinanceFixtureFile[];
};

export type FinanceRowsOutput = {
  readonly rows: readonly BFinanceReportDeadline[];
  readonly invalid: number;
  readonly counts: Readonly<Record<string, number>>;
  /** The jurisdictions whose rules gave a row: `US` and, or, the state. */
  readonly used: ReadonlySet<string>;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

function applies(rule: FinanceReportRule, level: FinanceLevel, officeTypeId: string): boolean {
  const { levels, officeTypeIds } = rule.appliesTo;
  return levels.includes(level) && (officeTypeIds === null || officeTypeIds.includes(officeTypeId));
}

/**
 * A statute quoted over several paragraphs keeps its words with each run of line breaks and other
 * control characters made one space, because a bundle text field holds none.
 */
export function oneLine(text: string): string {
  let out = '';
  let gap = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      gap = true;
      continue;
    }
    if (gap && out !== '' && !out.endsWith(' ') && text[i] !== ' ') out += ' ';
    gap = false;
    out += text[i] ?? '';
  }
  return out.trim();
}

function dayStart(date: string): string {
  return `${date}T00:00:00.000Z`;
}

/** The published row of the same report, its calendar URL and whether it agrees (R2). */
type CalendarReading = {
  readonly agrees: boolean;
  readonly url: string;
  readonly published: string;
  readonly label: string;
  readonly retrievedOn: string;
};

function calendarReading(
  report: FinanceReportDue,
  state: string,
  fixtures: readonly FinanceFixtureFile[],
): CalendarReading | null {
  for (const fixture of fixtures) {
    if (fixture.calendar !== 'read') continue;
    const row = fixture.reports.find(
      (r) =>
        r.rule === report.ruleId &&
        (r.state === null || r.state === state) &&
        (report.election === null
          ? r.election === null && yearOf(r.dueOn) === yearOf(report.dueOn)
          : r.election !== null &&
            r.election.date === report.election.date &&
            r.election.kind === report.election.kind),
    );
    if (row === undefined) continue;
    const source = fixture.sources.find((s) => s.id === row.source);
    if (source === undefined) continue;
    const declared = fixture.conflicts.some(
      (c) => c.rule === row.rule && c.label === row.label && c.published === row.dueOn,
    );
    const samePeriod =
      row.periodEnd === null || report.periodEnd === null || row.periodEnd === report.periodEnd;
    return {
      agrees: !declared && row.dueOn === report.dueOn && samePeriod,
      url: source.url,
      published: row.dueOn,
      label: row.label,
      retrievedOn: source.retrievedOn,
    };
  }
  return null;
}

/** When the rule's statute was last read: its page in the fixtures, else any fixture source. */
function groundedOn(
  report: FinanceReportDue,
  fixtures: readonly FinanceFixtureFile[],
): string | null {
  let statute: string | null = null;
  let any: string | null = null;
  for (const source of fixtures.flatMap((fixture) => fixture.sources)) {
    if (any === null || source.retrievedOn > any) any = source.retrievedOn;
    if (
      source.url === report.citation.sourceUrl &&
      (statute === null || source.retrievedOn > statute)
    ) {
      statute = source.retrievedOn;
    }
  }
  return statute ?? any;
}

function reportRow(
  report: FinanceReportDue,
  level: FinanceLevel,
  family: Family,
  state: string,
  now: Date,
): Record<string, unknown> {
  const reading = calendarReading(report, state, family.fixtures);
  const grounded = groundedOn(report, family.fixtures);
  const checkedAt = grounded === null ? now.toISOString() : dayStart(grounded);
  const agrees = reading === null ? null : reading.agrees;
  const meta: FieldMetaRow = {
    source_url: report.citation.sourceUrl,
    quote: oneLine(report.citation.quote),
    confidence: agrees === true ? 'high' : agrees === null ? 'medium' : 'low',
    checked_at: checkedAt,
    rule_citation: report.citation.citation,
    ...(reading !== null && reading.agrees ? { second_source_url: reading.url } : {}),
    ...(reading !== null && !reading.agrees
      ? {
          conflict: [
            {
              value: reading.published,
              source_url: reading.url,
              quote: oneLine(reading.label),
              checked_at: dayStart(reading.retrievedOn),
            },
          ],
        }
      : {}),
  };
  const parts = {
    state,
    level,
    election_date: report.election?.date ?? null,
    election_kind: report.election?.kind ?? null,
    rule_id: report.ruleId,
    due_on: report.dueOn,
  };
  return {
    source_key: financeReportSourceKey(parts),
    ...parts,
    office_type_ids:
      report.appliesTo.officeTypeIds === null ? null : [...report.appliesTo.officeTypeIds],
    name: report.name,
    period_start: report.periodStart,
    period_end: report.periodEnd,
    filed_with: report.filedWith,
    agency_name: report.agencyName,
    citation: report.citation.citation,
    source_url: report.citation.sourceUrl,
    quote: oneLine(report.citation.quote),
    calendar_source_url: reading?.url ?? null,
    calendar_agrees: agrees,
    checked_at: checkedAt,
    field_meta: { due_on: meta },
  };
}

function bump(counts: Record<string, number>, name: string, by = 1): void {
  counts[name] = (counts[name] ?? 0) + by;
}

/**
 * Pure: the report rows of one state. Offices are grouped by level and office type; each group's
 * elections and the window's years go through `financeReportsFor` with the rules of the state's
 * module (and, for congressional offices, the FEC's) that apply to the group. A row is keyed by
 * level, election, rule and due date, so every group that gives the same report gives one row.
 * A `null` state module gives no state, county or local row.
 */
export function financeReportRows(input: FinanceRowsInput): FinanceRowsOutput {
  const counts: Record<string, number> = {};
  if (input.stateRules === null) counts['state_module_not_known'] = 1;
  const families: Family[] = [
    ...(input.stateRules === null
      ? []
      : [
          {
            jurisdiction: input.state,
            rules: input.stateRules,
            holidays: input.stateHolidays,
            fixtures: input.stateFixtures,
          },
        ]),
    {
      jurisdiction: FEDERAL,
      rules: input.federalRules,
      holidays: (year: number) => ({ state: FEDERAL, year, holidays: federalHolidays(year) }),
      fixtures: input.federalFixtures,
    },
  ];

  const electionsBySlug = new Map<string, FinanceElection[]>();
  for (const election of input.elections) {
    const list = electionsBySlug.get(election.office_key) ?? [];
    list.push({ date: election.election_date, kind: election.kind });
    electionsBySlug.set(election.office_key, list);
  }
  type Group = {
    level: FinanceLevel;
    officeTypeId: string;
    offices: number;
    elections: Map<string, FinanceElection>;
  };
  const groups = new Map<string, Group>();
  const seenSlugs = new Set<string>();
  for (const office of input.offices) {
    if (seenSlugs.has(office.slug)) continue;
    seenSlugs.add(office.slug);
    const level = input.levels.get(office.officeTypeId);
    if (level === undefined || !FINANCE_LEVELS.has(level)) {
      bump(counts, 'offices_other_level');
      continue;
    }
    const key = `${level}|${office.officeTypeId}`;
    const group = groups.get(key) ?? {
      level: level as FinanceLevel,
      officeTypeId: office.officeTypeId,
      offices: 0,
      elections: new Map<string, FinanceElection>(),
    };
    group.offices += 1;
    for (const election of electionsBySlug.get(office.slug) ?? []) {
      group.elections.set(`${election.date}|${election.kind}`, election);
    }
    groups.set(key, group);
    bump(counts, `offices_${level}`);
  }

  const rows = new Map<string, BFinanceReportDeadline>();
  const used = new Set<string>();
  let invalid = 0;
  for (const key of [...groups.keys()].sort(byteOrder)) {
    const group = groups.get(key);
    if (group === undefined) continue;
    const elections = [...group.elections.values()];
    let gave = false;
    for (const family of families) {
      const rules = family.rules.filter((rule) => applies(rule, group.level, group.officeTypeId));
      if (rules.length === 0) continue;
      const reports = financeReportsFor(rules, elections, input.years, {
        holidays: family.holidays,
      });
      for (const report of reports) {
        gave = true;
        used.add(family.jurisdiction);
        const parsed = BFinanceReportDeadlineSchema.safeParse(
          reportRow(report, group.level, family, input.state, input.now),
        );
        if (!parsed.success) {
          invalid += 1;
          continue;
        }
        if (!rows.has(parsed.data.source_key)) rows.set(parsed.data.source_key, parsed.data);
      }
    }
    if (gave) bump(counts, `offices_with_reports_${group.level}`, group.offices);
  }
  const sorted = [...rows.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
  for (const row of sorted) {
    bump(counts, `rows_${row.level}`);
    bump(
      counts,
      row.calendar_agrees === null
        ? 'rows_calendar_unknown'
        : row.calendar_agrees
          ? 'rows_calendar_agrees'
          : 'rows_calendar_conflict',
    );
  }
  if (invalid > 0) counts['rows_invalid'] = invalid;
  return { rows: sorted, invalid, counts, used };
}

/** The years of PIPE-expand step 8's window around `today`. */
export function windowYears(today: string): number[] {
  const first = yearOf(addDays(today, -WINDOW_BACK_DAYS));
  const last = yearOf(addDays(today, WINDOW_AHEAD_DAYS));
  const years: number[] = [];
  for (let year = first; year <= last; year += 1) years.push(year);
  return years;
}

// --- the page check ---

/** One page a fixture names, as the last conditional request found it (the `pages` file). */
export const FinancePageRowSchema = z.strictObject({
  url: SafeUrlSchema,
  etag: z.string().max(500).nullable(),
  last_modified: z.string().max(100).nullable(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  /** The body differs from the one the fixture recorded; null when never read. */
  changed: z.boolean().nullable(),
  checked_at: IsoInstantSchema,
});
export type FinancePageRow = z.infer<typeof FinancePageRowSchema>;

/** The answer to one page's request, shared by every state of a run that names the page. */
type PageAnswer = FetchResult | 'failed' | 'unavailable';
const pageAnswers = new WeakMap<RunContext, Map<string, Promise<PageAnswer>>>();

function askPage(
  ctx: RunContext,
  state: string,
  url: string,
  previous: FinancePageRow | undefined,
): Promise<PageAnswer> {
  let answers = pageAnswers.get(ctx);
  if (answers === undefined) {
    answers = new Map();
    pageAnswers.set(ctx, answers);
  }
  const known = answers.get(url);
  if (known !== undefined) return known;
  const conditional =
    previous === undefined || previous.sha256 === null
      ? {}
      : { conditional: { etag: previous.etag, lastModified: previous.last_modified } };
  // A records host keeps its own class (the FEC's pages are fetched as `dataset`).
  const fetchClass = RECORD_HOST_CLASSES[new URL(url).hostname.toLowerCase()] ?? 'crawl';
  const asked = ctx.fetcher.fetch({ url, class: fetchClass, state, ...conditional }).then(
    (result): PageAnswer => result,
    (error: unknown): PageAnswer => {
      if (error instanceof FetcherUnavailableError) return 'unavailable';
      ctx.log.warn('finance_reports.page_failed', {
        host: new URL(url).hostname,
        error: error instanceof Error ? error.name : 'unknown',
      });
      return 'failed';
    },
  );
  answers.set(url, asked);
  return asked;
}

/**
 * A conditional request of each page: a new body is compared with the SHA-256 the fixture
 * recorded; "not modified" keeps the last finding; a refusal or an error keeps the last row.
 */
async function checkPages(
  ctx: RunContext,
  state: string,
  pages: ReadonlyMap<string, string>,
  previous: ReadonlyMap<string, FinancePageRow>,
  counts: Record<string, number>,
): Promise<FinancePageRow[]> {
  const out: FinancePageRow[] = [];
  const now = ctx.now.toISOString();
  for (const [url, recorded] of [...pages].sort(([a], [b]) => byteOrder(a, b))) {
    const last = previous.get(url);
    const answer = await askPage(ctx, state, url, last);
    if (
      answer === 'unavailable' ||
      answer === 'failed' ||
      (answer.kind !== 'ok' && answer.kind !== 'not_modified')
    ) {
      bump(counts, answer === 'unavailable' ? 'pages_not_checked' : 'pages_failed');
      if (typeof answer !== 'string') {
        ctx.log.warn('finance_reports.page_refused', {
          host: new URL(url).hostname,
          kind: answer.kind,
          ...('reason' in answer ? { reason: answer.reason } : {}),
        });
      }
      if (last !== undefined) out.push(last);
      continue;
    }
    if (answer.kind === 'not_modified') {
      bump(counts, 'pages_not_modified');
      const row: FinancePageRow =
        last === undefined
          ? { url, etag: null, last_modified: null, sha256: null, changed: null, checked_at: now }
          : { ...last, checked_at: now };
      if (row.changed === true) bump(counts, 'pages_changed');
      out.push(row);
      continue;
    }
    const changed = answer.sha256 !== recorded;
    bump(counts, 'pages_read');
    if (changed) bump(counts, 'pages_changed');
    out.push({
      url,
      etag: answer.etag,
      last_modified: answer.lastModified,
      sha256: answer.sha256,
      changed,
      checked_at: now,
    });
  }
  return out;
}

/** Each page the fixtures name and the newest SHA-256 they recorded for it. */
function fixturePages(fixtures: readonly FinanceFixtureFile[]): Map<string, string> {
  const newest = new Map<string, { sha256: string; on: string }>();
  for (const source of fixtures.flatMap((fixture) => fixture.sources)) {
    const known = newest.get(source.url);
    if (known === undefined || source.retrievedOn >= known.on) {
      newest.set(source.url, { sha256: source.sha256, on: source.retrievedOn });
    }
  }
  return new Map([...newest].map(([url, { sha256 }]) => [url, sha256]));
}

async function previousPages(ctx: RunContext, state: string): Promise<Map<string, FinancePageRow>> {
  const rows = new Map<string, FinancePageRow>();
  try {
    for await (const row of readStageRows(
      ctx.bucket,
      FINANCE_REPORTS_STAGE,
      state,
      S05_FINANCE_FILES.pages,
      FinancePageRowSchema,
    )) {
      rows.set(row.url, row);
    }
  } catch (error) {
    if (error instanceof StageOutputMissingError || error instanceof StageOutputMismatchError) {
      return new Map();
    }
    throw error;
  }
  return rows;
}

// --- the stage ---

/** A state with no complete stage 4 output, or one that lists no elections file. */
export class FinanceReportsInputMissing extends Error {
  override readonly name = 'FinanceReportsInputMissing';

  constructor(state: string) {
    super(`the state ${state} has no complete s04-expand elections output`);
  }
}

export type S05FinanceDeps = {
  readonly financeRulesFor: (state: string) => readonly FinanceReportRule[] | null;
  readonly federalRules: readonly FinanceReportRule[];
  /** The state's holiday calendar; null when the state has no rules module (federal holidays then). */
  readonly holidaysFor: (state: string) => ((year: number) => HolidayCalendar) | null;
  readonly officeLevels: () => Promise<ReadonlyMap<string, string>>;
  readonly fixtures: (jurisdiction: string) => Promise<readonly FinanceFixtureFile[]>;
};

const CoverageRowSchema = z.strictObject({
  name: z.string().min(1).max(200),
  value: z.int().min(0),
});

/** The holidays of a state, else the federal ones (counted `holidays_federal_fallback`). */
function holidaysOf(
  deps: S05FinanceDeps,
  state: string,
  counts: Record<string, number>,
): (year: number) => HolidayCalendar {
  const federal = (year: number): HolidayCalendar => ({
    state,
    year,
    holidays: federalHolidays(year),
  });
  const own = deps.holidaysFor(state);
  if (own === null) {
    counts['holidays_federal_fallback'] = 1;
    return federal;
  }
  return (year) => {
    try {
      return own(year);
    } catch (error) {
      if (error instanceof RangeError) return federal(year);
      throw error;
    }
  };
}

/** The finance-reports stage with the modules `deps` gives. */
export function makeS05FinanceReports(deps: S05FinanceDeps): StageModule {
  return {
    id: FINANCE_REPORTS_STAGE,
    milestone: 2,
    blockingChecks: [],
    async states(ctx) {
      return (await listStageStates(ctx, 's04-expand')).filter((state) => state !== FEDERAL);
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const expandElections = await loadStageRows(
        ctx,
        's04-expand',
        state,
        'elections',
        ElectionDateSchema,
      );
      if (expandElections === null) throw new FinanceReportsInputMissing(state);
      const knownElections =
        (await loadStageRows(ctx, 's02-known', state, 'elections', ElectionDateSchema)) ?? [];
      const offices: FinanceOffice[] = [];
      for (const stage of ['s02-known', 's02-coops', 's04-expand'] as const) {
        for (const ref of (await loadStageRows(
          ctx,
          stage,
          state,
          OFFICE_REFS_FILE,
          OfficeTypeRefSchema,
        )) ?? []) {
          offices.push({ slug: ref.slug, officeTypeId: ref.office_type_id });
        }
      }
      const counts: Record<string, number> = {};
      const stateFixtures = await deps.fixtures(state);
      const federalFixtures = await deps.fixtures(FEDERAL);
      const output = financeReportRows({
        state,
        now: ctx.now,
        years: windowYears(ctx.today),
        offices,
        elections: [...expandElections, ...knownElections],
        levels: await deps.officeLevels(),
        stateRules: deps.financeRulesFor(state),
        federalRules: deps.federalRules,
        stateHolidays: holidaysOf(deps, state, counts),
        stateFixtures,
        federalFixtures,
      });
      for (const [name, value] of Object.entries(output.counts)) bump(counts, name, value);

      // The pages of the fixtures of every family that gave a row.
      const pages = new Map<string, string>();
      for (const [jurisdiction, fixtures] of [
        [state, stateFixtures],
        [FEDERAL, federalFixtures],
      ] as const) {
        if (!output.used.has(jurisdiction)) continue;
        for (const [url, sha] of fixturePages(fixtures)) pages.set(url, sha);
      }
      const pageRows = await checkPages(ctx, state, pages, await previousPages(ctx, state), counts);

      const files = [
        await opts.out.writeRows(S05_FINANCE_FILES.reports, output.rows),
        await opts.out.writeRows(S05_FINANCE_FILES.pages, pageRows),
        await opts.out.writeRows(
          S05_FINANCE_FILES.coverage,
          Object.entries(counts)
            .sort(([a], [b]) => byteOrder(a, b))
            .map(([name, value]) => CoverageRowSchema.parse({ name, value })),
        ),
      ];
      ctx.log.info('finance_reports.state', {
        state,
        rows: output.rows.length,
        invalid: output.invalid,
        moduleKnown: deps.financeRulesFor(state) !== null,
        pages: pages.size,
        pagesRead: counts['pages_read'] ?? 0,
        pagesNotModified: counts['pages_not_modified'] ?? 0,
        pagesFailed: counts['pages_failed'] ?? 0,
        pagesNotChecked: counts['pages_not_checked'] ?? 0,
        pagesChanged: counts['pages_changed'] ?? 0,
      });
      return {
        files,
        checks: [
          {
            name: `finance_reports_valid:${state}`,
            passed: output.invalid === 0,
            detail: `${String(output.invalid)} report rows failed B-finance_report_deadlines and were left out`,
          },
          {
            name: `finance_pages_unchanged:${state}`,
            passed: (counts['pages_changed'] ?? 0) === 0,
            detail: `${String(counts['pages_changed'] ?? 0)} of ${String(pages.size)} statute and calendar pages differ from the fixtures`,
          },
        ],
        datasets: {},
      };
    },
  };
}

/** Every finance fixture of the repository, read once per jurisdiction. */
function repositoryFixtures(): (jurisdiction: string) => Promise<readonly FinanceFixtureFile[]> {
  const cache = new Map<string, Promise<readonly FinanceFixtureFile[]>>();
  return (jurisdiction) => {
    let found = cache.get(jurisdiction);
    if (found === undefined) {
      found = loadFinanceFixtures(repoRoot(), jurisdiction);
      cache.set(jurisdiction, found);
    }
    return found;
  };
}

/** The stage module the command line runs: the registered finance modules and the FEC's rules. */
export const s05FinanceReports: StageModule = makeS05FinanceReports({
  financeRulesFor,
  federalRules: federalFinanceRules,
  holidaysFor: (state) => {
    const rules = rulesFor(state);
    return rules === null ? null : (year) => rules.holidays(year);
  },
  officeLevels: loadOfficeLevels,
  fixtures: repositoryFixtures(),
});
