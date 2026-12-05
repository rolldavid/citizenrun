// The template ids of the record and funding lines, the line type and each template's wire values (D-578).

export const RECORD_TEMPLATE_IDS = [
  'record.direction_line',
  'record.all_for',
  'record.all_against',
  'record.fast_track_note',
  'record.body_line',
  'record.side_line',
  'record.side_rule',
  'record.category_for',
  'record.category_against',
  'record.too_few',
  'record.one_or_two',
  'record.listed_only',
  'record.absences',
  'record.composition',
  'record.composition_procedural',
  'record.yes_stopped_measure',
  'record.procedural_vote',
  'record.effect',
  'record.sponsored',
  'record.label_changed',
  'record.correction_in_force',
] as const;
export type RecordTemplateId = (typeof RECORD_TEMPLATE_IDS)[number];

/** The funding template ids (L-money-lines, L-money-links). */
export const FUNDING_TEMPLATE_IDS = [
  'money.raised',
  'money.raised_campaigns',
  'money.direct',
  'money.limit_multicandidate',
  'money.limit_other',
  'money.earmarked',
  'money.earmarked_no_count',
  'money.earmarked_small',
  'money.earmark_median_house',
  'money.earmark_median_senate_year',
  'money.earmark_median_senate_later',
  'money.others_heading',
  'money.ie_support',
  'money.ie_oppose',
  'money.ie_partial',
  'money.ie_context',
  'money.ie_context_partial',
  'money.comm_cost_support',
  'money.comm_cost_oppose',
  'money.ec',
  'money.via_jfc',
  'money.jfc_heading',
  'money.jfc_transfer',
  'money.jfc_line',
  'money.leadership_heading',
  'money.leadership',
  'money.under_direct',
  'money.under_earmarked',
  'money.refunded_by_recipient',
  'money.refunded_by_giver',
  'money.voided',
  'money.filer_asof_complete',
  'money.filer_asof_lagging',
  'money.filer_asof_over_itemised',
  'money.funded',
  'money.receipts_mix',
  'money.receipts_mix_small',
  'money.affiliated',
  'money.own_words',
  'money.not_shown',
  'money.not_shown_item',
  'money.no_link',
  'money.race_pending',
  'money.window_gap',
  'money.not_covered',
  'money.limits',
  'money.no_committee_money',
  'money.ie_none',
  'money.ie_unchecked',
  'money.so_far',
  'money.no_registration',
  'money.office_pointer',
  'money.office_pointer_no_period',
  'money.under_review',
  'money.type_breakdown',
  'money.type_breakdown_row',
  'money.registrant_total',
  'money.individuals_total',
  'money.seat_window',
  'money.link_report',
  'money.link_report_receipts',
  'money.link_disbursements',
  'money.link_spending',
  'money.link_form7',
  'money.link_form9',
  'money.link_committee',
] as const;
export type FundingTemplateId = (typeof FUNDING_TEMPLATE_IDS)[number];

/** Every template id: the wire value of `RenderedLine.template` and, unchanged, its catalog key. */
export type TemplateId = FundingTemplateId | RecordTemplateId;

/** A line a person reads: a template id and the values it needs. No sentence leaves the logic. */
export type RenderedLine = {
  readonly template: TemplateId;
  readonly values: Readonly<Record<string, string | number | boolean | null>>;
};

const NONE: readonly string[] = [];
const COUNT_ONLY = ['count'] as const;
const LIMIT = ['committee', 'limitCents'] as const;
const MEDIAN = ['cycle', 'floorCents', 'committee', 'medianCents'] as const;
const NAME_ONLY = ['name'] as const;
const IE = ['committee', 'fecKind', 'amountCents', 'name', 'election', 'year'] as const;
const COMM_COST = ['organization', 'amountCents', 'name', 'election', 'year'] as const;
const RAISED = ['name', 'totalCents', 'cycle'] as const;
const COMMITTEE_ONLY = ['committee'] as const;
const CYCLE_ONLY = ['cycle'] as const;
const REPORT_LINK = ['committee', 'report', 'coverageFrom', 'coverageThrough'] as const;
const ORGANIZATION_ONLY = ['organization'] as const;
const DIRECTION = ['count', 'phrase', 'firstYear', 'lastYear', 'body'] as const;

/**
 * The keys of `RenderedLine.values` each template carries on the wire. A nested phrase travels as
 * its code, never as the phrase; the plural variable is `count`.
 */
