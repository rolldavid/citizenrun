// The rows of a state funding run (PIPE-money-state steps 4 and 6): the filed classes mapped to
// categories, the reviewed donor merge, the `state_direct` rows from the row floor (L-38), the
// `state_ie` rows, the receipt links, the totals by filed category and the state donor entities.
// Pure: no clock, bucket or request. An individual's money is only ever a total; a spelling that is
// not in the reviewed table is never shown by name.
import {
  ROW_FLOOR_CENTS,
  entitySpellingKey,
  moneyRowKey,
  parseEntityKey,
} from '@citizenrun/shared/funding';
import type { BDonorEntity, BDonorEntityName, BMoneyReceipt } from '../types.ts';
import type { StateDonorTable } from './inputs.ts';
import type { UsedLink } from './join.ts';
import type {
  ContributorCategory,
  StateAdapterProfile,
  StateContributionRow,
  StateScopeEntry,
  StateSpendingRow,
  StateSummaryRow,
  StateWindow,
} from './types.ts';

export {
  aggregateCycleFiledReports,
  checkFiledReportBalance,
  dedupeAmendedFiledReports,
  personSpentFromExpenditureTotals,
  validateFiledReports,
} from './filed-reports.ts';
export type { BalanceCheckOptions, BalanceCheckResult } from './filed-reports.ts';

export type ClassifiedRow = StateContributionRow & { readonly category: ContributorCategory };

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The categories whose rows may carry an organisation's name. */
const NAMED_CATEGORIES: ReadonlySet<ContributorCategory> = new Set([
  'organisation',
  'party_caucus',
]);

/**
 * Each row's category from its filed class through the profile's `classes`. A class the map does
 * not hold is listed (the state's own category words, never a name); an individual's, a
 * candidate's own or an unclassified row that carries an organisation name breaks the adapter
 * contract and is kept without the name.
 */
export function classify(
  rows: readonly StateContributionRow[],
  profile: StateAdapterProfile,
): { rows: ClassifiedRow[]; unknownClasses: string[]; contractBreaches: number } {
  const out: ClassifiedRow[] = [];
  const unknown = new Set<string>();
  let contractBreaches = 0;
  for (const row of rows) {
    const category = Object.hasOwn(profile.classes, row.contributorClass)
      ? profile.classes[row.contributorClass]
      : undefined;
    if (category === undefined) {
      unknown.add(row.contributorClass);
      continue;
    }
    if (!NAMED_CATEGORIES.has(category) && row.organisationName !== null) {
      contractBreaches += 1;
      out.push({ ...row, organisationName: null, category });
      continue;
    }
    out.push({ ...row, category });
  }
  return { rows: out, unknownClasses: [...unknown].sort(byteOrder), contractBreaches };
}

/** A spelling as the donor merge compares it: NFC, trimmed, single spaces, upper case. */
export function spellingKey(spelling: string): string {
  return spelling.normalize('NFC').trim().replace(/\s+/gu, ' ').toUpperCase();
}

/** The reviewed donor table cannot be read as one spelling, one donor. */
export class DonorTableConflict extends Error {
  override readonly name = 'DonorTableConflict';
  readonly reason = 'donor_table_conflict';

  constructor(detail: string) {
    super(`donor_table_conflict: ${detail}`);
  }
}

/** spellingKey -> entity key over every spelling of the reviewed table; throws DonorTableConflict. */
export function donorIndex(table: StateDonorTable): ReadonlyMap<string, string> {
  const index = new Map<string, string>();
  for (const donor of table.donors) {
    const parsed = parseEntityKey(donor.key);
    if (parsed?.kind !== 'state' || parsed.state !== table.state) {
      throw new DonorTableConflict('a donor key is not a state key of this state');
    }
    for (const spelling of donor.spellings) {
      const key = spellingKey(spelling);
      const owner = index.get(key);
      if (owner !== undefined && owner !== donor.key) {
        // The two donor keys only: a spelling is never written to a log or a check.
        throw new DonorTableConflict(`a spelling is under ${owner} and ${donor.key}`);
      }
      index.set(key, donor.key);
    }
  }
  return index;
}

/** spellingKey -> the reviewed donor's category, for the donors of the table that carry one. */
export function donorCategoryIndex(table: StateDonorTable): ReadonlyMap<string, string> {
  const index = new Map<string, string>();
  for (const donor of table.donors) {
    if (donor.category === undefined || donor.category === null) continue;
    for (const spelling of donor.spellings) {
      index.set(spellingKey(spelling), donor.category);
    }
  }
  return index;
}

