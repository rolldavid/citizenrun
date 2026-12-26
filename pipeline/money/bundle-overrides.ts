// PIPE-money-bundle step 3 and PIPE-dispute-loop step 5: every active money override, and every
// durable correction of DATA-funding-row-corrections, applied to the build's rows before the gates,
// so a bundle never undoes a correction (INV-82). The pipeline places and releases no hold.
import { isSmallGroup } from '@citizenrun/shared/funding';
import { OverrideValueRowSchema } from '@citizenrun/shared/kinds';
import type { RecordOverrideExportRow } from '@citizenrun/shared/kinds';
import type { FundingFiles, RowCorrection } from '../lib/data-files-funding.ts';
import type { MoneyRows } from './bundle-rows.ts';
import { smallGroupUrl } from './gates.ts';
import type { BEntityTopicLink, BIssueMoneyList } from './topics.ts';
import type {
  BFinanceFilerLink,
  BMoneyPersonCycle,
  BMoneyReceipt,
  BOverrideResolution,
} from './types.ts';

/** An active override of a money target with the resolution the dispute loop gave it. */
export type AppliedOverride = {
  readonly override: RecordOverrideExportRow;
  readonly resolution: BOverrideResolution;
};

export type OverrideEffects = {
  readonly rows: MoneyRows;
  /** True when a row, link, entity or person cycle changed, so the comparisons are recomputed. */
  readonly changed: boolean;
  readonly counts: Readonly<Record<string, number>>;
};

const CONTRIBUTION = new Set([
  'direct',
  'earmarked_through',
  'via_jfc',
  'jfc_transfer',
  'bundled_3l',
]);
const SPENDING = new Set([
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
]);
const LINK_DESIGNATIONS = new Set(['P', 'A', 'D', 'J']);
const STATE = new Set(['state_direct', 'state_ie']);

/** The person cycle's elections, through the recipient committee's campaign link of the row's cycle. */
function electionsInCycle(rows: MoneyRows, row: BMoneyReceipt): number | null {
  const link = rows.finance_filer_links.find(
    (l) =>
      l.scope === row.scope &&
      l.cycle === row.cycle &&
      l.filer_kind === 'fec_committee' &&
      l.fec_committee_id === row.recipient_committee_id,
  );
  if (link === undefined) {
    return null;
  }
  const cycle = rows.money_person_cycles.find(
    (p) => p.person_key === link.person_key && p.scope === row.scope && p.cycle === row.cycle,
  );
  return cycle?.elections_in_cycle ?? null;
}

/**
 * A row with a `set` correction's fields: the parts replaced, the net recomputed and, for an
 * earmarked row, L-money-small-group run again. Null when the correction cannot be applied without
 * inventing a value (a small group's row has no source files to show).
 */
export function correctedRow(
  rows: MoneyRows,
  row: BMoneyReceipt,
  fields: NonNullable<RowCorrection['fields']>,
): BMoneyReceipt | null {
  const net = fields.gross_cents - fields.voids_cents - fields.refunds_cents;
  const small =
    row.channel === 'earmarked_through' &&
    isSmallGroup({
      countKind: fields.count_kind,
      count: fields.count,
      amountNetCents: net,
      cycle: row.cycle,
      electionsInCycle: electionsInCycle(rows, row),
    });
  if (small) {
    return {
      ...row,
      amount_net_cents: null,
      gross_cents: null,
      voids_cents: null,
      refunds_cents: null,
      refund_source: null,
      voids_unloaded_cents: null,
      count: null,
      count_kind: 'none',
      small_group: true,
      source_files: null,
      source_url: smallGroupUrl(row.committee_id, row.cycle),
    };
  }
  if (row.small_group || row.source_files === null) {
    return null;
  }
  return {
    ...row,
    gross_cents: fields.gross_cents,
    voids_cents: fields.voids_cents,
    refunds_cents: fields.refunds_cents,
    refund_source: fields.refund_source,
    count: fields.count,
    count_kind: fields.count_kind,
    amount_net_cents: net,
  };
}

function bump(counts: Record<string, number>, name: string): void {
  counts[name] = (counts[name] ?? 0) + 1;
}

