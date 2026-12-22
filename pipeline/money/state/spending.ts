// A state campaign's own spending by purpose (PIPE-money-state step 4b, T-money_spending_lines,
// T-money_spending_payees). Pure: the run reads the adapter's expenditures and expenditure totals
// per window and hands them here. A row's purpose comes from the state's own code through the
// profile's `purposeClasses`, else from the reviewed purpose map by its purpose text, else it is
// `not_categorised`; the purpose text is read by that lookup only and never kept. A payee is named
// only when the state's own entity code makes it an organisation and its name holds no personal
// data; every other payee is an individual, counted by an in-memory hash and never stored.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { spendingAgreement } from '@citizenrun/shared/funding';
import type { SpendingBasis, SpendingPurpose, TotalsAgreement } from '@citizenrun/shared/funding';
import { spendingLineKey } from '@citizenrun/shared/kinds';
import type { BMoneySpendingLine, BMoneySpendingPayee } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import {
  SPENDING_PURPOSES_FILE,
  loadSpendingPurposes,
  normalisePurposeText,
} from '../../lib/data-files-spending.ts';
import type { SpendingPurposeMap } from '../../lib/data-files-spending.ts';
import { inStateWindow } from './rows.ts';
import type {
  StateAdapterProfile,
  StateExpenditureRow,
  StateExpenditureTotal,
  StateWindow,
} from './types.ts';

/**
 * The reviewed purpose map's purpose for a row's purpose text (DATA-funding-spending-purposes),
 * or null when the map holds no entry for it. The text is normalised by the lookup itself.
 */
export type PurposeMapLookup = (purposeText: string | null) => SpendingPurpose | null;

/** The map as it starts: no reviewed entry, so every uncoded row is `not_categorised`. */
export const NO_PURPOSE_MAP: PurposeMapLookup = () => null;

/** Lookup over a reviewed purpose map using the shared purpose-text normaliser. */
export function purposeMapLookup(map: SpendingPurposeMap): PurposeMapLookup {
  if (map.size === 0) {
    return NO_PURPOSE_MAP;
  }
  return (purposeText) =>
    purposeText === null ? null : (map.get(normalisePurposeText(purposeText)) ?? null);
}

/**
 * Loads `<repoRoot>/data/funding/spending-purposes.yaml` as a lookup. A checkout without the file
 * returns `NO_PURPOSE_MAP`.
 */
export function loadStatePurposeMap(repoRoot: string): PurposeMapLookup {
  const dataDir = join(repoRoot, 'data');
  if (!existsSync(join(dataDir, SPENDING_PURPOSES_FILE))) {
    return NO_PURPOSE_MAP;
  }
  return purposeMapLookup(loadSpendingPurposes(dataDir));
}

/** What the run read for one window: the adapter's expenditures and expenditure totals. */
export type WindowExpenditures = {
  readonly window: StateWindow;
  readonly rows: readonly StateExpenditureRow[];
  readonly totals: readonly StateExpenditureTotal[];
};

/** Fewer distinct individuals than this in a group: their total is withheld (D-414 rule 6). */
export const INDIVIDUAL_PAYEES_MIN = 5;

/** The longest payee name stored (T-money_spending_payees). */
const PAYEE_NAME_MAX = 200;

/** The payee entity codes a payee row can carry (B-money_spending_payees). */
const ENTITY_CODE = /^[A-Za-z0-9._-]{1,32}$/;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** NFKD without combining marks, upper case, ASCII letters and digits only, runs of spaces as one. */
export function normaliseSpendingText(text: string): string {
  return normalisePurposeText(text);
}

