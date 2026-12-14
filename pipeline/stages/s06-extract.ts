// Stage 6's extract output (PIPE-crawl-extract, PIPE-second-pass, PIPE-confidence): office facts,
// deadline notices and roster names built from the findings files of the state's current text
// units, those the `units` file of `s06-crawl` lists. Rebuilt by every collect run.
import { ACT_ON_FIELDS, HOLDER_DETAIL_FIELDS } from '@citizenrun/ai';
import type { ExtractionField } from '@citizenrun/ai';
import { readPageIndex } from '../crawlers/page-index.ts';
import { OFFICE_COLUMN } from '../extract/canonical.ts';
import { readFindings } from '../extract/findings-file.ts';
import type { Finding, FindingsFile } from '../extract/findings-file.ts';
import { holderDetailColumns, holderDetails } from '../extract/holder-details.ts';
import { readLocalFindings } from '../extract/local-findings-file.ts';
import type { LocalFindingsFile } from '../extract/local-findings-file.ts';
import {
  HolderRowSchema,
  NoticeRowSchema,
  S06_CRAWL_FILES,
  S06_EXTRACT_FILES,
  UnitRowSchema,
} from '../extract/stage6-files.ts';
import type { HolderRow, NoticeRow, PageIndexRow, UnitRow } from '../extract/stage6-files.ts';
import { canonicalJson } from '../lib/confidence.ts';
import type { EvidenceKind } from '../lib/confidence.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { StageOutputMismatchError } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { StageFileInvalid, listStageStates, loadStageRows } from './shared/stage-io.ts';

export type ExtractInput = {
  readonly state: string;
  readonly units: readonly UnitRow[];
  /** By url. */
  readonly pageIndex: ReadonlyMap<string, PageIndexRow>;
  /** By unit_sha256. */
  readonly findingsA: ReadonlyMap<string, FindingsFile>;
  /** By unit_sha256. */
  readonly findingsB: ReadonlyMap<string, FindingsFile>;
  /** By unit_sha256: the local model's files, which stand in for pass B (D-287). */
  readonly findingsL: ReadonlyMap<string, LocalFindingsFile>;
};

export type ExtractOutputs = {
  readonly facts: readonly Fact[];
  readonly notices: readonly NoticeRow[];
  readonly holders: readonly HolderRow[];
  readonly counts: Record<string, number>;
  readonly unitsExtracted: number;
  readonly unitsQueued: number;
};

const DATE_FIELDS: ReadonlySet<ExtractionField> = new Set<ExtractionField>([
  'election_date',
  'filing_opens',
  'filing_closes',
  'filing_closes_time',
]);

/** The blocking check of a units file the crawl is still writing. */
const UNITS_BUSY = 'units_busy';
const EXTRACTION_CHECK = 'extraction';

/** One value of one `(ref, field)` on a page, with the evidence kind it earned. */
type Kept = {
  readonly field: ExtractionField;
  readonly value: Finding['value'];
  readonly quote: string;
  readonly kind: EvidenceKind;
};

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, name: string): void {
  counts[name] = (counts[name] ?? 0) + 1;
}

/** The later of two ISO instants (both are `YYYY-MM-DDTHH:MM:SS.mmmZ`, so they sort as strings). */
function later(a: string, b: string | null): string {
  return b !== null && b > a ? b : a;
}

/**
 * The second passes' canonical values per `<ref key>|<field>`: pass B's and the local model's
 * together, so any second value that differs from pass A's drops it (PIPE-second-pass).
 */
function secondValues(
  seconds: readonly (FindingsFile | LocalFindingsFile | undefined)[],
): ReadonlyMap<string, ReadonlySet<string>> | null {
  let values: Map<string, Set<string>> | null = null;
  for (const second of seconds) {
    if (second?.status !== 'ok') {
      continue;
    }
    values ??= new Map<string, Set<string>>();
    const refKey = new Map(second.refs.map((ref) => [ref.ref, ref.key]));
    for (const finding of second.findings) {
      const key = `${refKey.get(finding.ref) ?? ''}|${finding.field}`;
      const set = values.get(key) ?? new Set<string>();
      set.add(canonicalJson(finding.value));
      values.set(key, set);
    }
  }
  return values;
}

