// Stage 6, the crawl (PIPE-crawl-extract, PIPE-page-selection, PIPE-text-extract; D-320): each
// validated website of a state in order of filing-window urgency and population, the template's
// calendar and statewide roster pages, the registered pages of the state's governing bodies
// (D-1017 B1), the page index, the state's current text units and the incoming queue entries the
// AI commands merge. It needs no AI key and never writes the queue.
import { gunzipSync } from 'node:zlib';
import { CONTEST_FIELDS, EXTRACTION_FIELDS } from '@citizenrun/ai';
import type { ExtractionField } from '@citizenrun/ai';
import { BFilingTrackSchema, effectiveOpeningDate } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { recentFailures, registeredRotation, saveFailures } from '../crawlers/body-rotation.ts';
import { discoverSite, fetchPage, refusalOf, refusalReason } from '../crawlers/discover.ts';
import type { FetchedPage } from '../crawlers/discover.ts';
import { readCrawlInputs } from '../crawlers/inputs.ts';
import type { CrawlInputs } from '../crawlers/inputs.ts';
import {
  approvedSchoolPage,
  storedSchoolShell,
  renderedSchoolPage,
} from '../crawlers/school-shell.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { indexRow, writePageIndex } from '../crawlers/page-index.ts';
import { readBodyPage, readByCode } from '../crawlers/parsers/bodies/index.ts';
import { HOST_PARSERS } from '../crawlers/parsers/index.ts';
import type { HostParser } from '../crawlers/parsers/index.ts';
import type { GoverningBodyRole, GoverningBodyRow } from '../crawl/registry-schema.ts';
import {
  contestRefsFor,
  officeRefsBySlug,
  officeRefsFor,
  toQueueRefs,
  urgencyDays,
} from '../crawlers/refs.ts';
import type { ContestScope } from '../crawlers/refs.ts';
import { pageKindOf, selectPages, splitByParser } from '../crawlers/select.ts';
import { pageText, unitsForPage } from '../crawlers/units.ts';
import type { KeptPage, PageText } from '../crawlers/units.ts';
import { QueueEntrySchema, queueKey, unionEntries, writeIncoming } from '../extract/queue.ts';
import type { QueueEntry } from '../extract/queue.ts';
import { S06_CRAWL_FILES } from '../extract/stage6-files.ts';
import type { PageIndexRow, UnitRow } from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { SCHOOL_ASSETS } from '../lib/fetch/school-page.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { prioritizeBodies, readPriorities } from '../ops/office-priority.ts';
import { loadStateBodies, resolveBodyOffices } from './local/bodies.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';

/** Inside the job's 360-minute limit, leaving time to write the outputs. */
export const DEFAULT_CRAWL_BUDGET_MINUTES = 330;
export const CRAWL_CHECK = 'crawl';

export type S06CrawlDeps = {
  readonly budgetMs: number;
  /** A catch-up pass skips general discovery and rebuilds its previous selections. */
  readonly registeredOnly?: boolean;
  readonly clock: { now(): number };
  readonly dryRun: boolean;
  /** The code parsers by host; the registered (empty) map unless a test gives one. */
  readonly parsers?: ReadonlyMap<string, HostParser>;
  /** The state's governing bodies; `loadStateBodies` unless a test gives them. */
  readonly bodies?: (ctx: RunContext, state: string) => Promise<readonly GoverningBodyRow[]>;
};

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The 51 codes sorted by postal code: "the alphabetical list of the 51". */
export function sortedStateCodes(): readonly string[] {
  return PIPELINE_STATES.map((row) => row.code).sort(byString);
}

/**
 * The states of `codes` due on `now`'s UTC day (PIPE-wf-crawl's plan rule, P8-59): a state whose position in
 * the alphabetical list, counted from 0, modulo 7 equals the UTC weekday with Monday 0, or a state
 * with an open filing window. In alphabetical order.
 */
export function dueStates(
  codes: readonly string[],
  openWindow: ReadonlySet<string>,
  now: Date,
): readonly string[] {
  const weekday = (now.getUTCDay() + 6) % 7;
  const wanted = new Set(codes);
  return sortedStateCodes().filter(
    (code, position) => wanted.has(code) && (position % 7 === weekday || openWindow.has(code)),
  );
}