/** A filed name with control characters as spaces and its whitespace collapsed. */
function collapsed(text: string): string {
  return text
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

type PurposeDecision = {
  readonly purpose: SpendingPurpose;
  readonly basis: SpendingBasis;
  /** A filed code the profile does not list. */
  readonly unknownCode: boolean;
};

function hasKey<T>(record: Readonly<Record<string, T>> | undefined, key: string): boolean {
  return record !== undefined && Object.prototype.hasOwnProperty.call(record, key);
}

/**
 * A row's purpose: the profile's purpose for its filed code (`filed_code`); else the reviewed map's
 * purpose for its text (`purpose_map`); else `not_categorised` (`none`). A code the profile maps to
 * `not_categorised` places nothing, as an uncoded row.
 */
export function statePurposeOf(
  row: Pick<StateExpenditureRow, 'purposeCode' | 'purposeText'>,
  purposeClasses: StateAdapterProfile['purposeClasses'],
  lookup: PurposeMapLookup,
): PurposeDecision {
  const code = row.purposeCode?.trim() ?? '';
  let unknownCode = false;
  if (code !== '') {
    if (hasKey(purposeClasses, code)) {
      const purpose = purposeClasses?.[code];
      if (purpose !== undefined && purpose !== 'not_categorised') {
        return { purpose, basis: 'filed_code', unknownCode };
      }
    } else {
      unknownCode = true;
    }
  }
  const mapped = lookup(row.purposeText);
  if (mapped !== null && mapped !== 'not_categorised') {
    return { purpose: mapped, basis: 'purpose_map', unknownCode };
  }
  return { purpose: 'not_categorised', basis: 'none', unknownCode };
}

type Payee =
  | {
      readonly kind: 'organisation';
      readonly key: string;
      readonly name: string;
      readonly entity: string;
    }
  | { readonly kind: 'individual'; readonly hash: string }
  | { readonly kind: 'unclassified' };

function hasPayeeEntityClasses(
  payeeEntityClasses: StateAdapterProfile['payeeEntityClasses'],
): payeeEntityClasses is Readonly<Record<string, 'organisation' | 'individual'>> {
  return payeeEntityClasses !== undefined && Object.keys(payeeEntityClasses).length > 0;
}

/**
 * The payee test for a state row: when the profile has no `payeeEntityClasses`, every payee is
 * `unclassified` (no payee is named and individual totals are stored as null). Otherwise a payee
 * is an organisation only when its filed entity code is an organisation code and its name is
 * present, holds no personal data and has no person's `LAST, FIRST` shape; every other row is
 * treated as an individual, kept only as a hash of its normalised name and ZIP code for the
 * distinct count.
 */
export function statePayeeOf(
  row: Pick<StateExpenditureRow, 'payeeName' | 'payeeEntityCode' | 'payeeZip'>,
  payeeEntityClasses: StateAdapterProfile['payeeEntityClasses'],
): Payee {
  if (!hasPayeeEntityClasses(payeeEntityClasses)) {
    return { kind: 'unclassified' };
  }
  const code = row.payeeEntityCode?.trim() ?? '';
  const name = collapsed(row.payeeName ?? '');
  if (
    code !== '' &&
    ENTITY_CODE.test(code) &&
    hasKey(payeeEntityClasses, code) &&
    payeeEntityClasses[code] === 'organisation' &&
    name !== '' &&
    !looksPersonal(name) &&
    !looksLikePersonName(name)
  ) {
    const stored = collapsed(name.slice(0, PAYEE_NAME_MAX));
    return { kind: 'organisation', key: normaliseSpendingText(name), name: stored, entity: code };
  }
  const zip = (row.payeeZip ?? '').replace(/\D/g, '').slice(0, 5);
  return { kind: 'individual', hash: sha256Hex(`${normaliseSpendingText(name)}\u0000${zip}`) };
}

// ---------------------------------------------------------------------------------------------
// The report counts and the agreement queue

const Count = z.int().min(0);

/** The run report's `spending_lines` entry: counts only, never a name, text or amount of one row. */
export const StateSpendingReportSchema = z.strictObject({
  /** Whether the adapter has `expenditures`; without it the state writes no line. */
  read: z.boolean(),
  rows: z.strictObject({
    read: Count,
    kept: Count,
    outside_window: Count,
    unreadable: Count,
    unknown_code: Count,
    repeated_window: Count,
  }),
  lines_by_basis: z.strictObject({ filed_code: Count, purpose_map: Count, none: Count }),
  filers_by_agreement: z.strictObject({ agrees: Count, conflict: Count, no_second_source: Count }),
  /**
   * Filer periods given no line, by reason (D-1060 item 1): `negative_group`, a purpose group that
   * nets below zero, until a rule nets corrections into the payments they correct.
   */
  filers_withheld: z.strictObject({ negative_group: Count }),
  payees: z.strictObject({
    organisation_rows: Count,
    individual_rows: Count,
    written: Count,
    negative: Count,
    withheld_lines: Count,
  }),
  totals_rows: z.strictObject({ read: Count, kept: Count }),
});
export type StateSpendingReport = z.infer<typeof StateSpendingReportSchema>;

const SpendingAgreementItemSchema = z.strictObject({
  filerId: z.string().min(1).max(64),
  cycle: z.int().min(1976).max(2100),
  itemisedCents: z.int().min(0),
  secondSourceCents: z.int(),
  /** The expenditure-total reports summed into the second source, ascending. */
  reportIds: z.array(z.string().min(1).max(200)).min(1).max(5_000),
});

/**
 * `queue-state-spending-agreement.json`: each filer and cycle whose itemised spending is above its
 * reports' own expenditure totals by more than 0.1%, sorted by filer id then cycle; both figures as
 * filed, keys only (D-944).
 */
export const StateSpendingAgreementQueueSchema = z.array(SpendingAgreementItemSchema).max(100_000);
export type StateSpendingAgreementQueue = z.infer<typeof StateSpendingAgreementQueueSchema>;

// ---------------------------------------------------------------------------------------------
// The build

export type StateSpendingInput = {
  readonly scope: string;
  readonly profile: Pick<
    StateAdapterProfile,
    'purposeClasses' | 'payeeEntityClasses' | 'reportUrl'
  >;
  readonly stateSiteUrl: string;
  /** Null: the adapter has no `expenditures`, so no line is written. */
  readonly reads: readonly WindowExpenditures[] | null;
  readonly purposeMap: PurposeMapLookup;
  /** ISO instant, the rows' `checked_at`. */
  readonly now: string;
};

export type StateSpendingOutput = {
  readonly lines: BMoneySpendingLine[];
  readonly payees: BMoneySpendingPayee[];
  readonly queue: StateSpendingAgreementQueue;
  readonly report: StateSpendingReport;
};

type Kept = {
  readonly row: StateExpenditureRow;
  readonly purpose: SpendingPurpose;
  readonly basis: SpendingBasis;
  readonly payee: Payee;
};

type Latest = { readonly reportId: string; readonly date: string };

function later(a: Latest, b: Latest | null): boolean {
  return (
    b === null || a.date > b.date || (a.date === b.date && byteOrder(a.reportId, b.reportId) > 0)
  );
}

function emptyReport(read: boolean): StateSpendingReport {
  return {
    read,
    rows: {
      read: 0,
      kept: 0,
      outside_window: 0,
      unreadable: 0,
      unknown_code: 0,
      repeated_window: 0,
    },
    lines_by_basis: { filed_code: 0, purpose_map: 0, none: 0 },
    filers_by_agreement: { agrees: 0, conflict: 0, no_second_source: 0 },
    filers_withheld: { negative_group: 0 },
    payees: {
      organisation_rows: 0,
      individual_rows: 0,
      written: 0,
      negative: 0,
      withheld_lines: 0,
    },
    totals_rows: { read: 0, kept: 0 },
  };
}

function readable(row: StateExpenditureRow): boolean {
  return ISO_DATE.test(row.date) && Number.isSafeInteger(row.amountCents);
}

/**
 * The filer's second source in the window: the sum of its reports' own expenditure totals whose
 * period ends in the window, each report once (its last row read wins), and the latest of them.
 * None when a total of the filer has an unreadable date or amount, so it never makes a false
 * conflict.
 */
function secondSourceOf(
  filerId: string,
  window: StateWindow,
  totals: readonly StateExpenditureTotal[],
): { cents: number; latest: StateExpenditureTotal; reportIds: string[] } | null {
  const byReport = new Map<string, StateExpenditureTotal>();
  for (const total of totals) {
    if (total.filerId !== filerId) {
      continue;
    }
    if (!ISO_DATE.test(total.periodTo) || !Number.isSafeInteger(total.totalCents)) {
      return null;
    }
    if (!inStateWindow(window, total.filerId, total.periodTo)) {
      continue;
    }
    byReport.delete(total.reportId);
    byReport.set(total.reportId, total);
  }
  let cents = 0;
  let latest: StateExpenditureTotal | null = null;
  for (const total of byReport.values()) {
    cents += total.totalCents;
    if (
      later(
        { reportId: total.reportId, date: total.periodTo },
        latest === null ? null : { reportId: latest.reportId, date: latest.periodTo },
      )
    ) {
      latest = total;
    }
  }
  return latest === null
    ? null
    : { cents, latest, reportIds: [...byReport.keys()].sort(byteOrder) };
}

/**
 * Builds a state's spending lines and organisation payees per linked filer and window (the
 * windows hold only linked filers): one line per purpose with rows, its amount summed as filed,
 * the filer's itemised total over its lines beside its reports' own expenditure totals, and their
 * agreement by the spending rule. A filer with a purpose group summing below zero gets no line and
 * is counted under `negative_group` (D-1060 item 1); nothing is clamped. A filer with an
 * unreadable row stores no second source, so a dropped row never makes a false conflict. A filer
 * read in two windows of one cycle is built from the first only.
 */
export function buildStateSpendingLines(input: StateSpendingInput): StateSpendingOutput {
  const report = emptyReport(input.reads !== null);
  const lines: BMoneySpendingLine[] = [];
  const payees: BMoneySpendingPayee[] = [];
  const queue: StateSpendingAgreementQueue = [];
  if (input.reads === null) {
    return { lines, payees, queue, report };
  }
  const urlOf = (latest: Latest & { readonly filerId: string }): string =>
    input.profile.reportUrl(latest.reportId, latest.filerId) ?? input.stateSiteUrl;
  const built = new Set<string>();
  for (const { window, rows, totals } of input.reads) {
    report.rows.read += rows.length;
    report.totals_rows.read += totals.length;
    const filers = new Set<string>();
    for (const filerId of window.filerIds) {
      const filerKey = `${String(window.cycle)}|${filerId}`;
      if (built.has(filerKey)) {
        report.rows.repeated_window += rows.filter((row) => row.filerId === filerId).length;
        continue;
      }
      built.add(filerKey);
      filers.add(filerId);
    }
    const byFiler = new Map<string, { kept: Kept[]; unreadable: number }>();
    for (const row of rows) {
      if (!filers.has(row.filerId)) {
        if (!window.filerIds.includes(row.filerId)) report.rows.outside_window += 1;
        continue;
      }
      const entry = byFiler.get(row.filerId) ?? { kept: [], unreadable: 0 };
      byFiler.set(row.filerId, entry);
      if (!readable(row)) {
        entry.unreadable += 1;
        report.rows.unreadable += 1;
        continue;
      }
      if (!inStateWindow(window, row.filerId, row.date)) {
        report.rows.outside_window += 1;
        continue;
      }
      const decision = statePurposeOf(row, input.profile.purposeClasses, input.purposeMap);
      if (decision.unknownCode) report.rows.unknown_code += 1;
      const payee = statePayeeOf(row, input.profile.payeeEntityClasses);
      if (payee.kind === 'organisation') report.payees.organisation_rows += 1;
      else if (payee.kind === 'individual') report.payees.individual_rows += 1;
      entry.kept.push({ row, purpose: decision.purpose, basis: decision.basis, payee });
      report.rows.kept += 1;
    }
    for (const filerId of [...byFiler.keys()].sort(byteOrder)) {
      const entry = byFiler.get(filerId);
      if (entry === undefined || entry.kept.length === 0) continue;
      const filerLines = buildFilerLines(input, window.cycle, filerId, entry.kept, urlOf, report);
      if (filerLines === null) {
        report.filers_withheld.negative_group += 1;
        continue;
      }
      const itemised = filerLines.reduce((sum, line) => sum + line.line.amount_cents, 0);
      const second = entry.unreadable > 0 ? null : secondSourceOf(filerId, window, totals);
      if (second !== null) report.totals_rows.kept += second.reportIds.length;
      const agreement: TotalsAgreement = spendingAgreement(itemised, second?.cents ?? null);
      report.filers_by_agreement[agreement] += 1;
      const secondUrl =
        second === null
          ? null
          : urlOf({ reportId: second.latest.reportId, filerId, date: second.latest.periodTo });
      for (const { line, payees: linePayees } of filerLines) {
        lines.push({
          ...line,
          filer_itemised_cents: itemised,
          second_source_cents: second?.cents ?? null,
          second_source_url: secondUrl,
          totals_agreement: agreement,
        });
        payees.push(...linePayees);
        report.lines_by_basis[line.basis] += 1;
      }
      if (agreement === 'conflict' && second !== null) {
        queue.push({
          filerId,
          cycle: window.cycle,
          itemisedCents: itemised,
          secondSourceCents: second.cents,
          reportIds: second.reportIds,
        });
      }
    }
  }
  lines.sort((a, b) => byteOrder(a.source_key, b.source_key));
  payees.sort((a, b) => byteOrder(a.source_key, b.source_key));
  queue.sort((a, b) => byteOrder(a.filerId, b.filerId) || a.cycle - b.cycle);
  report.payees.written = payees.length;
  return { lines, payees, queue, report };
}

type FilerLine = {
  readonly line: Omit<
    BMoneySpendingLine,
    'filer_itemised_cents' | 'second_source_cents' | 'second_source_url' | 'totals_agreement'
  >;
  readonly payees: BMoneySpendingPayee[];
};

type PayeeGroup = {
  cents: number;
  count: number;
  latest: (Latest & { readonly filerId: string }) | null;
  name: string;
  entity: string;
};

/**
 * A line's basis: `purpose_map` when any of its rows took the reviewed map's purpose (the line is
 * then partly grouped by the text the campaign wrote), else its rows' common basis.
 */
function lineBasis(items: readonly Kept[]): SpendingBasis {
  if (items.some((item) => item.basis === 'purpose_map')) return 'purpose_map';
  return items[0]?.basis ?? 'none';
}

/**
 * A filer period's lines, one per purpose; null when any purpose group sums below zero, so the
 * filer's itemised total is never overstated by a clamped group (D-1060 item 1).
 */
function buildFilerLines(
  input: StateSpendingInput,
  cycle: number,
  filerId: string,
  kept: readonly Kept[],
  urlOf: (latest: Latest & { readonly filerId: string }) => string,
  report: StateSpendingReport,
): FilerLine[] | null {
  const groups = new Map<SpendingPurpose, Kept[]>();
  for (const item of kept) {
    const group = groups.get(item.purpose) ?? [];
    group.push(item);
    groups.set(item.purpose, group);
  }
  for (const items of groups.values()) {
    if (items.reduce((sum, { row }) => sum + row.amountCents, 0) < 0) {
      return null;
    }
  }
  const out: FilerLine[] = [];
  for (const [purpose, items] of groups) {
    const lineKey = spendingLineKey({ scope: input.scope, cycle, filerId, purpose });
    let sum = 0;
    let latest: (Latest & { filerId: string }) | null = null;
    const organisations = new Map<string, PayeeGroup>();
    let individualCents = 0;
    const individuals = new Set<string>();
    for (const { row, payee } of items) {
      sum += row.amountCents;
      const dated = { reportId: row.reportId, date: row.date, filerId };
      if (later(dated, latest)) latest = dated;
      if (payee.kind === 'unclassified') {
        continue;
      }
      if (payee.kind === 'individual') {
        individualCents += row.amountCents;
        individuals.add(payee.hash);
        continue;
      }
      const group = organisations.get(payee.key) ?? {
        cents: 0,
        count: 0,
        latest: null,
        name: payee.name,
        entity: payee.entity,
      };
      group.cents += row.amountCents;
      group.count += 1;
      if (later(dated, group.latest)) {
        group.latest = dated;
        group.name = payee.name;
        group.entity = payee.entity;
      }
      organisations.set(payee.key, group);
    }
    let individualPayeesCents: number | null = null;
    if (individuals.size >= INDIVIDUAL_PAYEES_MIN) {
      if (individualCents < 0) report.payees.negative += 1;
      individualPayeesCents = Math.max(individualCents, 0);
    }
    let linePayees: BMoneySpendingPayee[] = [];
    for (const [key, group] of organisations) {
      if (group.latest === null) continue;
      if (group.cents < 0) report.payees.negative += 1;
      linePayees.push({
        source_key: `${lineKey}:payee:${sha256Hex(key).slice(0, 16)}`,
        line_source_key: lineKey,
        scope: input.scope,
        cycle,
        purpose,
        payee_name: group.name,
        payee_entity: group.entity,
        amount_cents: Math.max(group.cents, 0),
        count: group.count,
        latest_date: group.latest.date,
        source_url: urlOf(group.latest),
        checked_at: input.now,
      });
    }
    // A line's payees never add up to more than the line (a refund to an individual can lower it).
    if (linePayees.reduce((total, payee) => total + payee.amount_cents, 0) > sum) {
      report.payees.withheld_lines += 1;
      linePayees = [];
    }
    out.push({
      line: {
        source_key: lineKey,
        scope: input.scope,
        cycle,
        filer_kind: 'state_filer',
        fec_committee_id: null,
        state_filer_id: filerId,
        purpose,
        basis: lineBasis(items),
        amount_cents: sum,
        count: items.length,
        built_from: 'state_file',
        through: latest?.date ?? null,
        source_url: latest === null ? input.stateSiteUrl : urlOf(latest),
        source_files: null,
        checked_at: input.now,
        individual_payees_cents: individualPayeesCents,
        individual_payees_few: individualPayeesCents === null && individuals.size > 0,
      },
      payees: linePayees,
    });
  }
  return out;
}