/**
 * The kept values of one unit's pass A file by ref id: a field with two values on the page is
 * dropped, except `holder_name`, whose names are each kept; an act-on field is compared with
 * pass B and the local model (PIPE-second-pass's table). Agreement is `page_two_pass`, Medium
 * however many passes agree (D-073).
 */
function keptByRef(
  a: FindingsFile,
  b: FindingsFile | undefined,
  l: LocalFindingsFile | undefined,
  counts: Record<string, number>,
): Map<string, Kept[]> {
  const refKey = new Map(a.refs.map((ref) => [ref.ref, ref.key]));
  const second = secondValues([b, l]);
  const groups = new Map<string, Finding[]>();
  for (const finding of a.findings) {
    const key = `${finding.ref}|${finding.field}`;
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [finding]);
    else list.push(finding);
  }
  const kept = new Map<string, Kept[]>();
  const add = (ref: string, item: Kept) => {
    const list = kept.get(ref);
    if (list === undefined) kept.set(ref, [item]);
    else list.push(item);
  };
  for (const findings of groups.values()) {
    const first = findings[0];
    // A holder's seat and term end go with the holder's row (`holderDetails`).
    if (first === undefined || HOLDER_DETAIL_FIELDS.has(first.field)) continue;
    const distinct = new Map<string, Finding>();
    for (const finding of findings) {
      const json = canonicalJson(finding.value);
      if (!distinct.has(json)) distinct.set(json, finding);
    }
    if (first.field === 'holder_name') {
      // A roster lists one name per seat: every name is its own holder row.
      for (const finding of distinct.values()) {
        add(finding.ref, {
          field: finding.field,
          value: finding.value,
          quote: finding.quote,
          kind: finding.scanned ? 'scanned' : 'page',
        });
      }
      continue;
    }
    if (distinct.size > 1) {
      bump(counts, 'ambiguous_on_page');
      continue;
    }
    let kind: EvidenceKind = 'page';
    if (first.scanned) {
      // D-286 rule 5: a native PDF's value is Low.
      kind = 'scanned';
    } else if (ACT_ON_FIELDS.has(first.field) && second !== null) {
      const values = second.get(`${refKey.get(first.ref) ?? ''}|${first.field}`);
      if (values !== undefined && values.size > 0) {
        if (values.size === 1 && values.has(canonicalJson(first.value))) {
          kind = 'page_two_pass';
        } else {
          bump(counts, 'pass_disagree');
          continue;
        }
      }
    }
    add(first.ref, { field: first.field, value: first.value, quote: first.quote, kind });
  }
  return kept;
}

/** 7.2's derived pay kind and the finding whose evidence it carries; null when none applies. */
function payKind(kept: readonly Kept[]): { readonly value: string; readonly from: Kept } | null {
  const period = kept.find((k) => k.field === 'pay_period');
  if (period !== undefined && period.value === 'meeting') {
    return { value: 'per_meeting', from: period };
  }
  const amount = kept.find((k) => k.field === 'pay_amount');
  if (amount === undefined) {
    return null;
  }
  if (amount.value === 0) {
    return { value: 'none', from: amount };
  }
  const quote = amount.quote.toLowerCase();
  if (quote.includes('salary')) {
    return { value: 'salary', from: amount };
  }
  if (quote.includes('stipend')) {
    return { value: 'stipend', from: amount };
  }
  return null;
}

