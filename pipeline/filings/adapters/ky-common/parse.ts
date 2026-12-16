// The parse both Kentucky lists share: the combined body's records to allow-listed rows (D-084).
// Each adapter names its export's columns; only the cells of the allow-listed columns are read.
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { joinNameColumns, nameParts } from '../../name-parts.ts';
import { filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';
import type { ParseContext, ParseResult, ParsedFiling } from '../../types.ts';
import { resolveKyElection } from './election-label.ts';
import {
  KY_PART_COLUMNS,
  KY_STATE,
  kyCell,
  kyDistrictText,
  kyFiledOn,
  kyFlagSet,
  kyOfficeText,
  kyRecords,
  kyStatus,
} from './lists.ts';

/** The export columns a list's parse reads, by name; null where the list has none. */
export type KyListColumns = {
  readonly last: string;
  readonly first: string;
  readonly middle: string;
  readonly suffix: string;
  readonly party: string;
  readonly office: string;
  readonly description: string | null;
  readonly district: string;
  readonly division: string | null;
  readonly county: string | null;
  readonly filed: string;
  readonly unexpired: string;
  /** The status flag columns, in the export's order. */
  readonly flags: readonly string[];
};

export type KyListSpec = {
  readonly sourceId: string;
  readonly listUrl: string;
  /** The export's header, in order. */
  readonly columns: readonly string[];
  readonly read: KyListColumns;
  readonly statusMap: StatusMap;
  readonly presence: CandidacyStatusFromFiling;
  readonly resolveOffice: (row: AllowedFilingRow, parse: ParseContext) => string | null;
  /** True for a placed row the list does not own (another list is its source): counted, not written. */
  readonly withhold?: (officeSlug: string, parse: ParseContext) => boolean;
};

/** The lists write a candidate's name in separate columns; joined, it reads last name first. */
export const KY_NAME_FORMAT: 'last_first' | 'first_last' = 'last_first';

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** Pure: a list's combined body to allow-listed rows. */
export function parseKyList(raw: Uint8Array, parse: ParseContext, spec: KyListSpec): ParseResult {
  const records = kyRecords(raw, spec.columns);
  const at = (column: string): number => KY_PART_COLUMNS.length + spec.columns.indexOf(column);
  const read = spec.read;
  const index = {
    label: KY_PART_COLUMNS.indexOf('PartLabel'),
    last: at(read.last),
    first: at(read.first),
    middle: at(read.middle),
    suffix: at(read.suffix),
    party: at(read.party),
    office: at(read.office),
    description: read.description === null ? null : at(read.description),
    district: at(read.district),
    division: read.division === null ? null : at(read.division),
    county: read.county === null ? null : at(read.county),
    filed: at(read.filed),
    unexpired: at(read.unexpired),
    flags: read.flags.map((column) => ({ column, index: at(column) })),
  };
  let errors = 0;
  let withheld = 0;
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  for (const record of records) {
    const partyLabel = kyCell(record, index.party);
    if (partyLabel !== '') {
      partyLabels.add(partyLabel);
    }
    const status = kyStatus(
      index.flags.map((flag) => ({ column: flag.column, value: kyCell(record, flag.index) })),
      spec.statusMap,
      spec.presence,
    );
    for (const label of status.labels) {
      statusLabels.add(label);
    }
    const result = status.status === null ? null : readRecord(record, status.status);
    if (result === null) {
      errors += 1;
      continue;
    }
    if (result.officeHint !== null && spec.withhold?.(result.officeHint, parse) === true) {
      withheld += 1;
      continue;
    }
    const key = filingKey({
      state: KY_STATE,
      source: spec.sourceId,
      electionDate: result.row.election_date,
      officeText: result.row.office_text,
      rawName: result.row.name,
    });
    // The same candidate twice for one office and date is one filing; a copy that disagrees is counted.
    const plain = JSON.stringify(result);
    const before = seen.get(key);
    if (before !== undefined) {
      if (before !== plain) {
        errors += 1;
      }
      continue;
    }
    seen.set(key, plain);
    rows.push({ ...result, facts: [] });
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    ...(withheld > 0 ? { withheld } : {}),
    // The combined header read and every part a workbook of the list's header or none (kyRecords,
    // kyPartRows): no record is the list answering that no one has filed, as the county list does
    // once a cycle's filings are cleared. A changed export is FilingFormatError before this.
    ...(records.length === 0 ? { listedEmpty: true } : {}),
  };

  /** One record to its allow-listed fields, or null when a required field is empty, a field looks personal or its election cannot be placed. */
  function readRecord(record: readonly string[], status: CandidacyStatusFromFiling): Read | null {
    const office = kyCell(record, index.office);
    const name = joinNameColumns({
      first: kyCell(record, index.first),
      middle: kyCell(record, index.middle),
      last: kyCell(record, index.last),
      suffix: kyCell(record, index.suffix),
    });
    if (office === '' || name === null) {
      return null;
    }
    const county = index.county === null ? '' : kyCell(record, index.county);
    const party = filingParty(kyCell(record, index.party));
    const filedOn = kyFiledOn(kyCell(record, index.filed));
    const label = kyCell(record, index.label);
    const first = resolveKyElection({ label, party, filedOn, officeSlug: null }, parse);
    if (first === null) {
      return null;
    }
    const draft: AllowedFilingRow = {
      name,
      ...nameParts(name, KY_NAME_FORMAT),
      office_text: kyOfficeText(
        office,
        index.description === null ? '' : kyCell(record, index.description),
        kyFlagSet(kyCell(record, index.unexpired)),
      ),
      district_text: kyDistrictText(
        kyCell(record, index.district),
        index.division === null ? '' : kyCell(record, index.division),
      ),
      jurisdiction_text: county === '' ? null : county,
      party,
      filed_on: filedOn,
      status,
      election_date: first.date,
      source_url: spec.listUrl,
    };
    const officeHint = spec.resolveOffice(draft, parse);
    const placed =
      officeHint === null
        ? null
        : resolveKyElection({ label, party, filedOn, officeSlug: officeHint }, parse);
    const election = placed ?? first;
    // A contact detail typed into an allow-listed cell (an email in a name cell) is not read (D-084).
    if (Object.values(draft).some((value) => typeof value === 'string' && looksPersonal(value))) {
      return null;
    }
    return {
      row: { ...draft, election_date: election.date },
      electionKind: election.kind,
      officeHint,
    };
  }
}

/**
 * True for an office the Secretary of State takes the filings of: an office of the state (statewide,
 * Commonwealth's attorneys and courts on their circuits and districts), never one of a county, a
 * city or a district less than a county (KRS 118.165(1)).
 */
export function kyFiledWithSecretaryOfState(officeSlug: string, parse: ParseContext): boolean {
  return parse.offices.some(
    (office) => office.slug === officeSlug && office.jurisdictionKey === `state:${KY_STATE}`,
  );
}
