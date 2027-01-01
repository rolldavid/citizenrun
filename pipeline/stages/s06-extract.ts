// Stage 6's extract output (PIPE-crawl-extract, PIPE-second-pass, PIPE-confidence): office facts,
// deadline notices, roster names and notice candidates built from the findings files of the
// state's current text units, those the `units` file of `s06-crawl` lists, and the conflicts of its
// page values with the earlier stages' values. Rebuilt by every collect run.
import { gunzipSync } from 'node:zlib';
import { ACT_ON_FIELDS, HOLDER_DETAIL_FIELDS } from '@citizenrun/ai';
import type { ExtractionField } from '@citizenrun/ai';
import { looksPersonal, nameKey, parseName } from '@citizenrun/shared';
import { readPageIndex } from '../crawlers/page-index.ts';
import { OFFICE_COLUMN } from '../extract/canonical.ts';
import {
  conflictRows,
  officeSeats,
  readOfficeInputs,
  referenceEvidence,
  writeExtractConflicts,
} from '../extract/conflicts.ts';
import type { OfficeSeats } from '../extract/conflicts.ts';
import { readFindings } from '../extract/findings-file.ts';
import type { Finding, FindingsFile } from '../extract/findings-file.ts';
import { isQuoteGrounded, textKeys } from '../extract/grounding.ts';
import type { TextKeys } from '../extract/grounding.ts';
import {
  cleanHolderName,
  disqualifiedHolderQuoteReason,
  holderDetailColumns,
  holderDetails,
} from '../extract/holder-details.ts';
import { fileGroups } from '../extract/parallel-files.ts';
import { readLocalFindings } from '../extract/local-findings-file.ts';
import type { LocalFindingsFile } from '../extract/local-findings-file.ts';
import {
  CandidateFindingRowSchema,
  HolderRowSchema,
  NoticeRowSchema,
  S06_CRAWL_FILES,
  S06_EXTRACT_FILES,
  UnitRowSchema,
} from '../extract/stage6-files.ts';
import type {
  CandidateFindingRow,
  HolderRow,
  NoticeRow,
  PageIndexRow,
  UnitRow,
} from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { canonicalJson } from '../lib/confidence.ts';
import type { EvidenceKind } from '../lib/confidence.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { StageOutputMismatchError } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { StageFileInvalid, listStageStates, loadStageRows } from './shared/stage-io.ts';

export type PreviousExtractOutputs = {
  readonly facts: readonly Fact[];
  readonly notices: readonly NoticeRow[];
  readonly holders: readonly HolderRow[];
  readonly candidates: readonly CandidateFindingRow[];
};

export type ExtractInput = {
  readonly state: string;
  /** Run date (`YYYY-MM-DD`); used to expire holders whose term_end has already passed. */
  readonly today?: string;
  readonly units: readonly UnitRow[];
  /** By url. */
  readonly pageIndex: ReadonlyMap<string, PageIndexRow>;
  /** By unit_sha256. */
  readonly findingsA: ReadonlyMap<string, FindingsFile>;
  /** By unit_sha256. */
  readonly findingsB: ReadonlyMap<string, FindingsFile>;
  /** By unit_sha256: the local model's files, which stand in for pass B. */
  readonly findingsL: ReadonlyMap<string, LocalFindingsFile>;
  /** By office slug: the seat counts the vacancy rule reads (stages 2 and 4). */
  readonly offices: ReadonlyMap<string, OfficeSeats>;
  /** Previous extract outputs for this state, used to preserve still-grounded facts on changed pages. */
  readonly previousOutputs?: PreviousExtractOutputs;
  /** Stored text by unit_sha256 for waiting text units that may carry forward grounded facts. */
  readonly unitTexts?: ReadonlyMap<string, string>;
};