/**
 * Each row's `industryKey` as the breakdowns read it (PIPE-money-state step 4, R3): an organisation
 * or party and caucus row takes its reviewed donor's category and never the classifier's proposal,
 * so a spelling outside the reviewed table, or a donor with no category, is not classified; an
 * individual's total keeps the classifier's code; the candidate's own money has none.
 */
export function withReviewedCategories(
  rows: readonly ClassifiedRow[],
  categories: ReadonlyMap<string, string>,
): ClassifiedRow[] {
  return rows.map((row) => {
    if (NAMED_CATEGORIES.has(row.category)) {
      const reviewed =
        row.organisationName === null
          ? null
          : (categories.get(spellingKey(row.organisationName)) ?? null);
      return reviewed === row.industryKey ? row : { ...row, industryKey: reviewed };
    }
    if (row.category === 'self' && row.industryKey !== null) {
      return { ...row, industryKey: null };
    }
    return row;
  });
}

/**
 * The duplicate helper for adapters (PC12B-33): of each group of rows with one `key`, a group whose
 * rows come from two or more reports keeps one row (the first by report id in byte order); a group
 * in one report keeps every row (two equal gifts in one report are two gifts). Input order is kept.
 */
export function dropRepeatsAcrossReports<T>(
  rows: readonly T[],
  key: (r: T) => string,
  report: (r: T) => string,
): { kept: T[]; dropped: number } {
  const groups = new Map<string, number[]>();
  rows.forEach((row, i) => {
    const k = key(row);
    const list = groups.get(k);
    if (list === undefined) {
      groups.set(k, [i]);
    } else {
      list.push(i);
    }
  });
  const keep = new Set<number>();
  let dropped = 0;
  for (const indexes of groups.values()) {
    const reports = new Set(indexes.map((i) => report(rows[i] as T)));
    if (reports.size < 2) {
      for (const i of indexes) keep.add(i);
      continue;
    }
    let first = indexes[0] ?? 0;
    for (const i of indexes) {
      if (byteOrder(report(rows[i] as T), report(rows[first] as T)) < 0) {
        first = i;
      }
    }
    keep.add(first);
    dropped += indexes.length - 1;
  }
  return { kept: rows.filter((_, i) => keep.has(i)), dropped };
}

/**
 * True when a row of `filerId` dated `date` belongs to `window`. Under `latest_campaign` the
 * adapter selects the campaign by its election-year field and the dates only bound the request, so
 * every row it yields for the window's filers belongs to it; under the dated rules the date decides.
 */
export function inStateWindow(window: StateWindow, filerId: string, date: string | null): boolean {
  if (!window.filerIds.includes(filerId)) {
    return false;
  }
  if (window.rule === 'latest_campaign' || date === null) {
    return true;
  }
  return date >= window.from && date <= window.to;
}

/** The window a used link reads: its cycle, holding its filer. */
export function windowOfLink(
  windows: readonly StateWindow[],
  link: { readonly cycle: number; readonly filerId: string },
): StateWindow | null {
  return windows.find((w) => w.cycle === link.cycle && w.filerIds.includes(link.filerId)) ?? null;
}

type Dated = { readonly reportId: string; readonly date: string | null };

/** The latest dated row (ties: the greater report id in byte order); null for none. */
export function latestDatedRow<T extends Dated>(rows: readonly T[]): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (best === null) {
      best = row;
      continue;
    }
    const a = row.date ?? '';
    const b = best.date ?? '';
    if (a > b || (a === b && byteOrder(row.reportId, best.reportId) > 0)) {
      best = row;
    }
  }
  return best;
}

/** The report of the latest dated row (ties: the greater report id in byte order). */
function latestReport(rows: readonly Dated[]): string {
  return latestDatedRow(rows)?.reportId ?? '';
}

function latestDate(rows: readonly Dated[]): string | null {
  let latest: string | null = null;
  for (const row of rows) {
    if (row.date !== null && (latest === null || row.date > latest)) {
      latest = row.date;
    }
  }
  return latest;
}

type StateRowBase = Omit<
  BMoneyReceipt,
  | 'source_key'
  | 'cycle'
  | 'channel'
  | 'election_year'
  | 'position'
  | 'entity_key'
  | 'state_filer_id'
  | 'recipient_kind'
  | 'amount_net_cents'
  | 'gross_cents'
  | 'count'
  | 'count_kind'
  | 'max_single_cents'
  | 'matched_by_name'
  | 'through'
  | 'source_url'