/** States with a stage 5 track whose `opens_on <= today <= closes_on` (a comparison of dates). */
export async function openWindowStates(ctx: RunContext): Promise<ReadonlySet<string>> {
  const open = new Set<string>();
  for (const state of await listStageStates(ctx, 's05-deadlines')) {
    if (state === 'US') {
      continue;
    }
    const tracks =
      (await loadStageRows(ctx, 's05-deadlines', state, 'filing_tracks', BFilingTrackSchema)) ?? [];
    if (
      tracks.some((track) => {
        const opensOn = effectiveOpeningDate(track);
        return (
          opensOn !== null &&
          track.closes_on !== null &&
          opensOn <= ctx.today &&
          ctx.today <= track.closes_on
        );
      })
    ) {
      open.add(state);
    }
  }
  return open;
}

type Counts = {
  jurisdictions: number;
  crawled: number;
  pages_fetched: number;
  selected: number;
  calendar: number;
  roster: number;
  units: number;
  entries: number;
  rechecked: number;
  no_offices: number;
  over_budget: number;
  blocked: number;
  deferred: number;
  unreachable: number;
  scanned_too_long: number;
  window_empty: number;
  body_pages: number;
  body_code: number;
  body_ai: number;
  body_refused: number;
  body_no_offices: number;
  over_budget_bodies: number;
  body_recent: number;
  body_cooling: number;
  body_unseen: number;
  school_shell_attempted: number;
  school_shell_read: number;
};

const ALL_FIELDS: readonly ExtractionField[] = EXTRACTION_FIELDS;
const DATE_FIELDS: readonly ExtractionField[] = EXTRACTION_FIELDS.filter((field) =>
  CONTEST_FIELDS.has(field),
);
const STATE_LIST_REASONS: ReadonlySet<string> = new Set(['calendar_page', 'roster_url']);
/** `body:<role>`: a registered body page no code parser read, extracted by the AI passes. */
const BODY_AI_REASON = 'body:';
/** `body_code:<role>`: a registered body page a code parser read; it goes to no model. */
const BODY_CODE_REASON = 'body_code:';

function isBodyReason(reason: string): boolean {
  return reason.startsWith(BODY_AI_REASON) || reason.startsWith(BODY_CODE_REASON);
}

/** A registered page and the body it belongs to. */
type BodyPageEntry = { readonly body: GoverningBodyRow; readonly role: GoverningBodyRole };

/** The state's crawl run: every step of PIPE-crawl-extract after the inputs are read. */
class CrawlRun {
  readonly rows: Map<string, PageIndexRow>;
  readonly units: UnitRow[] = [];
  readonly entries = new Map<string, QueueEntry>();
  readonly built = new Set<string>();
  readonly refused = new Set<string>();
  readonly counts: Counts;
  readonly stateKey: string;
  readonly ctx: RunContext;
  readonly state: string;
  readonly inputs: CrawlInputs;
  readonly parsers: ReadonlyMap<string, HostParser>;
  /** Every registered body page of the state, by URL; the first body to list a URL keeps it. */
  readonly bodyPages = new Map<string, BodyPageEntry>();

  constructor(
    ctx: RunContext,
    state: string,
    inputs: CrawlInputs,
    parsers: ReadonlyMap<string, HostParser>,
  ) {
    this.ctx = ctx;
    this.state = state;
    this.inputs = inputs;
    this.parsers = parsers;
    this.rows = new Map(inputs.previousIndex);
    this.stateKey = `state:${state}`;
    this.counts = {
      jurisdictions: inputs.jurisdictions.size,
      crawled: 0,
      pages_fetched: 0,
      selected: 0,
      calendar: 0,
      roster: 0,
      units: 0,
      entries: 0,
      rechecked: 0,
      no_offices: 0,
      over_budget: 0,
      blocked: 0,
      deferred: 0,
      unreachable: 0,
      scanned_too_long: 0,
      window_empty: 0,
      body_pages: 0,
      body_code: 0,
      body_ai: 0,
      body_refused: 0,
      body_no_offices: 0,
      over_budget_bodies: 0,
      body_recent: 0,
      body_cooling: 0,
      body_unseen: 0,
      school_shell_attempted: 0,
      school_shell_read: 0,
    };
  }

  /** The previous text hash, when the body is the one that text came from. */
  previousText(page: FetchedPage): string | null {
    const previous = this.inputs.previousIndex.get(page.url);
    return previous !== undefined && previous.raw_sha256 === page.rawSha256
      ? previous.text_sha256
      : null;
  }

  setRow(
    page: FetchedPage,
    jurisdictionKey: string,
    selected: boolean,
    reason: string,
    text: string | null,
  ) {
    this.rows.set(
      page.url,
      indexRow(
        page,
        this.inputs.previousIndex.get(page.url),
        jurisdictionKey,
        selected,
        reason,
        text,
        this.ctx.now,
      ),
    );
  }