/** True when a receipt still resolves through a finance link of its cycle (money_gate_01's rule). */
function resolves(rows: MoneyRows, row: BMoneyReceipt): boolean {
  return rows.finance_filer_links.some((l) => {
    if (l.scope !== row.scope || l.cycle !== row.cycle) {
      return false;
    }
    if (CONTRIBUTION.has(row.channel)) {
      return (
        l.filer_kind === 'fec_committee' &&
        l.fec_committee_id === row.recipient_committee_id &&
        LINK_DESIGNATIONS.has(l.fec_designation ?? '')
      );
    }
    if (STATE.has(row.channel)) {
      return l.filer_kind === 'state_filer' && l.state_filer_id === row.state_filer_id;
    }
    return (
      SPENDING.has(row.channel) &&
      l.filer_kind === 'fec_candidate' &&
      l.fec_candidate_id === row.candidate_id
    );
  });
}

/**
 * The person cycles after a state link is withdrawn (L-46): a person cycle that keeps another
 * state link of its scope and cycle loses only that filer; one that loses its last link becomes,
 * when it belongs to a race, `race_pending` with no totals, and every person cycle of that scope
 * and race becomes `race_pending` too (a race shows for every candidate or none); one outside a
 * race is left out, so the person reads `not_covered`.
 */
/**
 * Null values for the no-report explanation fields, ready to spread whenever a person cycle's
 * coverage transitions away from `no_report` once revision 34 bundle columns are enabled.
 */
export const CLEARED_NO_REPORT_FIELDS = Object.freeze({
  no_report_reason: null,
  no_report_threshold_cents: null,
  no_report_url: null,
});

/**
 * Null values for per-cycle gift figure and small-donor fields, ready to spread whenever a state
 * filer link is withdrawn once revision 34 bundle columns are enabled.
 */
export const CLEARED_GIFT_FIGURE_FIELDS = Object.freeze({
  gift_donor_count: null,
  gift_count: null,
  gift_cents: null,
  gift_median_cents: null,
  gift_through: null,
  small_donor_cents: null,
});

/** The figures of where the gifts came from, a part of the gift figures. */
const PLACE_FIGURE_FIELDS = [
  'place_base_cents',
  'home_state_cents',
  'home_district_cents',
  'district_unsure_cents',
  'place_gift_count',
  'place_min_donors',
] as const satisfies readonly (keyof BMoneyPersonCycle)[];

/**
 * Null values for a person cycle whose gift figures are withdrawn: CLEARED_GIFT_FIGURE_FIELDS and the
 * place shares the row holds. A row without them is given none: a loader of an earlier revision
 * refuses a field it does not know.
 */
export function clearedGiftFigures(
  cycle: BMoneyPersonCycle,
): typeof CLEARED_GIFT_FIGURE_FIELDS & Partial<Record<(typeof PLACE_FIGURE_FIELDS)[number], null>> {
  const place = PLACE_FIGURE_FIELDS.filter((field) => field in cycle);
  return {
    ...CLEARED_GIFT_FIGURE_FIELDS,
    ...Object.fromEntries(place.map((field) => [field, null])),
  };
}

function afterStateLinkWithdrawn(rows: MoneyRows, link: BFinanceFilerLink): BMoneyPersonCycle[] {
  const own = (p: BMoneyPersonCycle) =>
    p.person_key === link.person_key && p.scope === link.scope && p.cycle === link.cycle;
  const cycle = rows.money_person_cycles.find(own);
  if (cycle === undefined) {
    return rows.money_person_cycles;
  }
  const linkLeft = rows.finance_filer_links.some(
    (l) =>
      l.person_key === link.person_key &&
      l.scope === link.scope &&
      l.cycle === link.cycle &&
      l.filer_kind === 'state_filer',
  );
  if (linkLeft) {
    return rows.money_person_cycles.map((p) =>
      own(p)
        ? {
            ...p,
            linked_committees: p.linked_committees.filter(
              (c) => !('filer_id' in c) || c.filer_id !== link.state_filer_id,
            ),
            ...clearedGiftFigures(p),
          }
        : p,
    );
  }
  const race = cycle.election_key;
  if (race === null) {
    return rows.money_person_cycles.filter((p) => !own(p));
  }
  return rows.money_person_cycles.map((p) => {
    if (own(p)) {
      return {
        ...p,
        linked_committees: [],
        campaign_report_filed: false,
        total_receipts_cents: null,
        committee_money_cents: null,
        type_breakdown: null,
        individual_itemised_cents: null,
        individual_unitemised_cents: null,
        // With no totals the totals check has nothing to compare (money_gate_03).
        second_source_cents: null,
        second_source_url: null,
        totals_agreement: 'no_second_source',
        ...clearedGiftFigures(p),
        ...CLEARED_NO_REPORT_FIELDS,
        coverage: 'race_pending',
        through: null,
      };
    }
    return p.scope === link.scope && p.election_key === race
      ? { ...p, ...CLEARED_NO_REPORT_FIELDS, coverage: 'race_pending' }
      : p;
  });
}

