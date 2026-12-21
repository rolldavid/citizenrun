// The correction loop's evidence in the bundle writer's merge (PIPE-field-report-loop "Into the
// bundle"): an office column as a `field_report` fact, a date as a scraped notice on the path stage
// 6's notices take, and after the merge one `field_report_resolutions` row per report whose every
// value the merged data now holds (B-field_report_resolutions).
import { BFieldReportResolutionSchema } from '@citizenrun/shared';
import type { BFieldReportResolution } from '@citizenrun/shared';
import type {
  FieldReportEvidence,
  FieldReportRecord,
  FieldReportState,
} from '../extract/field-reports.ts';
import { NoticeRowSchema } from '../extract/stage6-files.ts';
import type { NoticeRow } from '../extract/stage6-files.ts';
import { canonicalJson } from '../lib/confidence.ts';
import type { Fact } from '../lib/facts.ts';

/** `undefined`: no such row. */
export type MergedValue = (
  table: 'offices' | 'elections' | 'filing_tracks',
  key: string,
  column: string,
) => unknown;

/** The statuses whose evidence joins the merge: kept after the outcome, because it is still evidence. */
const WITH_EVIDENCE: ReadonlySet<FieldReportRecord['status']> = new Set([
  'supported',
  'resolved',
  'not_supported',
]);

/** The statuses that give a resolutions row while their values hold. */
const RESOLVING: ReadonlySet<FieldReportRecord['status']> = new Set(['supported', 'resolved']);

/** The 7.2 field a dated column's notice carries. */
const NOTICE_FIELD: Readonly<Record<string, NoticeRow['field']>> = {
  'elections.election_date': 'election_date',
  'filing_tracks.opens_on': 'filing_opens',
  'filing_tracks.closes_on': 'filing_closes',
  'filing_tracks.closes_time': 'filing_closes_time',
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The records in report id order. */
function records(state: FieldReportState): FieldReportRecord[] {
  return Object.keys(state.reports)
    .sort(byteOrder)
    .flatMap((id) => {
      const record = state.reports[id];
      return record === undefined ? [] : [record];
    });
}

/** Each `offices` evidence entry of a supported, resolved or not-supported report as a fact. */
export function fieldReportFacts(state: FieldReportState): Fact[] {
  const facts: Fact[] = [];
  for (const record of records(state)) {
    if (!WITH_EVIDENCE.has(record.status)) continue;
    for (const entry of record.evidence) {
      if (entry.table !== 'offices') continue;
      const value = Array.isArray(entry.value) ? [...entry.value] : entry.value;
      facts.push({
        table: 'offices',
        key: entry.key,
        field: entry.column,
        value,
        evidence: {
          kind: 'field_report',
          value,
          source_url: entry.source_url,
          quote: entry.quote,
          rule_citation: null,
          checked_at: entry.checked_at,
        },
        origin: 's06-extract',
      });
    }
  }
  return facts;
}

/** Each election or filing-track date of the same reports as one scraped notice, given once. */
export function fieldReportNotices(state: FieldReportState): NoticeRow[] {
  const seen = new Set<string>();
  const notices: NoticeRow[] = [];
  for (const record of records(state)) {
    if (!WITH_EVIDENCE.has(record.status)) continue;
    for (const entry of record.evidence) {
      const field = NOTICE_FIELD[`${entry.table}.${entry.column}`];
      if (field === undefined || typeof entry.value !== 'string') continue;
      const row = NoticeRowSchema.parse({
        ref_kind: 'contest',
        ref_key: entry.ref_key,
        unit_sha256: entry.unit_sha256,
        url: record.final_url ?? entry.source_url,
        field,
        value: entry.value,
        election_date: null,
        evidence_kind: 'notice',
        quote: entry.quote,
        checked_at: entry.checked_at,
      });
      const key = canonicalJson(row);
      if (seen.has(key)) continue;
      seen.add(key);
      notices.push(row);
    }
  }
  return notices;
}

/** Arrays sorted and unique in both, so list values compare as sets. */
function comparable(value: unknown): string {
  if (Array.isArray(value)) {
    return canonicalJson([...new Set(value.map(String))].sort(byteOrder));
  }
  return canonicalJson(value);
}

function holds(entry: FieldReportEvidence, merged: MergedValue): boolean {
  const value = merged(entry.table, entry.key, entry.column);
  return value !== undefined && value !== null && comparable(value) === comparable(entry.value);
}

/**
 * One row per supported or resolved report on an office of this bundle whose every evidence entry
 * equals the merged value of its target, sorted by `source_key`. A resolved report is listed again
 * while its value holds: the loader changes only reports still open.
 */
export function resolutionRows(
  state: FieldReportState,
  merged: MergedValue,
  officeSlugs: ReadonlySet<string>,
): BFieldReportResolution[] {
  const rows: BFieldReportResolution[] = [];
  for (const record of records(state)) {
    if (!RESOLVING.has(record.status)) continue;
    if (!officeSlugs.has(record.office_slug) || record.evidence.length === 0) continue;
    if (!record.evidence.every((entry) => holds(entry, merged))) continue;
    rows.push(
      BFieldReportResolutionSchema.parse({
        source_key: record.report_id,
        report_id: record.report_id,
        office_key: record.office_slug,
        field: record.field,
      }),
    );
  }
  return rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
}