  addEntries(entries: readonly QueueEntry[]) {
    for (const entry of entries) {
      const key = queueKey(entry);
      const existing = this.entries.get(key);
      if (existing === undefined) {
        this.entries.set(key, entry);
        continue;
      }
      // A text shared by several bodies is extracted once for all of them; a union that would
      // pass the entry's limits keeps the earlier entry.
      const union = QueueEntrySchema.safeParse(unionEntries(existing, entry));
      if (union.success) {
        this.entries.set(key, union.data);
      }
    }
  }

  async addUnits(page: KeptPage, text: PageText) {
    const result = await unitsForPage(this.ctx, page, text);
    this.units.push(...result.units);
    this.addEntries(result.entries);
    this.counts.rechecked += result.rechecked;
    this.built.add(page.url);
    return result;
  }

  /** Text and units of a page fetched in this run, and its index row. */
  async keep(page: FetchedPage, kept: Omit<KeptPage, 'rawSha256' | 'kind'>, reason: string) {
    if (splitByParser([page], this.parsers).parsed.length > 0) {
      this.setRow(page, kept.jurisdictionKey, true, 'host_parser', this.previousText(page));
      this.built.add(page.url);
      return;
    }
    if (page.rawSha256 === null || page.bodyKey === null) {
      this.setRow(page, kept.jurisdictionKey, false, 'body_missing', null);
      return;
    }
    const full: KeptPage = { ...kept, rawSha256: page.rawSha256, kind: page.kind };
    const text = await pageText(this.ctx.bucket, full);
    if (text.kind === 'skip') {
      if (text.reason === 'scanned_too_long') this.counts.scanned_too_long += 1;
      this.setRow(page, kept.jurisdictionKey, false, text.reason, null);
      return;
    }
    const textSha = text.kind === 'text' ? text.textSha256 : text.rawSha256;
    const result = await this.addUnits(full, text);
    if (result.windowEmpty) {
      this.counts.window_empty += 1;
      this.setRow(page, kept.jurisdictionKey, false, 'window_empty', textSha);
      return;
    }
    this.counts.selected += 1;
    this.setRow(page, kept.jurisdictionKey, true, reason, textSha);
  }

  jurisdictionPopulation(key: string): number | null {
    return this.inputs.jurisdictions.get(key)?.population ?? null;
  }

  siteKept(
    key: string,
    kind: 'site' | 'notice' | 'roster',
  ): Omit<KeptPage, 'rawSha256' | 'kind' | 'url'> {
    const notice = kind === 'notice';
    return {
      state: this.state,
      jurisdictionKey: key,
      pageKind: kind,
      refs: toQueueRefs(
        officeRefsFor([key], this.inputs),
        notice ? contestRefsFor({ kind: 'jurisdiction', key }, this.inputs, this.ctx.now) : [],
      ),
      fields: ALL_FIELDS,
      urgencyDays: urgencyDays([key], this.inputs, this.ctx.now),
      population: this.jurisdictionPopulation(key),
    };
  }

  calendarScope(url: string): ContestScope | null {
    const entry = this.inputs.template?.template.calendar_pages.find((page) => page.url === url);
    if (entry === undefined) {
      return null;
    }
    return entry.scope === 'state'
      ? { kind: 'state' }
      : { kind: 'jurisdiction_kind', value: entry.scope };
  }

  calendarKept(scope: ContestScope): Omit<KeptPage, 'rawSha256' | 'kind' | 'url'> {
    const keys =
      scope.kind === 'jurisdiction_kind'
        ? [...this.inputs.jurisdictions.values()]
            .filter((j) => j.kind === scope.value)
            .map((j) => j.source_key)
        : [this.stateKey];
    return {
      state: this.state,
      jurisdictionKey: this.stateKey,
      pageKind: 'calendar',
      refs: toQueueRefs([], contestRefsFor(scope, this.inputs, this.ctx.now)),
      fields: DATE_FIELDS,
      urgencyDays: urgencyDays(keys, this.inputs, this.ctx.now),
      population: this.jurisdictionPopulation(this.stateKey),
    };
  }

  rosterUrls(): readonly string[] {
    const urls = (this.inputs.template?.template.statewide ?? [])
      .map((entry) => entry.roster_url)
      .filter((url): url is string => url !== null);
    return [...new Set(urls)];
  }