/**
 * The build's rows with every correction applied, in this order: each DATA-funding-row-corrections
 * entry (`withdraw` leaves the row out, `set` replaces its parts), then each active override:
 * `money_row` `withdraw` leaves the row out (a `set` held only in the bucket is left to the API at
 * read time); `entity_link` `withdraw` leaves the link out; `entity_platform` `set_platform`
 * marks the entity a platform and leaves out its rows; `finance_link` `withdraw` leaves out the
 * link, every row that resolved only through it, and lowers the person cycle to
 * `no_committee_link` when no P or A link is left (a state link: `afterStateLinkWithdrawn`);
 * `funding_none` changes no row.
 */
export function applyMoneyOverrides(
  build: MoneyRows,
  overrides: readonly AppliedOverride[],
  files: FundingFiles,
): OverrideEffects {
  const rows: MoneyRows = { ...build };
  const counts: Record<string, number> = {};
  let changed = false;

  // Durable corrections, applied on every build whether or not their override is still active.
  const corrections = new Map(files.rowCorrections.map((entry) => [entry.row, entry]));
  if (corrections.size > 0) {
    const next: BMoneyReceipt[] = [];
    for (const row of rows.money_receipts) {
      const entry = corrections.get(row.source_key);
      if (entry === undefined) {
        next.push(row);
      } else if (entry.action === 'withdraw') {
        changed = true;
        bump(counts, 'row_corrections_withdrawn');
      } else if (entry.fields !== null) {
        const corrected = correctedRow(rows, row, entry.fields);
        if (corrected === null) {
          next.push(row);
          bump(counts, 'row_corrections_unappliable');
        } else {
          next.push(corrected);
          changed = true;
          bump(counts, 'row_corrections_set');
        }
      }
    }
    rows.money_receipts = next;
  }

  for (const { override } of overrides) {
    const value = OverrideValueRowSchema.safeParse(override.value);
    if (!value.success) {
      bump(counts, 'override_value_invalid');
      continue;
    }
    const target = override.target_key;
    switch (value.data.target_type) {
      case 'money_row': {
        if (value.data.action === 'withdraw') {
          const before = rows.money_receipts.length;
          rows.money_receipts = rows.money_receipts.filter((r) => r.source_key !== target);
          changed ||= rows.money_receipts.length !== before;
          bump(counts, 'money_row_withdrawn');
        } else {
          // A `set` from the repository is the correction entry above; one held only in the
          // bucket carries no parts, so the row is written as built and the API applies it.
          bump(
            counts,
            corrections.has(target) ? 'money_row_set_repository' : 'money_row_set_bucket',
          );
        }
        break;
      }
      case 'entity_link': {
        const before = rows.entity_links.length;
        rows.entity_links = rows.entity_links.filter((l) => l.source_key !== target);
        changed ||= rows.entity_links.length !== before;
        bump(counts, 'entity_link_withdrawn');
        break;
      }
      case 'entity_platform': {
        const entry = files.platforms.find((p) => p.entity === target);
        rows.donor_entities = rows.donor_entities.map((e) => {
          if (e.source_key !== target || e.is_platform === true) {
            return e;
          }
          if (entry === undefined) {
            // No basis is known without the repository entry, and none is invented: the flags
            // stay as built and the entity's rows are left out below.
            bump(counts, 'platform_basis_unknown');
            return e;
          }
          changed = true;
          return {
            ...e,
            is_platform: true,
            platform_basis: entry.basis,
            is_major: false,
            major_channel: null,
            major_cycle: null,
            major_amount_cents: null,
          };
        });
        const before = rows.money_receipts.length;
        rows.money_receipts = rows.money_receipts.filter((r) => r.entity_key !== target);
        changed ||= rows.money_receipts.length !== before;
        bump(counts, 'entity_platform_set');
        break;
      }
      case 'finance_link': {
        const link = rows.finance_filer_links.find((l) => l.source_key === target);
        if (link === undefined) {
          bump(counts, 'finance_link_absent');
          break;
        }
        changed = true;
        rows.finance_filer_links = rows.finance_filer_links.filter((l) => l.source_key !== target);
        rows.money_receipts = rows.money_receipts.filter((r) => resolves(rows, r));
        if (link.filer_kind === 'state_filer') {
          rows.money_person_cycles = afterStateLinkWithdrawn(rows, link);
          bump(counts, 'finance_link_withdrawn');
          break;
        }
        const campaignLeft = rows.finance_filer_links.some(
          (l) =>
            l.person_key === link.person_key &&
            l.scope === link.scope &&
            l.cycle === link.cycle &&
            l.filer_kind === 'fec_committee' &&
            (l.fec_designation === 'P' || l.fec_designation === 'A'),
        );
        rows.money_person_cycles = rows.money_person_cycles.map((p) => {
          if (
            p.person_key !== link.person_key ||
            p.scope !== link.scope ||
            p.cycle !== link.cycle
          ) {
            return p;
          }
          const nextCoverage = campaignLeft ? p.coverage : 'no_committee_link';
          return {
            ...p,
            linked_committees: p.linked_committees.filter(
              (c) => !('committee_id' in c) || c.committee_id !== link.fec_committee_id,
            ),
            ...clearedGiftFigures(p),
            ...(nextCoverage !== p.coverage ? CLEARED_NO_REPORT_FIELDS : {}),
            coverage: nextCoverage,
          };
        });
        bump(counts, 'finance_link_withdrawn');
        break;
      }
      case 'funding_none':
        bump(counts, 'funding_none_under_review');
        break;
      case 'topic_line':
      case 'entity_topic_link':
      case 'measure_label':
      case 'member_vote':
      case 'person_quote':
      case 'person_document':
      case 'committee_assignment':
      case 'executive_action':
        // Not applied by this writer: the rows are written as built and the API applies it.
        break;
    }
  }
  return { rows, changed, counts };
}