>;

function stateRowBase(state: string, now: string): StateRowBase {
  return {
    scope: state,
    election: null,
    committee_id: null,
    recipient_committee_id: null,
    candidate_id: null,
    via_committee_id: null,
    via_committee_name: null,
    jfc_own_cents: null,
    voids_cents: 0,
    refunds_cents: 0,
    refund_source: null,
    voids_unloaded_cents: null,
    small_group: false,
    built_from: 'state_file',
    earmark_text: false,
    notice_cents: null,
    notices_from: null,
    source_files: null,
    filer_status: 'complete',
    checked_at: now,
  };
}

/**
 * The `state_direct` rows of $1,000 or more per (cycle, filer, reviewed entity) and the `state_ie`
 * rows per (cycle, filer, entity, position), from the used links only. Rows sorted by `source_key`.
 * An organisational row or a spending sponsor whose spelling is not in the reviewed table is never
 * named: it is counted in `unnamedOrgRows` and `unnamedOrgCents` (its contribution dollars stay in
 * the totals).
 */
export function buildStateReceipts(input: {
  state: string;
  scopeEntry: StateScopeEntry;
  profile: StateAdapterProfile;
  links: readonly UsedLink[];
  windows: readonly StateWindow[];
  rows: readonly ClassifiedRow[];
  spending: readonly StateSpendingRow[];
  donors: ReadonlyMap<string, string>;
  today: string;
  now: string;
}): {
  receipts: BMoneyReceipt[];
  belowFloor: number;
  unnamedOrgCents: number;
  unnamedOrgRows: number;
} {
  const { state, profile, donors } = input;
  const base = stateRowBase(state, input.now);
  const linkUrl = (reportId: string, filerId: string): string =>
    profile.reportUrl(reportId, filerId) ?? input.scopeEntry.state_site_url;

  const unnamed = new Set<object>();
  let unnamedOrgCents = 0;
  const countUnnamed = (row: object, cents: number): void => {
    if (!unnamed.has(row)) {
      unnamed.add(row);
      unnamedOrgCents += cents;
    }
  };

  type Group<T> = { link: UsedLink; entity: string; window: StateWindow; rows: T[] };
  const direct = new Map<string, Group<ClassifiedRow>>();
  const spending = new Map<string, Group<StateSpendingRow> & { position: 'support' | 'oppose' }>();
  const links = [...input.links].sort(
    (a, b) =>
      byteOrder(a.personKey, b.personKey) || byteOrder(a.filerId, b.filerId) || a.cycle - b.cycle,
  );
  for (const link of links) {
    const window = windowOfLink(input.windows, link);
    if (window === null) {
      continue;
    }
    const groupKey = (entity: string, tail = ''): string =>
      JSON.stringify([link.cycle, link.filerId, entity, tail]);
    const seenDirect = new Set<string>();
    for (const row of input.rows) {
      if (
        row.filerId !== link.filerId ||
        !NAMED_CATEGORIES.has(row.category) ||
        !inStateWindow(window, row.filerId, row.date)
      ) {
        continue;
      }
      const entity =
        row.organisationName === null ? undefined : donors.get(spellingKey(row.organisationName));
      if (entity === undefined) {
        countUnnamed(row, row.amountCents);
        continue;
      }
      const key = groupKey(entity);
      const group = direct.get(key);
      if (group === undefined) {
        direct.set(key, { link, entity, window, rows: [row] });
        seenDirect.add(key);
      } else if (seenDirect.has(key)) {
        // A second link of the same filer and cycle adds nothing: one row per filer and entity.
        group.rows.push(row);
      }
    }
    const seenSpending = new Set<string>();
    for (const row of input.spending) {
      if (row.filerId !== link.filerId || !inStateWindow(window, row.filerId, row.date)) {
        continue;
      }
      const entity = donors.get(spellingKey(row.sponsor));
      if (entity === undefined) {
        countUnnamed(row, row.amountCents);
        continue;
      }
      const key = groupKey(entity, row.position);
      const group = spending.get(key);
      if (group === undefined) {
        spending.set(key, { link, entity, window, position: row.position, rows: [row] });
        seenSpending.add(key);
      } else if (seenSpending.has(key)) {
        group.rows.push(row);
      }
    }
  }

  const receipts: BMoneyReceipt[] = [];
  let belowFloor = 0;
  for (const group of direct.values()) {
    const sum = group.rows.reduce((total, row) => total + row.amountCents, 0);
    if (sum < ROW_FLOOR_CENTS) {
      belowFloor += 1;
      continue;
    }
    const { link, entity } = group;
    receipts.push({
      ...base,
      source_key: moneyRowKey({
        form: 'state',
        state,
        cycle: link.cycle,
        stateFilerId: link.filerId,
        entityKey: entity,
        channel: 'state_direct',
        position: null,
      }),
      cycle: link.cycle,
      channel: 'state_direct',
      election_year: null,
      position: null,
      entity_key: entity,
      state_filer_id: link.filerId,
      recipient_kind: 'campaign',
      amount_net_cents: sum,
      gross_cents: sum,
      count: group.rows.filter((row) => row.amountCents > 0).length,
      count_kind: 'contributions',
      max_single_cents: null,
      matched_by_name: link.method === 'name_match',
      through: latestDate(group.rows) ?? group.window.to,
      source_url: linkUrl(latestReport(group.rows), link.filerId),
    });
  }
  for (const group of spending.values()) {
    const sum = group.rows.reduce((total, row) => total + row.amountCents, 0);
    if (sum <= 0) {
      continue;
    }
    const { link, entity, position } = group;
    const latest = latestDate(group.rows);
    const capped = group.window.to < input.today ? group.window.to : input.today;
    receipts.push({
      ...base,
      source_key: moneyRowKey({
        form: 'state',
        state,
        cycle: link.cycle,
        stateFilerId: link.filerId,
        entityKey: entity,
        channel: 'state_ie',
        position,
      }),
      cycle: link.cycle,
      channel: 'state_ie',
      election_year: group.window.cycle,
      position,
      entity_key: entity,
      state_filer_id: link.filerId,
      recipient_kind: null,
      amount_net_cents: sum,
      gross_cents: sum,
      count: null,
      count_kind: 'none',
      max_single_cents: Math.max(...group.rows.map((row) => row.amountCents)),
      matched_by_name: link.method === 'name_match',
      through: latest ?? capped,
      source_url: linkUrl(latestReport(group.rows), link.filerId),
    });
  }
  receipts.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return { receipts, belowFloor, unnamedOrgCents, unnamedOrgRows: unnamed.size };
}