  rosterKept(url: string): Omit<KeptPage, 'rawSha256' | 'kind' | 'url'> {
    const keys = new Set(
      (this.inputs.template?.template.statewide ?? [])
        .filter((entry) => entry.roster_url === url)
        .map((entry) => entry.key),
    );
    const slugs = this.inputs.officeRefs
      .filter(
        (ref) =>
          ref.jurisdiction_key === this.stateKey &&
          ref.template_key !== null &&
          keys.has(ref.template_key),
      )
      .map((ref) => ref.slug);
    return {
      state: this.state,
      jurisdictionKey: this.stateKey,
      pageKind: 'roster',
      refs: toQueueRefs(officeRefsBySlug(slugs, this.inputs), []),
      fields: ALL_FIELDS,
      urgencyDays: urgencyDays([this.stateKey], this.inputs, this.ctx.now),
      population: this.jurisdictionPopulation(this.stateKey),
    };
  }

  /** A site's pages: its previous rows unselected, then the run's rows and kept pages. */
  async site(jurisdiction: BJurisdiction, pages: readonly FetchedPage[]) {
    const key = jurisdiction.source_key;
    for (const row of this.rows.values()) {
      if (
        row.jurisdiction_key === key &&
        !STATE_LIST_REASONS.has(row.reason) &&
        !isBodyReason(row.reason)
      ) {
        this.rows.set(row.url, { ...row, selected: false, reason: 'not_selected' });
      }
    }
    const selected = new Map(selectPages(pages).map((entry) => [entry.page.url, entry]));
    for (const page of pages) {
      const prior = this.inputs.previousIndex.get(page.url);
      if (
        prior &&
        isBodyReason(prior.reason) &&
        (refusalOf(page.result) !== null || prior.reason.endsWith(':rendered'))
      )
        continue;
      const chosen = selected.get(page.url);
      if (chosen !== undefined) {
        await this.keep(page, { url: page.url, ...this.siteKept(key, chosen.kind) }, chosen.reason);
      } else if (refusalOf(page.result) === null) {
        this.setRow(page, key, false, 'not_selected', this.previousText(page));
      } else {
        this.setRow(page, key, false, refusalReason(page.result), null);
      }
    }
  }

  /** A calendar or roster page, fetched each run; a refusal keeps its previous row. */
  async listed(
    url: string,
    kept: Omit<KeptPage, 'rawSha256' | 'kind' | 'url'>,
    reason: 'calendar_page' | 'roster_url',
  ) {
    const previous = this.inputs.previousIndex.get(url);
    const fetched = await fetchPage(
      this.ctx,
      { url, state: this.state, depth: 0, anchor: '' },
      previous,
    );
    this.counts.pages_fetched += 1;
    const page = fetched.page;
    if (page === null) {
      return;
    }
    if (refusalOf(page.result) !== null) {
      if (previous === undefined) {
        this.setRow(page, this.stateKey, false, refusalReason(page.result), null);
      }
      return;
    }
    if (reason === 'calendar_page') this.counts.calendar += 1;
    else this.counts.roster += 1;
    if (kept.refs.length === 0) {
      this.setRow(page, this.stateKey, false, 'not_selected', this.previousText(page));
      return;
    }
    await this.keep(page, { url, ...kept }, reason);
  }

  /** The kept-page values of a body's page: the body's offices of its unit as refs. */
  bodyKept(entry: BodyPageEntry): Omit<KeptPage, 'rawSha256' | 'kind' | 'url'> {
    const unit = entry.body.unit_key;
    const unitOffices = this.inputs.offices
      .filter((office) => office.jurisdiction_key === unit)
      .map((office) => ({ slug: office.slug, officeTypeId: office.office_type_id }));
    const slugs = resolveBodyOffices(entry.body, unitOffices).offices.map((office) => office.slug);
    return {
      state: this.state,
      jurisdictionKey: unit,
      pageKind: entry.role === 'members' ? 'roster' : 'site',
      refs: toQueueRefs(officeRefsBySlug(slugs, this.inputs), []),
      fields: ALL_FIELDS,
      urgencyDays: urgencyDays([unit], this.inputs, this.ctx.now),
      population: this.jurisdictionPopulation(unit),
    };
  }