/** Facts, notices and holders of one state's units and findings (PIPE-crawl-extract outputs). */
export function buildExtractOutputs(input: ExtractInput): ExtractOutputs {
  const counts: Record<string, number> = {};
  const facts: Fact[] = [];
  const notices: NoticeRow[] = [];
  const holders: HolderRow[] = [];
  const extracted = new Set<string>();
  const queued = new Set<string>();

  const units = new Map<string, { readonly unit: UnitRow; readonly jurisdictions: Set<string> }>();
  for (const unit of [...input.units].sort((x, y) => byString(x.url, y.url) || x.part - y.part)) {
    const known = units.get(unit.unit_sha256);
    if (known === undefined) {
      units.set(unit.unit_sha256, { unit, jurisdictions: new Set([unit.jurisdiction_key]) });
    } else {
      known.jurisdictions.add(unit.jurisdiction_key);
    }
  }

  for (const [sha, { unit, jurisdictions }] of units) {
    const a = input.findingsA.get(sha);
    if (a === undefined) {
      for (const key of jurisdictions) queued.add(key);
      continue;
    }
    for (const key of jurisdictions) extracted.add(key);
    if (a.status !== 'ok') {
      continue;
    }
    // A crawl that found the page unchanged is a successful re-check (PIPE-text-extract step 4).
    const page = input.pageIndex.get(unit.url);
    const checkedAt = later(
      a.collected_at,
      page !== undefined && page.text_sha256 === unit.page_text_sha256 ? page.checked_at : null,
    );
    const refs = new Map(a.refs.map((ref) => [ref.ref, ref]));
    const details = holderDetails(a, [input.findingsB.get(sha), input.findingsL.get(sha)], counts);
    for (const [refId, kept] of keptByRef(
      a,
      input.findingsB.get(sha),
      input.findingsL.get(sha),
      counts,
    )) {
      const ref = refs.get(refId);
      if (ref === undefined) continue;
      const evidence = (item: Kept) => ({
        kind: item.kind,
        value: item.value,
        source_url: unit.url,
        quote: item.quote,
        rule_citation: null,
        checked_at: checkedAt,
      });
      if (ref.kind === 'contest') {
        for (const item of kept) {
          if (!DATE_FIELDS.has(item.field)) continue;
          notices.push(notice(ref.kind, ref.key, unit, item, null, checkedAt));
        }
        continue;
      }
      const electionDate = kept.find((k) => k.field === 'election_date')?.value;
      for (const item of kept) {
        const column = OFFICE_COLUMN[item.field];
        if (column !== undefined) {
          facts.push({
            table: 'offices',
            key: ref.key,
            field: column,
            value: Array.isArray(item.value) ? [...item.value] : item.value,
            evidence: evidence(item),
            origin: 's06-extract',
          });
        } else if (DATE_FIELDS.has(item.field)) {
          notices.push(
            notice(
              ref.kind,
              ref.key,
              unit,
              item,
              typeof electionDate === 'string' ? electionDate : null,
              checkedAt,
            ),
          );
        } else if (item.field === 'holder_name' && typeof item.value === 'string') {
          holders.push({
            office_key: ref.key,
            name: item.value,
            unit_sha256: unit.unit_sha256,
            url: unit.url,
            quote: item.quote,
            evidence_kind: item.kind === 'scanned' ? 'scanned' : 'page',
            checked_at: checkedAt,
            ...holderDetailColumns(details, refId, item.value),
          });
        }
      }
      const pay = payKind(kept);
      if (pay !== null) {
        facts.push({
          table: 'offices',
          key: ref.key,
          field: 'pay_kind',
          value: pay.value,
          evidence: { ...evidence(pay.from), value: pay.value },
          origin: 's06-extract',
        });
      }
    }
  }

  facts.sort(
    (x, y) =>
      byString(x.table, y.table) ||
      byString(x.key, y.key) ||
      byString(x.field, y.field) ||
      byString(x.evidence.source_url ?? '', y.evidence.source_url ?? '') ||
      byString(canonicalJson(x.evidence), canonicalJson(y.evidence)),
  );
  notices.sort(
    (x, y) =>
      byString(x.ref_key, y.ref_key) ||
      byString(x.field, y.field) ||
      byString(x.url, y.url) ||
      byString(x.unit_sha256, y.unit_sha256) ||
      byString(x.value, y.value),
  );
  holders.sort(
    (x, y) =>
      byString(x.office_key, y.office_key) ||
      byString(x.name, y.name) ||
      byString(x.url, y.url) ||
      byString(x.unit_sha256, y.unit_sha256),
  );
  return {
    facts,
    notices,
    holders,
    counts,
    unitsExtracted: extracted.size,
    unitsQueued: queued.size,
  };
}