export type PersonTotals = {
  readonly totalCents: number | null;
  readonly organisationCents: number | null;
  readonly partyCaucusCents: number | null;
  readonly individualCents: number | null;
  /** The rows of a source that files no class: in the total only; above zero, no share is stored. */
  readonly unclassifiedCents: number | null;
  readonly firstDate: string | null;
  readonly lastDate: string | null;
  readonly rows: number;
};

/**
 * The totals by filed category over every classified row of the person's linked filers in the
 * window (`self` and `unclassified` in the total only, `unclassified` also summed apart). With no
 * rows every figure is null; with any of the five sums below zero every figure is null too, while
 * `rows` still counts the rows read.
 */
export function personTotals(
  filerIds: readonly string[],
  window: StateWindow,
  rows: readonly ClassifiedRow[],
): PersonTotals {
  const filers = new Set(filerIds);
  let total = 0;
  let organisation = 0;
  let partyCaucus = 0;
  let individual = 0;
  let unclassified = 0;
  let first: string | null = null;
  let last: string | null = null;
  let count = 0;
  for (const row of rows) {
    if (!filers.has(row.filerId) || !inStateWindow(window, row.filerId, row.date)) {
      continue;
    }
    count += 1;
    total += row.amountCents;
    if (row.category === 'organisation') organisation += row.amountCents;
    if (row.category === 'party_caucus') partyCaucus += row.amountCents;
    if (row.category === 'individual') individual += row.amountCents;
    if (row.category === 'unclassified') unclassified += row.amountCents;
    if (first === null || row.date < first) first = row.date;
    if (last === null || row.date > last) last = row.date;
  }
  const none = {
    totalCents: null,
    organisationCents: null,
    partyCaucusCents: null,
    individualCents: null,
    unclassifiedCents: null,
    firstDate: null,
    lastDate: null,
    rows: count,
  };
  if (
    count === 0 ||
    total < 0 ||
    organisation < 0 ||
    partyCaucus < 0 ||
    individual < 0 ||
    unclassified < 0
  ) {
    return none;
  }
  return {
    totalCents: total,
    organisationCents: organisation,
    partyCaucusCents: partyCaucus,
    individualCents: individual,
    unclassifiedCents: unclassified,
    firstDate: first,
    lastDate: last,
    rows: count,
  };
}