  /**
   * A registered body page (D-1017 B1), fetched each run: a page a code parser reads is marked
   * `body_code:<role>` and goes to no model (T:1031); any other is kept for extraction as
   * `body:<role>`, a members page as a roster page. A refusal keeps the page's previous body row.
   */
  async bodyPage(url: string, entry: BodyPageEntry, schoolShell = false) {
    const unit = entry.body.unit_key;
    const prior = this.inputs.previousIndex.get(url);
    const previous = this.rows.get(url) ?? prior;
    if (schoolShell) {
      if (!prior || !(await storedSchoolShell(this.ctx.bucket, prior))) {
        if (
          prior?.checked_at &&
          this.ctx.now.getTime() - Date.parse(prior.checked_at) < 7 * 86400000
        )
          return;
        schoolShell = false;
      } else this.counts.school_shell_attempted++;
    }
    const fetched = await fetchPage(
      this.ctx,
      {
        url,
        state: this.state,
        depth: 0,
        anchor: '',
        ...(schoolShell ? { schoolShell: true as const } : {}),
      },
      previous,
    );
    this.counts.pages_fetched += 1;
    this.counts.body_pages += 1;
    if (prior === undefined) this.counts.body_unseen++;
    const page = fetched.page;
    if (schoolShell) {
      if (!renderedSchoolPage(url, page, fetched.html)) {
        // Do not replace the previous receipt, refresh its date or retry
        // the same failed render on the next registered catch-up.
        this.refused.add(url);
        this.counts.body_refused++;
        return;
      }
      this.counts.school_shell_read++;
    }
    if (page === null || refusalOf(page.result) !== null) this.refused.add(url);
    if (page === null) {
      return;
    }
    if (refusalOf(page.result) !== null) {
      this.counts.body_refused += 1;
      if (prior !== undefined && isBodyReason(prior.reason)) {
        this.rows.set(url, prior);
      } else if (!this.rows.has(url)) {
        this.setRow(page, unit, false, refusalReason(page.result), null);
      }
      return;
    }
    if (page.kind === 'html' && fetched.html !== null) {
      // A later HTTP-only pass sees the same empty shell. Keep the actual
      // browser receipt at its original date until a registered refresh.
      if (
        !schoolShell &&
        prior?.reason.endsWith(':rendered') &&
        prior.jurisdiction_key === unit &&
        fetched.html.includes('window.clientWorkStateTemp') &&
        extractHtmlText(fetched.html) === ''
      ) {
        this.rows.set(url, prior);
        return;
      }
      const read = readBodyPage({
        url,
        html: fetched.html,
        role: entry.role,
        today: this.ctx.today,
      });
      if (readByCode(read)) {
        this.counts.body_code += 1;
        this.setRow(
          page,
          unit,
          true,
          `${BODY_CODE_REASON}${entry.role}${schoolShell ? ':rendered' : ''}`,
          this.previousText(page),
        );
        this.built.add(url);
        return;
      }
    }
    const kept = this.bodyKept(entry);
    if (kept.refs.length === 0) {
      this.counts.body_no_offices += 1;
      this.setRow(page, unit, false, 'not_selected', this.previousText(page));
      return;
    }
    const selectedBefore = this.counts.selected;
    await this.keep(
      page,
      { url, ...kept },
      `${BODY_AI_REASON}${entry.role}${schoolShell ? ':rendered' : ''}`,
    );
    this.counts.body_ai += this.counts.selected - selectedBefore;
  }

  /** Units of pages still selected but not fetched in this run, from their stored text. */
  async rebuild() {
    for (const row of [...this.rows.values()]) {
      if (row.reason.startsWith(BODY_AI_REASON)) {
        const entry = this.bodyPages.get(row.url);
        if (
          !row.selected ||
          entry === undefined ||
          this.built.has(row.url) ||
          row.raw_sha256 === null
        ) {
          continue;
        }
        const kept = this.bodyKept(entry);
        if (kept.refs.length === 0) {
          continue;
        }
        const page: KeptPage = { ...kept, url: row.url, rawSha256: row.raw_sha256, kind: row.kind };
        await this.addUnits(page, await this.storedText(row, page));
        continue;
      }
      const pageKind = pageKindOf(row.reason);
      if (
        !row.selected ||
        pageKind === null ||
        this.built.has(row.url) ||
        row.raw_sha256 === null
      ) {
        continue;
      }
      let kept: Omit<KeptPage, 'rawSha256' | 'kind' | 'url'>;
      if (pageKind === 'site' || pageKind === 'notice') {
        kept = this.siteKept(row.jurisdiction_key, pageKind);
      } else if (pageKind === 'roster' && row.reason !== 'roster_url') {
        // A site's own roster page (`roster:<score>`); `roster_url` is the template's statewide one.
        kept = this.siteKept(row.jurisdiction_key, 'roster');
      } else if (pageKind === 'calendar') {
        const scope = this.calendarScope(row.url);
        if (scope === null) continue;
        kept = this.calendarKept(scope);
      } else {
        kept = this.rosterKept(row.url);
      }
      const page: KeptPage = { ...kept, url: row.url, rawSha256: row.raw_sha256, kind: row.kind };
      await this.addUnits(page, await this.storedText(row, page));
    }
  }