function notice(
  refKind: 'office' | 'contest',
  refKey: string,
  unit: UnitRow,
  item: Kept,
  electionDate: string | null,
  checkedAt: string,
): NoticeRow {
  return {
    ref_kind: refKind,
    ref_key: refKey,
    unit_sha256: unit.unit_sha256,
    url: unit.url,
    field: item.field as NoticeRow['field'],
    value: String(item.value),
    election_date: electionDate,
    evidence_kind: item.kind === 'scanned' ? 'scanned' : 'notice',
    quote: item.quote,
    checked_at: checkedAt,
  };
}

/** The findings files the units name, by unit hash. */
async function findingsOf(
  ctx: RunContext,
  units: readonly UnitRow[],
  pass: 'A' | 'B',
): Promise<ReadonlyMap<string, FindingsFile>> {
  const files = new Map<string, FindingsFile>();
  for (const sha of new Set(units.map((unit) => unit.unit_sha256))) {
    const file = await readFindings(ctx.bucket, sha, pass);
    if (file !== null) {
      files.set(sha, file);
    }
  }
  return files;
}

/** The local model's findings files the units name, by unit hash. */
async function localFindingsOf(
  ctx: RunContext,
  units: readonly UnitRow[],
): Promise<ReadonlyMap<string, LocalFindingsFile>> {
  const files = new Map<string, LocalFindingsFile>();
  for (const sha of new Set(units.map((unit) => unit.unit_sha256))) {
    const file = await readLocalFindings(ctx.bucket, sha);
    if (file !== null) {
      files.set(sha, file);
    }
  }
  return files;
}

/** The stage module; a units file being rewritten fails `units_busy` and keeps the last output. */
export function makeS06Extract(): StageModule {
  return {
    id: 's06-extract',
    milestone: 3,
    blockingChecks: [UNITS_BUSY],
    states(ctx) {
      return listStageStates(ctx, 's06-crawl');
    },
    async run(ctx, state, opts): Promise<StageResult> {
      let units: readonly UnitRow[];
      try {
        units =
          (await loadStageRows(ctx, 's06-crawl', state, S06_CRAWL_FILES.units, UnitRowSchema)) ??
          [];
      } catch (error) {
        if (error instanceof StageFileInvalid || error instanceof StageOutputMismatchError) {
          // The crawl is writing the file: keep the last good output; the next collect retries.
          return {
            files: [],
            checks: [
              {
                name: UNITS_BUSY,
                passed: false,
                detail: 'units file does not match its _meta.json',
              },
            ],
            datasets: {},
          };
        }
        throw error;
      }
      const built = buildExtractOutputs({
        state,
        units,
        pageIndex: await readPageIndex(ctx.bucket, state),
        findingsA: await findingsOf(ctx, units, 'A'),
        findingsB: await findingsOf(ctx, units, 'B'),
        findingsL: await localFindingsOf(ctx, units),
      });
      const files = [
        await opts.out.writeRows(
          S06_EXTRACT_FILES.facts,
          built.facts.map((fact) => FactSchema.parse(fact)),
        ),
        await opts.out.writeRows(
          S06_EXTRACT_FILES.notices,
          built.notices.map((row) => NoticeRowSchema.parse(row)),
        ),
        await opts.out.writeRows(
          S06_EXTRACT_FILES.holders,
          built.holders.map((row) => HolderRowSchema.parse(row)),
        ),
      ];
      const detail = [
        `units_extracted=${String(built.unitsExtracted)}`,
        `units_queued=${String(built.unitsQueued)}`,
        `facts=${String(built.facts.length)}`,
        `notices=${String(built.notices.length)}`,
        `holders=${String(built.holders.length)}`,
        ...Object.entries(built.counts)
          .sort((x, y) => byString(x[0], y[0]))
          .map(([name, value]) => `${name}=${String(value)}`),
      ].join(' ');
      return {
        files,
        checks: [
          { name: UNITS_BUSY, passed: true, detail: `units=${String(units.length)}` },
          { name: EXTRACTION_CHECK, passed: true, detail },
        ],
        datasets: {},
      };
    },
  };
}

export const s06Extract: StageModule = makeS06Extract();