// ---------------------------------------------------------------------------------------------
// The totals check (D-944)

/**
 * Each report's summary as the adapter yielded it last, by report id: an adapter yields only a
 * report's latest amendment, so a later row of one report replaces an earlier one.
 */
export function latestSummaries(rows: Iterable<StateSummaryRow>): Map<string, StateSummaryRow> {
  const out = new Map<string, StateSummaryRow>();
  for (const row of rows) {
    out.delete(row.reportId);
    out.set(row.reportId, row);
  }
  return out;
}

export type SecondSource = {
  /** The summaries' contributions less their unitemised lines, as filed. */
  readonly cents: number;
  /** Sum of summary unitemised lines when at least one report states a non-negative unitemised figure, else null. */
  readonly unitemisedCents: number | null;
  /** The latest summed report (by `periodTo`; ties: the greater report id in byte order). */
  readonly latest: StateSummaryRow;
  /** Every summed report, ascending. */
  readonly reportIds: readonly string[];
};

/**
 * The second source of a person's window (Totals check): over the summary
 * rows of `filerIds` whose `periodTo` lies in the window (as `inStateWindow` reads a row's date),
 * `contributionsCents` minus `unitemisedCents` (0 when the summary states none; never estimated).
 * Each report counts once, so two filers sharing a report add it once. Null with no such row.
 */
export function secondSourceSum(
  filerIds: readonly string[],
  window: StateWindow,
  summaries: ReadonlyMap<string, StateSummaryRow>,
): SecondSource | null {
  const filers = new Set(filerIds);
  let cents = 0;
  let unitemisedSum = 0;
  let hasUnitemised = false;
  let latest: StateSummaryRow | null = null;
  const reportIds: string[] = [];
  for (const [reportId, row] of summaries) {
    if (!filers.has(row.filerId) || !inStateWindow(window, row.filerId, row.periodTo)) {
      continue;
    }
    cents += row.contributionsCents - (row.unitemisedCents ?? 0);
    if (row.unitemisedCents !== null) {
      unitemisedSum += row.unitemisedCents;
      hasUnitemised = true;
    }
    reportIds.push(reportId);
    if (
      latest === null ||
      row.periodTo > latest.periodTo ||
      (row.periodTo === latest.periodTo && byteOrder(row.reportId, latest.reportId) > 0)
    ) {
      latest = row;
    }
  }
  return latest === null
    ? null
    : {
        cents,
        unitemisedCents: hasUnitemised && unitemisedSum >= 0 ? unitemisedSum : null,
        latest,
        reportIds: reportIds.sort(byteOrder),
      };
}

/** One `state_donor` entity per reviewed donor, with one name row per filed spelling. */
export function stateDonorEntities(
  table: StateDonorTable,
  state: string,
): { entities: BDonorEntity[]; names: BDonorEntityName[] } {
  const entities: BDonorEntity[] = [];
  const names = new Map<string, BDonorEntityName>();
  for (const donor of table.donors) {
    const reviewed = donor.decidedOn;
    entities.push({
      source_key: donor.key,
      entity_type: 'state_donor',
      scope: state,
      fec_committee_id: null,
      name_as_filed: donor.spellings[0] ?? donor.name,
      display_name: reviewed === null ? null : donor.name,
      display_name_on: reviewed,
      fec_committee_type: null,
      fec_designation: null,
      fec_org_type: null,
      connected_org_name: null,
      connected_org_source: null,
      connected_org_relationship: null,
      is_lobbyist_registrant: null,
      is_conduit: null,
      conduit_basis: null,
      is_platform: null,
      platform_basis: null,
      is_major: null,
      major_channel: null,
      major_cycle: null,
      major_amount_cents: null,
      group_key: null,
      lda_registrant_ids: null,
      lda_registrant_name: null,
      lda_issue_codes: null,
      reviewed_on: reviewed,
      field_meta: {},
    });
    for (const spelling of donor.spellings) {
      const key = entitySpellingKey(donor.key, spelling);
      names.set(key, { source_key: key, entity_key: donor.key, spelling, source: 'state_filed' });
    }
  }
  entities.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return {
    entities,
    names: [...names.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
  };
}