  /** The stored page text of a row; a native PDF, or a text no longer stored, from the raw body. */
  async storedText(row: PageIndexRow, page: KeptPage): Promise<PageText> {
    const native = row.kind === 'pdf' && row.text_sha256 === row.raw_sha256;
    if (row.text_sha256 !== null && !native) {
      const bytes = await this.ctx.bucket.getBytes(bucketKeys.textCache(row.text_sha256));
      if (bytes !== null) {
        return {
          kind: 'text',
          text: gunzipSync(bytes).toString('utf8'),
          textSha256: row.text_sha256,
        };
      }
    }
    return pageText(this.ctx.bucket, page);
  }

  detail(): string {
    return Object.entries(this.counts)
      .map(([name, value]) => `${name}=${String(value)}`)
      .join(' ');
  }
}

/** Stage 6's crawl over the given clock, time budget and parsers. */
export function makeS06Crawl(deps: S06CrawlDeps): StageModule {
  const parsers = deps.parsers ?? HOST_PARSERS;
  return {
    id: 's06-crawl',
    milestone: 3,
    blockingChecks: [],
    states() {
      return Promise.resolve(sortedStateCodes());
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const started = deps.clock.now();
      const inputs = await readCrawlInputs(ctx, state);
      const officeJurisdictions = new Set(inputs.offices.map((office) => office.jurisdiction_key));
      const withSite = [...inputs.jurisdictions.values()].filter((j) => j.website !== null);
      const crawlable = withSite.filter((j) => officeJurisdictions.has(j.source_key));
      const template = inputs.template?.template ?? null;
      const run = new CrawlRun(ctx, state, inputs, parsers);
      run.counts.no_offices = withSite.length - crawlable.length;
      const rosterUrls = run.rosterUrls();
      const bodies = await (deps.bodies ?? loadStateBodies)(ctx, state);
      const ambiguousPages = new Set<string>();
      for (const body of bodies) {
        for (const page of body.pages) {
          if (run.bodyPages.has(page.url)) {
            ambiguousPages.add(page.url);
          } else {
            run.bodyPages.set(page.url, { body, role: page.role });
          }
        }
      }

      if (deps.dryRun) {
        const calendarPages = template?.calendar_pages.length ?? 0;
        ctx.log.info('crawl.dry_run', {
          state,
          jurisdictions: inputs.jurisdictions.size,
          crawlable: crawlable.length,
          noOffices: run.counts.no_offices,
          calendarPages,
          rosterPages: rosterUrls.length,
          bodyPages: run.bodyPages.size,
        });
        return {
          files: [],
          checks: [
            {
              name: CRAWL_CHECK,
              passed: true,
              detail: `dry_run=1 jurisdictions=${String(inputs.jurisdictions.size)} crawlable=${String(crawlable.length)} no_offices=${String(run.counts.no_offices)} calendar=${String(calendarPages)} roster=${String(rosterUrls.length)} body_pages=${String(run.bodyPages.size)}`,
            },
          ],
          datasets: {},
        };
      }

      // D-320: urgency ascending, then population descending, nulls last, then key.
      const urgency = new Map(
        crawlable.map((j) => [j.source_key, urgencyDays([j.source_key], inputs, ctx.now)]),
      );
      const ordered = deps.registeredOnly
        ? []
        : [...crawlable].sort((a, b) => {
            const ua = urgency.get(a.source_key) ?? null;
            const ub = urgency.get(b.source_key) ?? null;
            if (ua !== ub) {
              if (ua === null) return 1;
              if (ub === null) return -1;
              return ua - ub;
            }
            if (a.population !== b.population) {
              if (a.population === null) return 1;
              if (b.population === null) return -1;
              return b.population - a.population;
            }
            return byString(a.source_key, b.source_key);
          });

      // Long site walks can otherwise consume every run before the first registered
      // roster. Reserve at most a fifth for actionable pages, one per body. Prefer
      // unseen pages, then those at least a week old. A refusal is not an unseen URL.
      const listedUrls = new Set([
        ...(template?.calendar_pages ?? []).map((page) => page.url),
        ...rosterUrls,
      ]);
      const refs = new Map(inputs.officeRefs.map((ref) => [ref.slug, ref]));
      const activeOfficesByUnit = new Map<
        string,
        { readonly slug: string; readonly officeTypeId: string }[]
      >();
      for (const office of inputs.offices) {
        const ref = refs.get(office.slug);
        if (
          office.placeholder ||
          !ref ||
          ref.origin === 's02-coops' ||
          ref.jurisdiction_key !== office.jurisdiction_key ||
          ref.office_type_id !== office.office_type_id
        )
          continue;
        const list = activeOfficesByUnit.get(office.jurisdiction_key) ?? [];
        list.push({ slug: office.slug, officeTypeId: office.office_type_id });
        activeOfficesByUnit.set(office.jurisdiction_key, list);
      }
      const eligible = new Set(
        bodies.filter(
          (body) =>
            resolveBodyOffices(body, activeOfficesByUnit.get(body.unit_key) ?? []).offices.length >
            0,
        ),
      );
      const first = new Map<GoverningBodyRow, { url: string; role: number; checked: string }>();
      const priority = ['members', 'compensation', 'home', 'meetings'];
      const rank = (role: number, checked: string) => role + (checked ? priority.length : 0);
      for (const [url, entry] of run.bodyPages) {
        const role = priority.indexOf(entry.role);
        const body = entry.body;
        if (role < 0 || listedUrls.has(url) || !eligible.has(body)) continue;
        const prior = inputs.previousIndex.get(url);
        if (
          prior &&
          (!prior.checked_at || ctx.now.getTime() - Date.parse(prior.checked_at) < 7 * 86400000)
        )
          continue;
        const checked = prior?.checked_at ?? '';
        const earlier = first.get(body);
        if (
          !earlier ||
          rank(role, checked) < rank(earlier.role, earlier.checked) ||
          (role === earlier.role && checked < earlier.checked)
        )
          first.set(body, { url, role, checked });
      }
      const reserveMs = Math.min(Math.floor(deps.budgetMs / 5), first.size * 15000);
      const refused = run.refused;
      const siteBudgetExpired = () => deps.clock.now() >= started + deps.budgetMs - reserveMs;
      // A single browser walk can outlast the entire margin for writing the state's output.
      const overBudget = () => deps.clock.now() >= started + deps.budgetMs;
      for (const [index, jurisdiction] of ordered.entries()) {
        const website = jurisdiction.website;
        if (website === null) {
          continue;
        }
        const found = await discoverSite(
          ctx,
          { jurisdictionKey: jurisdiction.source_key, website, state },
          inputs.previousIndex,
          siteBudgetExpired,
        );
        for (const page of found.pages)
          if (run.bodyPages.has(page.url) && refusalOf(page.result) !== null) refused.add(page.url);
        run.counts.pages_fetched += found.requests;
        const stopped = found.stopped;
        if (stopped === 'over_budget') {
          run.counts.over_budget += ordered.length - index;
          break;
        }
        const selectedBefore = run.counts.selected;
        if (stopped === null) {
          run.counts.crawled += 1;
          await run.site(jurisdiction, found.pages);
        } else {
          run.counts[stopped] += 1;
        }
        ctx.log.debug('crawl.jurisdiction', {
          jurisdictionKey: jurisdiction.source_key,
          fetched: found.requests,
          selected: run.counts.selected - selectedBefore,
          stopped,
        });
      }

      const calendarUrls = new Set<string>();
      for (const entry of template?.calendar_pages ?? []) {
        if (calendarUrls.has(entry.url)) {
          continue;
        }
        calendarUrls.add(entry.url);
        const scope: ContestScope =
          entry.scope === 'state'
            ? { kind: 'state' }
            : { kind: 'jurisdiction_kind', value: entry.scope };
        await run.listed(entry.url, run.calendarKept(scope), 'calendar_page');
      }
      for (const url of rosterUrls) {
        await run.listed(url, run.rosterKept(url), 'roster_url');
      }
      for (const row of [...run.rows.values()]) {
        if (STATE_LIST_REASONS.has(row.reason) && !listedUrls.has(row.url)) {
          run.rows.set(row.url, { ...row, selected: false, reason: 'not_selected' });
        }
      }

      // Keep every existing host and budget restriction. Alternate urgent evidence gaps
      // with the population-ordered queue, retaining that order if the report is unavailable.
      let ranks = new Map<string, number>();
      if (bodies.length) {
        try {
          ranks = await readPriorities(ctx.bucket, state, ctx.today);
        } catch {
          ctx.log.warn('crawl.priority_unavailable', { state });
        }
      }
      const bodyOrder = [...bodies].sort((a, b) => {
        const pa = run.jurisdictionPopulation(a.unit_key);
        const pb = run.jurisdictionPopulation(b.unit_key);
        if (pa !== pb) {
          if (pa === null) return 1;
          if (pb === null) return -1;
          return pb - pa;
        }
        return byString(a.unit_key, b.unit_key);
      });
      const scheduled = prioritizeBodies(bodyOrder, ranks);
      ctx.log.info('crawl.priority', {
        state,
        requested: ranks.size,
        available: scheduled.filter((b) => ranks.has(b.unit_key)).length,
      });
      const attempted = new Set<string>();
      const failures = bodies.length ? await recentFailures(ctx, state) : new Map<string, string>();
      if (deps.registeredOnly) {
        const render = new Set<string>();
        if (ctx.env.PIPELINE_BROWSER === true) {
          const candidates = [...run.bodyPages].filter(
            ([url, entry]) =>
              !ambiguousPages.has(url) &&
              eligible.has(entry.body) &&
              approvedSchoolPage(
                entry.body,
                entry.role,
                url,
                inputs.previousIndex.get(url),
                ctx.today,
              ),
          );
          if (candidates.length) {
            const { loadBodiesRegisters } = await import('../crawl/bodies-discover.ts');
            const rules = await loadBodiesRegisters();
            for (const [url] of candidates) {
              const host = new URL(url).hostname,
                base = host.replace(/^www\./, '');
              if (
                [host, base, 'www.' + base, ...SCHOOL_ASSETS].every(
                  (h) => !rules.excludedHosts.has(h) && rules.termsDecisions.get(h) !== 'refuse',
                )
              )
                render.add(url);
            }
          }
        }
        const { due, fresh, cooling } = registeredRotation({
          render,
          scheduled,
          owners: run.bodyPages,
          listed: listedUrls,
          eligible,
          index: inputs.previousIndex,
          failures,
          now: ctx.now.getTime(),
        });
        run.counts.body_recent = fresh;
        run.counts.body_cooling = cooling;
        for (const [i, page] of due.entries()) {
          if (overBudget()) {
            run.counts.over_budget_bodies = new Set(due.slice(i).map((p) => p.body.unit_key)).size;
            break;
          }
          const entry = run.bodyPages.get(page.url);
          if (!entry || run.built.has(page.url) || attempted.has(page.url)) continue;
          attempted.add(page.url);
          await run.bodyPage(page.url, entry, render.has(page.url));
        }
      } else {
        if (run.counts.over_budget > 0 && reserveMs > 0) {
          // Stable ties preserve the same urgency / population interleave. Never
          // attempt a reserved URL again in this run, even on a failed response.
          const due = scheduled
            .flatMap((body) => first.get(body) ?? [])
            .sort(
              (a, b) =>
                rank(a.role, a.checked) - rank(b.role, b.checked) || byString(a.checked, b.checked),
            );
          for (const page of due) {
            if (overBudget()) break;
            const entry = run.bodyPages.get(page.url);
            if (
              !entry ||
              refused.has(page.url) ||
              run.built.has(page.url) ||
              attempted.has(page.url)
            )
              continue;
            attempted.add(page.url);
            await run.bodyPage(page.url, entry);
          }
          ctx.log.info('crawl.body_reserve', {
            state,
            reserveMs,
            due: due.length,
            attempted: attempted.size,
          });
        }
        for (const body of scheduled) {
          for (const page of body.pages) {
            if (attempted.has(page.url) || refused.has(page.url)) continue;
            const entry = run.bodyPages.get(page.url);
            if (entry?.body !== body || listedUrls.has(page.url) || run.built.has(page.url)) {
              continue;
            }
            if (overBudget()) {
              run.counts.over_budget_bodies += 1;
              break;
            }
            await run.bodyPage(page.url, entry);
          }
        }
      }
      for (const row of [...run.rows.values()]) {
        if (isBodyReason(row.reason) && !run.bodyPages.has(row.url)) {
          run.rows.set(row.url, { ...row, selected: false, reason: 'not_selected' });
        }
      }

      await run.rebuild();

      const unitRows = [...run.units].sort((a, b) => byString(a.url, b.url) || a.part - b.part);
      const entries = [...run.entries.values()];
      run.counts.units = unitRows.length;
      run.counts.entries = entries.length;

      await writePageIndex(ctx.bucket, state, [...run.rows.values()]);
      await writeIncoming(ctx.bucket, state, ctx.runId, entries);
      await saveFailures(ctx, state, failures, run.bodyPages.keys(), refused);
      const unitsFile = await opts.out.writeRows(S06_CRAWL_FILES.units, unitRows);
      return {
        files: [unitsFile],
        checks: [{ name: CRAWL_CHECK, passed: true, detail: run.detail() }],
        datasets: {},
      };
    },
  };
}