/**
 * The topic links with every active `entity_topic_link` override applied (PIPE-dispute-loop step
 * 5): `withdraw` sets the row's status to `withdrawn` and keeps its basis fields. A `topic_line`
 * override (`under_review`) changes no row; the API reads it.
 */
export function applyTopicOverrides(
  links: readonly BEntityTopicLink[],
  overrides: readonly AppliedOverride[],
): { links: BEntityTopicLink[]; withdrawn: number } {
  const withdraw = new Set<string>();
  for (const { override } of overrides) {
    const value = OverrideValueRowSchema.safeParse(override.value);
    // `withdraw` is the one action of an `entity_topic_link` override (OverrideValue).
    if (value.success && value.data.target_type === 'entity_topic_link') {
      withdraw.add(override.target_key);
    }
  }
  let withdrawn = 0;
  const out = links.map((link) => {
    if (link.status !== 'listed' || !withdraw.has(link.source_key)) {
      return link;
    }
    withdrawn += 1;
    return { ...link, status: 'withdrawn' as const };
  });
  return { links: out, withdrawn };
}

/** Each issue list with its `listed_count` recounted over the final topic links. */
export function recountListed(
  lists: readonly BIssueMoneyList[],
  links: readonly BEntityTopicLink[],
): BIssueMoneyList[] {
  const listed = new Map<string, number>();
  for (const link of links) {
    if (link.status === 'listed') {
      listed.set(link.issue_id, (listed.get(link.issue_id) ?? 0) + 1);
    }
  }
  return lists.map((list) => ({ ...list, listed_count: listed.get(list.issue_id) ?? 0 }));
}