export const TEMPLATE_VALUES: Readonly<Record<TemplateId, readonly string[]>> = {
  'record.direction_line': ['x', ...DIRECTION],
  'record.all_for': DIRECTION,
  'record.all_against': DIRECTION,
  'record.fast_track_note': COUNT_ONLY,
  'record.body_line': ['body', 'j', 'count'],
  'record.side_line': ['k', 'count', 'outcome'],
  'record.side_rule': ['effect', 'reverse'],
  'record.category_for': ['outcome'],
  'record.category_against': ['outcome'],
  'record.too_few': NONE,
  'record.one_or_two': COUNT_ONLY,
  'record.listed_only': COUNT_ONLY,
  'record.absences': COUNT_ONLY,
  'record.composition': ['count', 'body', 'sinceYear', 'a', 'b', 'c'],
  'record.composition_procedural': COUNT_ONLY,
  'record.yes_stopped_measure': NONE,
  'record.procedural_vote': NONE,
  'record.effect': ['phrase'],
  'record.sponsored': ['count', 'phrase'],
  'record.label_changed': [
    'date',
    'reason',
    'oldForm',
    'oldTopic',
    'oldRubricPhrase',
    'oldName',
    'newForm',
    'newTopic',
    'newRubricPhrase',
    'newName',
  ],
  'record.correction_in_force': ['date'],
  'money.raised': RAISED,
  'money.raised_campaigns': RAISED,
  'money.direct': ['committee', 'amountCents', 'recipientCommittee', 'cycle'],
  'money.limit_multicandidate': LIMIT,
  'money.limit_other': LIMIT,
  'money.earmarked': ['amountCents', 'recipientCommittee', 'count', 'committee', 'cycle'],
  'money.earmarked_no_count': ['amountCents', 'recipientCommittee', 'committee', 'cycle'],
  'money.earmarked_small': ['recipientCommittee', 'committee', 'cycle'],
  'money.earmark_median_house': MEDIAN,
  'money.earmark_median_senate_year': [...MEDIAN, 'year'],
  'money.earmark_median_senate_later': MEDIAN,
  'money.others_heading': NAME_ONLY,
  'money.ie_support': IE,
  'money.ie_oppose': IE,
  'money.ie_partial': COMMITTEE_ONLY,
  'money.ie_context': ['committee', 'totalCents', 'cycle', 'through', 'count'],
  'money.ie_context_partial': [
    'committee',
    'totalCents',
    'cycle',
    'through',
    'count',
    'noticesCents',
    'noticesSince',
  ],
  'money.comm_cost_support': COMM_COST,
  'money.comm_cost_oppose': COMM_COST,
  'money.ec': ['organization', 'amountCents', 'name', 'year'],
  'money.via_jfc': ['committee', 'jfc', 'recipientCommittee', 'amountCents', 'cycle'],
  'money.jfc_heading': NAME_ONLY,
  'money.jfc_transfer': ['jfc', 'name', 'amountCents', 'recipientCommittee', 'cycle'],
  'money.jfc_line': ['jfc', 'amountCents', 'committee', 'cycle'],
  'money.leadership_heading': NAME_ONLY,
  'money.leadership': ['committee', 'amountCents', 'leadershipPac', 'name', 'cycle'],
  'money.under_direct': ['committee', 'floorCents', 'recipientCommittee', 'cycle'],
  'money.under_earmarked': ['floorCents', 'recipientCommittee', 'committee', 'cycle'],
  'money.refunded_by_recipient': ['recipientCommittee', 'amountCents', 'committee', 'cycle'],
  'money.refunded_by_giver': ['committee', 'amountCents', 'recipientCommittee', 'cycle'],
  'money.voided': ['committee', 'amountCents', 'recipientCommittee'],
  'money.filer_asof_complete': ['sCents', 'committee', 'cycle', 'through'],
  'money.filer_asof_lagging': ['oCents', 'sCents', 'committee', 'cycle', 'through'],
  'money.filer_asof_over_itemised': ['committee', 'cycle', 'oCents', 'sCents'],
  'money.funded': ['committee', 'amountCents', 'funder', 'cycle', 'shareBp'],
  'money.receipts_mix': ['committee', 'receiptsCents', 'cycle', 'individualsBp', 'organizationsBp'],
  'money.receipts_mix_small': COMMITTEE_ONLY,
  'money.affiliated': ['a', 'b'],
  'money.own_words': ['organization', 'committee', 'quote', 'site', 'readOn'],
  'money.not_shown': COUNT_ONLY,
  'money.not_shown_item': ['committee', 'differenceBp'],
  'money.no_link': ['name', 'cycle'],
  'money.race_pending': NONE,
  'money.window_gap': CYCLE_ONLY,
  'money.not_covered': NONE,
  'money.limits': NONE,
  'money.no_committee_money': CYCLE_ONLY,
  'money.ie_none': ['name', 'through'],
  'money.ie_unchecked': NONE,
  'money.so_far': CYCLE_ONLY,
  'money.no_registration': ['thresholdCents'],
  'money.office_pointer': CYCLE_ONLY,
  'money.office_pointer_no_period': NONE,
  'money.under_review': NONE,
  'money.type_breakdown': ['committeeCents', 'cycle'],
  'money.type_breakdown_row': ['kind', 'amountCents'],
  'money.registrant_total': ['amountCents', 'cycle'],
  'money.individuals_total': ['itemizedCents', 'unitemizedCents', 'cycle'],
  'money.seat_window': ['nextElectionYear'],
  'money.link_report': REPORT_LINK,
  'money.link_report_receipts': REPORT_LINK,
  'money.link_disbursements': ['committee', 'cycle', 'date'],
  'money.link_spending': ['committee', 'name'],
  'money.link_form7': ORGANIZATION_ONLY,
  'money.link_form9': ORGANIZATION_ONLY,
  'money.link_committee': COMMITTEE_ONLY,
};

/** A rendered line; throws `RangeError` when the value keys are not exactly the template's. */
export function line(
  template: TemplateId,
  values: Record<string, string | number | boolean | null>,
): RenderedLine {
  const expected = TEMPLATE_VALUES[template];
  const given = Object.keys(values);
  if (given.length !== expected.length || !given.every((key) => expected.includes(key))) {
    throw new RangeError(`the values do not match the template ${template}`);
  }
  return { template, values };
}