export type ExtractOutputs = {
  readonly facts: readonly Fact[];
  readonly notices: readonly NoticeRow[];
  readonly holders: readonly HolderRow[];
  readonly candidates: readonly CandidateFindingRow[];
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

/** The two fields that become nothing from one pass: a vacancy and a candidate's name (7.2). */
const TWO_PASS_ONLY: ReadonlySet<ExtractionField> = new Set<ExtractionField>([
  'vacant_seats',
  'candidate_name',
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
 * dropped, except `holder_name` and `candidate_name`, whose names are each kept; an act-on field
 * is compared with pass B and the local model (PIPE-second-pass's table). Agreement is
 * `page_two_pass`, Medium however many passes agree (D-073). A candidate's name agrees when a
 * second pass gives that name; a name no second pass gives stays `page`.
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
    if (first.field === 'candidate_name') {
      // A notice names one candidate per finding: each name is compared on its own.
      const values = second?.get(`${refKey.get(first.ref) ?? ''}|${first.field}`);
      for (const finding of distinct.values()) {
        let kind: EvidenceKind = 'page';
        if (finding.scanned) kind = 'scanned';
        else if (values?.has(canonicalJson(finding.value)) === true) kind = 'page_two_pass';
        add(finding.ref, {
          field: finding.field,
          value: finding.value,
          quote: finding.quote,
          kind,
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

/**
 * 7.2's vacancy rule: a two-pass value v is the office's `vacant_seats_up_next` = min(v,
 * `seats_up_next`) only when `seats_up_next` is known and the office has one seat or elects every
 * seat next; otherwise null (counted `vacancy_unplaced`, written nowhere).
 */
function placedVacancy(vacant: number, office: OfficeSeats | undefined): number | null {
  if (office === undefined || office.seats_up_next === null || office.seats_known === false) {
    return null;
  }
  if (office.seats !== 1 && office.seats_up_next !== office.seats) return null;
  return Math.min(vacant, office.seats_up_next);
}

/** One row per office, name and page: two text units of one page that name a candidate are one row. */
function uniqueCandidates(rows: CandidateFindingRow[]): CandidateFindingRow[] {
  rows.sort(
    (x, y) =>
      byString(x.office_slug, y.office_slug) ||
      byString(x.name, y.name) ||
      byString(x.page_url, y.page_url),
  );
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = JSON.stringify([row.office_slug, row.name, row.page_url]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Facts, notices, holders and candidates of one state's units and findings (PIPE-crawl-extract
 * outputs).
 */
export function buildExtractOutputs(input: ExtractInput): ExtractOutputs {
  const counts: Record<string, number> = {};
  const facts: Fact[] = [];
  const notices: NoticeRow[] = [];
  const rawHolders: {
    readonly row: HolderRow;
    readonly nameKey: string;
    readonly pageKind: UnitRow['page_kind'];
    readonly carried: boolean;
  }[] = [];
  const candidates: CandidateFindingRow[] = [];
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

  const extractedShas = new Set<string>();
  const waitingByUrl = new Map<string, { readonly unit: UnitRow; readonly keys: TextKeys }[]>();

  for (const [sha, { unit, jurisdictions }] of units) {
    const a = input.findingsA.get(sha);
    if (a === undefined) {
      for (const key of jurisdictions) queued.add(key);
      if (unit.content === 'text') {
        const text = input.unitTexts?.get(sha);
        if (text !== undefined && text !== '') {
          const list = waitingByUrl.get(unit.url) ?? [];
          list.push({ unit, keys: textKeys(text) });
          waitingByUrl.set(unit.url, list);
        }
      }
      continue;
    }
    extractedShas.add(sha);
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
        if (TWO_PASS_ONLY.has(item.field) && item.kind !== 'page_two_pass') {
          bump(counts, 'single_pass_dropped');
          continue;
        }
        if (item.field === 'vacant_seats') {
          const placed =
            typeof item.value === 'number'
              ? placedVacancy(item.value, input.offices.get(ref.key))
              : null;
          if (placed === null) {
            bump(counts, 'vacancy_unplaced');
            continue;
          }
          facts.push({
            table: 'offices',
            key: ref.key,
            field: 'vacant_seats_up_next',
            value: placed,
            evidence: { ...evidence(item), value: placed },
            origin: 's06-extract',
          });
          continue;
        }
        if (item.field === 'candidate_name') {
          if (typeof item.value !== 'string') continue;
          candidates.push({
            office_slug: ref.key,
            name: item.value,
            page_url: unit.url,
            page_kind: unit.page_kind,
            page_title: null,
            // Never a candidate's address: a quote that looks personal is the name alone (D-084).
            quote: looksPersonal(item.quote) ? item.value : item.quote,
            evidence: 'page_two_pass',
            checked_at: checkedAt,
          });
          continue;
        }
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
          const cleaned = cleanHolderName(item.value);
          if (cleaned === null) {
            bump(counts, 'holder_name_invalid');
            continue;
          }
          const office = input.offices.get(ref.key);
          const seats = office?.seats ?? null;
          const disqualifiedWord = disqualifiedHolderQuoteReason(
            item.quote,
            cleaned,
            seats,
            office?.office_type_id,
            office?.title,
          );
          if (disqualifiedWord !== null) {
            bump(counts, 'holder_quote_disqualified');
            bump(
              counts,
              `holder_quote_disqualified:${office?.office_type_id ?? 'unknown'}:${disqualifiedWord}`,
            );
            continue;
          }
          const rawDetails = holderDetailColumns(details, refId, item.value);
          const detailCols =
            rawDetails.seat_label !== undefined || rawDetails.term_end !== undefined
              ? rawDetails
              : holderDetailColumns(details, refId, cleaned);
          const termCutoff = input.today ?? checkedAt.slice(0, 10);
          if (
            detailCols.term_end !== undefined &&
            detailCols.term_end < termCutoff.slice(0, detailCols.term_end.length)
          ) {
            bump(counts, 'holder_term_expired');
            continue;
          }
          const parsed = parseName(cleaned, 'first_last');
          const key = nameKey(parsed.first, parsed.last);
          if (key === null) {
            bump(counts, 'holder_name_invalid');
            continue;
          }
          rawHolders.push({
            row: {
              office_key: ref.key,
              name: cleaned,
              unit_sha256: unit.unit_sha256,
              url: unit.url,
              quote: item.quote,
              evidence_kind: item.kind === 'scanned' ? 'scanned' : 'page',
              checked_at: checkedAt,
              model: a.model,
              ...detailCols,
            },
            nameKey: key,
            pageKind: unit.page_kind,
            carried: false,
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

  // When a page changed and its new text units wait in the model queue, carry forward previous
  // findings for the same URL whose quote still grounds verbatim in the new text, preserving the
  // original checked_at date without making any model call.
  if (input.previousOutputs !== undefined && waitingByUrl.size > 0) {
    const matchUnit = (url: string, quote: string): UnitRow | null => {
      const entries = waitingByUrl.get(url);
      if (entries === undefined) return null;
      for (const entry of entries) {
        if (isQuoteGrounded(quote, entry.keys)) return entry.unit;
      }
      return null;
    };
    const emittedFacts = new Set(
      facts.map((fact) =>
        JSON.stringify([
          fact.table,
          fact.key,
          fact.field,
          fact.evidence.source_url,
          canonicalJson(fact.value),
        ]),
      ),
    );
    for (const fact of input.previousOutputs.facts) {
      const url = fact.evidence.source_url;
      if (url === null || !waitingByUrl.has(url)) continue;
      if (fact.evidence.kind === 'scanned' || fact.evidence.quote === null) continue;
      const key = JSON.stringify([
        fact.table,
        fact.key,
        fact.field,
        url,
        canonicalJson(fact.value),
      ]);
      if (emittedFacts.has(key)) continue;
      if (matchUnit(url, fact.evidence.quote) !== null) {
        facts.push(fact);
        emittedFacts.add(key);
        bump(counts, 'carried_facts');
      } else {
        bump(counts, 'carried_dropped');
      }
    }
    for (const row of input.previousOutputs.notices) {
      if (!waitingByUrl.has(row.url) || row.evidence_kind === 'scanned') continue;
      if (extractedShas.has(row.unit_sha256)) continue;
      const matched = matchUnit(row.url, row.quote);
      if (matched !== null) {
        notices.push({ ...row, unit_sha256: matched.unit_sha256 });
        bump(counts, 'carried_notices');
      } else {
        bump(counts, 'carried_dropped');
      }
    }
    for (const row of input.previousOutputs.holders) {
      if (!waitingByUrl.has(row.url) || row.evidence_kind === 'scanned') continue;
      if (extractedShas.has(row.unit_sha256)) continue;
      if (
        row.term_end !== undefined &&
        input.today !== undefined &&
        row.term_end < input.today.slice(0, row.term_end.length)
      ) {
        bump(counts, 'carried_term_expired');
        continue;
      }
      const matched = matchUnit(row.url, row.quote);
      if (matched === null) {
        bump(counts, 'carried_dropped');
        continue;
      }
      const parsed = parseName(row.name, 'first_last');
      const key = nameKey(parsed.first, parsed.last);
      if (key === null) continue;
      const keepSeat =
        row.seat_label !== undefined &&
        row.seat_quote !== undefined &&
        matchUnit(row.url, row.seat_quote) !== null;
      const keepTermEnd =
        row.term_end !== undefined &&
        row.term_end_quote !== undefined &&
        matchUnit(row.url, row.term_end_quote) !== null;
      const carriedRow: HolderRow = {
        office_key: row.office_key,
        name: row.name,
        unit_sha256: matched.unit_sha256,
        url: row.url,
        quote: row.quote,
        evidence_kind: row.evidence_kind,
        checked_at: row.checked_at,
        ...(row.model === undefined ? {} : { model: row.model }),
        ...(keepSeat ? { seat_label: row.seat_label, seat_quote: row.seat_quote } : {}),
        ...(keepTermEnd ? { term_end: row.term_end, term_end_quote: row.term_end_quote } : {}),
      };
      rawHolders.push({
        row: carriedRow,
        nameKey: key,
        pageKind: matched.page_kind,
        carried: true,
      });
      bump(counts, 'carried_holders');
    }
    const emittedCandidates = new Set(
      candidates.map((row) => JSON.stringify([row.office_slug, row.name, row.page_url])),
    );
    for (const row of input.previousOutputs.candidates) {
      if (!waitingByUrl.has(row.page_url)) continue;
      const key = JSON.stringify([row.office_slug, row.name, row.page_url]);
      if (emittedCandidates.has(key)) continue;
      if (matchUnit(row.page_url, row.quote) !== null) {
        candidates.push(row);
        emittedCandidates.add(key);
        bump(counts, 'carried_candidates');
      } else {
        bump(counts, 'carried_dropped');
      }
    }
  }

  // Deduplicate cleaned holders by (office_key, nameKey), preferring non-scanned, roster pages
  // and rows carrying seat or term-end details. When an office's roster page(s) fit its seat count
  // and notice pages alone push it over capacity, drop the notice-only extras.
  const pageKindRank = (kind: UnitRow['page_kind']): number =>
    kind === 'roster' ? 3 : kind === 'site' ? 2 : kind === 'notice' ? 1 : 0;
  const holderRank = (item: (typeof rawHolders)[number]): number =>
    (item.row.evidence_kind === 'scanned' ? 0 : 1000) +
    (item.carried ? 0 : 100) +
    pageKindRank(item.pageKind) * 10 +
    (item.row.seat_label !== undefined ? 2 : 0) +
    (item.row.term_end !== undefined ? 1 : 0);
  const byOfficeAndName = new Map<string, (typeof rawHolders)[number]>();
  for (const item of rawHolders) {
    const slot = `${item.row.office_key}|${item.nameKey}`;
    const existing = byOfficeAndName.get(slot);
    if (
      existing === undefined ||
      holderRank(item) > holderRank(existing) ||
      (holderRank(item) === holderRank(existing) &&
        (byString(item.row.url, existing.row.url) || byString(item.row.name, existing.row.name)) <
          0)
    ) {
      byOfficeAndName.set(slot, item);
    }
  }
  const byOffice = new Map<string, (typeof rawHolders)[number][]>();
  for (const item of byOfficeAndName.values()) {
    const list = byOffice.get(item.row.office_key) ?? [];
    list.push(item);
    byOffice.set(item.row.office_key, list);
  }
  const holders: HolderRow[] = [];
  for (const [officeKey, rawItems] of byOffice) {
    const seats = input.offices.get(officeKey)?.seats ?? null;
    const rawNonScanned = rawItems.filter((item) => item.row.evidence_kind !== 'scanned');
    const freshNonScanned = rawNonScanned.filter((item) => !item.carried);
    let items = rawItems;
    if (freshNonScanned.length > 0 && rawNonScanned.some((item) => item.carried)) {
      let newestFreshCheckedAt = freshNonScanned[0]?.row.checked_at ?? '';
      for (const item of freshNonScanned) {
        if (item.row.checked_at > newestFreshCheckedAt) {
          newestFreshCheckedAt = item.row.checked_at;
        }
      }
      const overCapacityWithFresh =
        seats !== null && rawNonScanned.length > seats && freshNonScanned.length <= seats;
      items = rawItems.filter((item) => {
        if (!item.carried || item.row.evidence_kind === 'scanned') return true;
        if (item.row.checked_at < newestFreshCheckedAt || overCapacityWithFresh) {
          bump(counts, 'carried_superseded');
          return false;
        }
        return true;
      });
    }
    const nonScanned = items.filter((item) => item.row.evidence_kind !== 'scanned');
    const rosterItems = nonScanned.filter((item) => item.pageKind === 'roster');
    const siteItems = nonScanned.filter((item) => item.pageKind === 'site');
    const hasNotice = nonScanned.some((item) => item.pageKind === 'notice');
    const hasSite = siteItems.length > 0;
    if (
      seats !== null &&
      nonScanned.length > seats &&
      (hasNotice || hasSite) &&
      rosterItems.length >= 1 &&
      rosterItems.length <= seats
    ) {
      for (const item of items) {
        if (item.row.evidence_kind !== 'scanned' && item.pageKind !== 'roster') {
          bump(
            counts,
            item.pageKind === 'notice' ? 'holder_notice_over_seats' : 'holder_site_over_seats',
          );
          continue;
        }
        holders.push(item.row);
      }
      continue;
    }
    if (
      seats !== null &&
      nonScanned.length > seats &&
      rosterItems.length === 0 &&
      hasNotice &&
      siteItems.length >= 1 &&
      siteItems.length <= seats
    ) {
      for (const item of items) {
        if (item.pageKind === 'notice' && item.row.evidence_kind !== 'scanned') {
          bump(counts, 'holder_notice_over_seats');
          continue;
        }
        holders.push(item.row);
      }
      continue;
    }
    for (const item of items) holders.push(item.row);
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
    candidates: uniqueCandidates(candidates),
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
  const hashes = [...new Set(units.map((unit) => unit.unit_sha256))];
  for await (const { row: sha, result: file } of fileGroups(
    hashes,
    (sha) => sha,
    (sha) => readFindings(ctx.bucket, sha, pass),
    16,
  )) {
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
  const hashes = [...new Set(units.map((unit) => unit.unit_sha256))];
  for await (const { row: sha, result: file } of fileGroups(
    hashes,
    (sha) => sha,
    (sha) => readLocalFindings(ctx.bucket, sha),
    16,
  )) {
    if (file !== null) {
      files.set(sha, file);
    }
  }
  return files;
}

/** Reads a state's previous `s06-extract` outputs; missing or unreadable files read as empty. */
async function previousOutputsOf(ctx: RunContext, state: string): Promise<PreviousExtractOutputs> {
  const safeLoad = async <T>(
    name: string,
    schema: Parameters<typeof loadStageRows<T>>[4],
  ): Promise<readonly T[]> => {
    try {
      return (await loadStageRows(ctx, 's06-extract', state, name, schema)) ?? [];
    } catch (error) {
      if (error instanceof StageFileInvalid || error instanceof StageOutputMismatchError) {
        return [];
      }
      throw error;
    }
  };
  return {
    facts: await safeLoad(S06_EXTRACT_FILES.facts, FactSchema),
    notices: await safeLoad(S06_EXTRACT_FILES.notices, NoticeRowSchema),
    holders: await safeLoad(S06_EXTRACT_FILES.holders, HolderRowSchema),
    candidates: await safeLoad(S06_EXTRACT_FILES.candidates, CandidateFindingRowSchema),
  };
}

/** Stored texts of waiting units whose URL appears in `previousOutputs`, by unit hash. */
async function waitingUnitTextsOf(
  ctx: RunContext,
  units: readonly UnitRow[],
  findingsA: ReadonlyMap<string, FindingsFile>,
  previousOutputs: PreviousExtractOutputs,
): Promise<ReadonlyMap<string, string>> {
  const urls = new Set<string>();
  for (const fact of previousOutputs.facts) {
    if (fact.evidence.source_url !== null) urls.add(fact.evidence.source_url);
  }
  for (const row of previousOutputs.notices) urls.add(row.url);
  for (const row of previousOutputs.holders) urls.add(row.url);
  for (const row of previousOutputs.candidates) urls.add(row.page_url);
  const hashes = [
    ...new Set(
      units
        .filter(
          (unit) =>
            unit.content === 'text' && !findingsA.has(unit.unit_sha256) && urls.has(unit.url),
        )
        .map((unit) => unit.unit_sha256),
    ),
  ];
  const texts = new Map<string, string>();
  for await (const { row: sha, result: bytes } of fileGroups(
    hashes,
    (sha) => sha,
    (sha) => ctx.bucket.getBytes(bucketKeys.textCache(sha)),
    16,
  )) {
    if (bytes !== null) {
      texts.set(sha, gunzipSync(bytes).toString('utf8'));
    }
  }
  return texts;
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
      const officeInputs = await readOfficeInputs(ctx, state);
      const findingsA = await findingsOf(ctx, units, 'A');
      const hasWaitingText = units.some(
        (unit) => unit.content === 'text' && !findingsA.has(unit.unit_sha256),
      );
      const previousOutputs = hasWaitingText ? await previousOutputsOf(ctx, state) : undefined;
      const unitTexts =
        previousOutputs !== undefined
          ? await waitingUnitTextsOf(ctx, units, findingsA, previousOutputs)
          : undefined;
      const built = buildExtractOutputs({
        state,
        today: ctx.today,
        units,
        pageIndex: await readPageIndex(ctx.bucket, state),
        findingsA,
        findingsB: await findingsOf(ctx, units, 'B'),
        findingsL: await localFindingsOf(ctx, units),
        offices: officeSeats(officeInputs),
        ...(previousOutputs === undefined ? {} : { previousOutputs }),
        ...(unitTexts === undefined ? {} : { unitTexts }),
      });
      const conflicts = conflictRows(
        built.facts,
        referenceEvidence(officeInputs, built.facts),
        ctx.now,
      );
      if (conflicts.refused > 0) {
        built.counts['conflict_rows_refused'] = conflicts.refused;
      }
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
        await opts.out.writeRows(
          S06_EXTRACT_FILES.candidates,
          built.candidates.map((row) => CandidateFindingRowSchema.parse(row)),
        ),
      ];
      // The state's disagreements replace the last run's (pipeline/lib/conflicts.ts).
      if (!opts.dryRun) {
        await writeExtractConflicts(ctx, state, conflicts.rows);
      }
      const detail = [
        `units_extracted=${String(built.unitsExtracted)}`,
        `units_queued=${String(built.unitsQueued)}`,
        `facts=${String(built.facts.length)}`,
        `notices=${String(built.notices.length)}`,
        `holders=${String(built.holders.length)}`,
        `candidates=${String(built.candidates.length)}`,
        `conflicts=${String(conflicts.rows.length)}`,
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
