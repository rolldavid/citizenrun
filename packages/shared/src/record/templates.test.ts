import { describe, expect, it } from 'vitest';
import { FUNDING_TEMPLATE_IDS, RECORD_TEMPLATE_IDS, TEMPLATE_VALUES, line } from './templates.ts';

const FIRST_RECORD_IDS = [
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
];

// The record ids appended after the label change and the correction, in the template table's order.
const APPENDED_RECORD_IDS = [
  'record.larger_bills',
  'record.summary_lead',
  'record.summary_topic',
  'record.summary_more',
  'record.footer_recorded_only',
  'record.footer_one_part',
  'record.no_votes_yet',
  'record.no_vote_data',
  'record.no_covered_office',
  'record.member_incomplete',
  'record.as_of',
  'record.lopsided',
  'record.party_tallies',
  'record.tally_result',
  'record.text_changed',
  'record.tagged_by_model',
  'record.under_review',
  'record.has_said',
  'record.office_pointer',
  'record.office_pointer_no_issues',
];

// The 39 record ids the template table marks 15, in its row order.
const MARKED_RECORD_IDS = [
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
  'record.larger_bills',
  'record.absences',
  'record.summary_lead',
  'record.summary_topic',
  'record.summary_more',
  'record.composition',
  'record.composition_procedural',
  'record.footer_recorded_only',
  'record.footer_one_part',
  'record.no_votes_yet',
  'record.no_vote_data',
  'record.no_covered_office',
  'record.member_incomplete',
  'record.as_of',
  'record.lopsided',
  'record.party_tallies',
  'record.tally_result',
  'record.yes_stopped_measure',
  'record.procedural_vote',
  'record.text_changed',
  'record.tagged_by_model',
  'record.effect',
  'record.under_review',
  'record.has_said',
  'record.sponsored',
  'record.office_pointer',
  'record.office_pointer_no_issues',
];

// The ids appended for the earlier offices, the local lists, Form 3L, the state scopes and the
// platform totals, with their wire values in the template table's order.
const ADDED_RECORD_VALUES: Record<string, string[]> = {
  'record.documents_only': [],
  'record.no_recorded_votes': [],
  'record.approved_unanimous': ['yes', 'no'],
  'record.prior_office': ['office', 'fromYear', 'toYear', 'x', 'count', 'phrase'],
};
// The ids of the record and money depth: attendance, committee seats, executive acts, the vote's
// source, a campaign's payees, state lobbying lines and where the money comes from.
const DEPTH_RECORD_VALUES: Record<string, string[]> = {
  'record.attendance': ['present', 'count', 'from', 'to'],
  'record.attendance_excused': ['count'],
  'record.committee_chair': ['committee'],
  'record.committee_vice_chair': ['committee'],
  'record.committee_ranking': ['committee'],
  'record.committee_member': ['committee'],
  'record.committee_ex_officio': ['committee'],
  'record.committee_role': ['role', 'committee'],
  'record.exec_summary': ['signed', 'vetoed', 'year'],
  'record.exec_signed': ['identifier', 'title'],
  'record.exec_vetoed': ['identifier', 'title'],
  'record.exec_line_item': ['identifier', 'title'],
  'record.exec_pocket': ['identifier', 'title'],
  'record.exec_unsigned': ['identifier', 'title'],
  'record.exec_order': ['number', 'title'],
  'record.exec_287g_jail_enforcement': ['agency', 'signed'],
  'record.exec_287g_task_force': ['agency', 'signed'],
  'record.exec_287g_warrant_service_officer': ['agency', 'signed'],
  'record.exec_action': ['action', 'date'],
  'record.from_minutes': ['date'],
  'record.from_legistar': ['body'],
  'record.prior_office_only': [],
};
const DEPTH_FUNDING_VALUES: Record<string, string[]> = {
  'money.spend_heading': [],
  'money.spend_row': ['payee', 'amountCents', 'purpose', 'date'],
  'money.spend_people': ['amountCents'],
  'money.link_spend_report': [],
  'money.lobby_expense': ['organization', 'amountCents', 'person', 'period'],
  'money.lobby_expense_no_amount': ['organization', 'person', 'period'],
  'money.lobby_employment': ['organization', 'person', 'period'],
  'money.sources_classified': ['classifiedBp'],
  'money.sources_individuals': ['amountCents'],
  'money.sources_group': ['group', 'shareBp'],
  'money.sources_smaller': ['shareBp'],
  'money.sources_unclassified': ['shareBp'],
  'money.sources_method': [],
};
const JOINED_FUNDING_VALUES: Record<string, string[]> = {
  'money.own_spending_joined': ['cents', 'count'],
  'money.funded_amount': ['committee', 'amountCents', 'funder', 'cycle'],
};
// The ids of the person's own money, the campaign's cash and the givers that are committees.
const OWN_FUNDING_VALUES: Record<string, string[]> = {
  'money.own_money': ['name'],
  'money.own_money_none': ['name'],
  'money.cash_on_hand': ['name', 'amountCents', 'asOf'],
  'money.sources_committees': ['amountCents'],
  'money.sources_individuals_campaign': ['amountCents'],
  'money.sources_two_sums': ['listedCents', 'reportedCents'],
  'money.sources_committees_method': [],
  'money.sources_few': [],
  'money.sources_no_count': [],
  'money.totals_conflict_small': ['name', 'agency', 'rowsCents', 'from', 'to'],
  'money.earmarked_withheld': ['recipientCommittee', 'committee', 'cycle'],
};
// The ids of the gift figures, small-donor money, the outside totals and the reasons for no report.
const GIFT_FUNDING_VALUES: Record<string, string[]> = {
  'money.gifts_donors': ['donorCount', 'giftCount', 'through'],
  'money.gifts_average': ['averageCents', 'medianCents'],
  'money.gifts_covered_over': ['thresholdCents'],
  'money.gifts_covered_all': [],
  'money.gifts_covered_itemised': [],
  'money.small_donors': ['amountCents', 'limitCents'],
  'money.small_donors_share': ['amountCents', 'limitCents', 'shareBp', 'baseCents'],
  'money.outside_ie_support': ['name', 'amountCents', 'cycle'],
  'money.outside_ie_oppose': ['name', 'amountCents', 'cycle'],
  'money.outside_comm_cost_support': ['name', 'amountCents', 'cycle'],
  'money.outside_comm_cost_oppose': ['name', 'amountCents', 'cycle'],
  'money.outside_ec': ['name', 'amountCents', 'cycle'],
  'money.outside_state_support': ['name', 'amountCents', 'from', 'to'],
  'money.outside_state_oppose': ['name', 'amountCents', 'from', 'to'],
  'money.state_total': ['from', 'to', 'name', 'totalCents', 'agency'],
  'money.total_not_known': [],
  'money.no_report_exempt': [],
  'money.no_report_declared': ['thresholdCents'],
  'money.no_report_none_listed': [],
  'money.no_report_none_on_file': ['thresholdCents'],
  'money.race_outside_support': ['amountCents', 'year', 'cycle'],
  'money.race_outside_oppose': ['amountCents', 'year', 'cycle'],
  'money.race_outside_counted': ['counted', 'listed', 'year'],
  'money.platform_total_gifts': ['platform', 'amountCents', 'giftCount', 'averageCents', 'cycle'],
  'money.race_outside_state_support': ['amountCents', 'year', 'from', 'to'],
  'money.race_outside_state_oppose': ['amountCents', 'year', 'from', 'to'],
  'money.race_outside_counted_review': ['counted', 'listed', 'year'],
  'money.race_outside_none': ['name', 'through'],
  'money.individuals_itemized': ['itemizedCents', 'cycle'],
  'money.outside_state_support_year': ['name', 'amountCents', 'year'],
  'money.outside_state_oppose_year': ['name', 'amountCents', 'year'],
  'money.state_ie_support_year': ['entity', 'amountCents', 'name', 'year'],
  'money.state_ie_oppose_year': ['entity', 'amountCents', 'name', 'year'],
  'money.race_outside_state_support_year': ['amountCents', 'year'],
  'money.race_outside_state_oppose_year': ['amountCents', 'year'],
};
const ADDED_FUNDING_VALUES: Record<string, string[]> = {
  'money.bundled': [
    'recipientCommittee',
    'committee',
    'amountCents',
    'periodFrom',
    'periodTo',
    'thresholdCents',
  ],
  'money.bundled_people': ['recipientCommittee', 'amountCents', 'count', 'periodFrom', 'periodTo'],
  'money.bundled_people_small': ['recipientCommittee', 'periodFrom', 'periodTo'],
  'money.state_summary': [
    'from',
    'to',
    'name',
    'totalCents',
    'agency',
    'orgBp',
    'partyBp',
    'individualsBp',
    'floorCents',
  ],
  'money.state_row': ['entity', 'amountCents', 'count'],
  'money.state_ie_support': ['entity', 'amountCents', 'name', 'from', 'to'],
  'money.state_ie_oppose': ['entity', 'amountCents', 'name', 'from', 'to'],
  'money.link_form3l': ['recipientCommittee', 'periodFrom', 'periodTo'],
  'money.link_state_report': ['agency'],
  'money.platform_total': ['platform', 'amountCents', 'cycle'],
  'money.totals_conflict': ['name', 'agency', 'rowsCents', 'secondSourceCents', 'from', 'to'],
  'money.own_spending_heading': ['name', 'cycle', 'totalCents'],
  'money.own_spending_line': ['purpose', 'cents', 'count'],
  'money.own_spending_line_mapped': ['purpose', 'cents', 'count'],
  'money.own_spending_not_itemised': ['cents'],
  'money.own_spending_conflict': ['totalCents', 'secondSourceCents'],
  'money.link_own_spending': [],
  'money.spend_purpose_total': ['purpose', 'amountCents'],
};

// The wire values of every template, written out by hand.
const DIRECTION = ['count', 'phrase', 'firstYear', 'lastYear', 'body'];
const EXPECTED_VALUES: Record<string, string[]> = {
  'record.direction_line': ['x', 'count', 'phrase', 'firstYear', 'lastYear', 'body'],
  'record.all_for': DIRECTION,
  'record.all_against': DIRECTION,
  'record.fast_track_note': ['count'],
  'record.body_line': ['body', 'j', 'count'],
  'record.side_line': ['k', 'count', 'outcome'],
  'record.side_rule': ['effect', 'reverse'],
  'record.category_for': ['outcome'],
  'record.category_against': ['outcome'],
  'record.too_few': [],
  'record.one_or_two': ['count'],
  'record.listed_only': ['count'],
  'record.absences': ['count'],
  'record.composition': ['count', 'body', 'sinceYear', 'a', 'b', 'c'],
  'record.composition_procedural': ['count'],
  'record.yes_stopped_measure': [],
  'record.procedural_vote': [],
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
  'record.larger_bills': ['count'],
  'record.summary_lead': ['count', 'recorded', 'sinceYear', 'body'],
  'record.summary_topic': ['topic', 'k', 'count', 'outcome'],
  'record.summary_more': ['count'],
  'record.footer_recorded_only': [],
  'record.footer_one_part': [],
  'record.no_votes_yet': [],
  'record.no_vote_data': ['reason'],
  'record.no_covered_office': [],
  'record.member_incomplete': [],
  'record.as_of': ['date', 'body'],
  'record.lopsided': [],
  'record.party_tallies': ['party', 'yes', 'no'],
  'record.tally_result': ['yes', 'no', 'result'],
  'record.text_changed': [],
  'record.tagged_by_model': [],
  'record.under_review': [],
  'record.has_said': ['quote', 'source', 'date'],
  'record.office_pointer': ['count', 'issues'],
  'record.office_pointer_no_issues': ['count'],
  'money.raised': ['name', 'totalCents', 'cycle'],
  'money.raised_campaigns': ['name', 'totalCents', 'cycle'],
  'money.direct': ['committee', 'amountCents', 'recipientCommittee', 'cycle'],
  'money.limit_multicandidate': ['committee', 'limitCents'],
  'money.limit_other': ['committee', 'limitCents'],
  'money.earmarked': ['amountCents', 'recipientCommittee', 'count', 'committee', 'cycle'],
  'money.earmarked_no_count': ['amountCents', 'recipientCommittee', 'committee', 'cycle'],
  'money.earmarked_small': ['recipientCommittee', 'committee', 'cycle'],
  'money.earmark_median_house': ['cycle', 'floorCents', 'committee', 'medianCents'],
  'money.earmark_median_senate_year': ['cycle', 'floorCents', 'committee', 'medianCents', 'year'],
  'money.earmark_median_senate_later': ['cycle', 'floorCents', 'committee', 'medianCents'],
  'money.others_heading': ['name'],
  'money.ie_support': ['committee', 'fecKind', 'amountCents', 'name', 'election', 'year'],
  'money.ie_oppose': ['committee', 'fecKind', 'amountCents', 'name', 'election', 'year'],
  'money.ie_partial': ['committee'],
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
  'money.comm_cost_support': ['organization', 'amountCents', 'name', 'election', 'year'],
  'money.comm_cost_oppose': ['organization', 'amountCents', 'name', 'election', 'year'],
  'money.ec': ['organization', 'amountCents', 'name', 'year'],
  'money.via_jfc': ['committee', 'jfc', 'recipientCommittee', 'amountCents', 'cycle'],
  'money.jfc_heading': ['name'],
  'money.jfc_transfer': ['jfc', 'name', 'amountCents', 'recipientCommittee', 'cycle'],
  'money.jfc_line': ['jfc', 'amountCents', 'committee', 'cycle'],
  'money.leadership_heading': ['name'],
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
  'money.receipts_mix_small': ['committee'],
  'money.affiliated': ['a', 'b'],
  'money.own_words': ['organization', 'committee', 'quote', 'site', 'readOn'],
  'money.not_shown': ['count'],
  'money.not_shown_item': ['committee', 'differenceBp'],
  'money.no_link': ['name', 'cycle'],
  'money.race_pending': [],
  'money.window_gap': ['cycle'],
  'money.not_covered': [],
  'money.limits': [],
  'money.no_committee_money': ['cycle'],
  'money.ie_none': ['name', 'through'],
  'money.ie_unchecked': [],
  'money.so_far': ['cycle'],
  'money.no_registration': ['thresholdCents'],
  'money.office_pointer': ['cycle'],
  'money.office_pointer_no_period': [],
  'money.under_review': [],
  'money.type_breakdown': ['committeeCents', 'cycle'],
  'money.type_breakdown_row': ['kind', 'amountCents'],
  'money.registrant_total': ['amountCents', 'cycle'],
  'money.individuals_total': ['itemizedCents', 'unitemizedCents', 'cycle'],
  'money.seat_window': ['nextElectionYear'],
  'money.link_report': ['committee', 'report', 'coverageFrom', 'coverageThrough'],
  'money.link_report_receipts': ['committee', 'report', 'coverageFrom', 'coverageThrough'],
  'money.link_disbursements': ['committee', 'cycle', 'date'],
  'money.link_spending': ['committee', 'name'],
  'money.link_form7': ['organization'],
  'money.link_form9': ['organization'],
  'money.link_committee': ['committee'],
  'money.pointer': ['name', 'fromCycle', 'toCycle', 'names'],
  'money.pointer_none': ['floorCents', 'name', 'fromCycle', 'toCycle', 'count', 'through'],
  'money.pointer_none_unchecked': [
    'floorCents',
    'name',
    'fromCycle',
    'toCycle',
    'count',
    'through',
    'unchecked',
  ],
  'money.basis_name': ['term'],
  'money.basis_own_statement': ['quote', 'site', 'readOn'],
  'money.basis_connected_org': ['organization', 'quote', 'site', 'readOn'],
  'money.limits_topic': [],
  ...ADDED_RECORD_VALUES,
  ...ADDED_FUNDING_VALUES,
  ...DEPTH_RECORD_VALUES,
  ...DEPTH_FUNDING_VALUES,
  ...GIFT_FUNDING_VALUES,
  ...JOINED_FUNDING_VALUES,
  ...OWN_FUNDING_VALUES,
};

const VOTE_KEYS = ['x', 'k', 'j', 'recorded', 'outcome', 'effect', 'reverse', 'phrase', 'issues'];

describe('the template ids', () => {
  it('every funding id is listed once', () => {
    expect(FUNDING_TEMPLATE_IDS).toHaveLength(152);
    expect(new Set(FUNDING_TEMPLATE_IDS).size).toBe(152);
    expect(FUNDING_TEMPLATE_IDS.slice(73, 91)).toEqual(Object.keys(ADDED_FUNDING_VALUES));
    expect(FUNDING_TEMPLATE_IDS.slice(91, 104)).toEqual(Object.keys(DEPTH_FUNDING_VALUES));
    expect(FUNDING_TEMPLATE_IDS.slice(104, 139)).toEqual(Object.keys(GIFT_FUNDING_VALUES));
    expect(FUNDING_TEMPLATE_IDS.slice(139)).toEqual([
      ...Object.keys(JOINED_FUNDING_VALUES),
      ...Object.keys(OWN_FUNDING_VALUES),
    ]);
    for (const id of FUNDING_TEMPLATE_IDS) {
      expect(id.startsWith('money.'), id).toBe(true);
    }
  });

  it('every record id is listed once', () => {
    expect(RECORD_TEMPLATE_IDS).toHaveLength(67);
    expect(new Set(RECORD_TEMPLATE_IDS).size).toBe(67);
    for (const id of RECORD_TEMPLATE_IDS) {
      expect(id.startsWith('record.'), id).toBe(true);
    }
  });

  it('record ids keep their order', () => {
    expect(RECORD_TEMPLATE_IDS.slice(0, 19)).toEqual(FIRST_RECORD_IDS);
    expect(RECORD_TEMPLATE_IDS.slice(19, 21)).toEqual([
      'record.label_changed',
      'record.correction_in_force',
    ]);
    expect(RECORD_TEMPLATE_IDS.slice(21, 41)).toEqual(APPENDED_RECORD_IDS);
    expect(RECORD_TEMPLATE_IDS.slice(41, 45)).toEqual(Object.keys(ADDED_RECORD_VALUES));
    expect(RECORD_TEMPLATE_IDS.slice(45)).toEqual(Object.keys(DEPTH_RECORD_VALUES));
  });

  it('every id marked 15 is listed', () => {
    expect(MARKED_RECORD_IDS).toHaveLength(39);
    const ids: readonly string[] = RECORD_TEMPLATE_IDS;
    for (const id of MARKED_RECORD_IDS) {
      expect(ids, id).toContain(id);
    }
  });

  it('every listed id has its values', () => {
    const ids = [...FUNDING_TEMPLATE_IDS, ...RECORD_TEMPLATE_IDS];
    expect(ids).toHaveLength(219);
    expect(Object.keys(TEMPLATE_VALUES).sort()).toEqual([...ids].sort());
    expect(TEMPLATE_VALUES).toEqual(EXPECTED_VALUES);
    expect(TEMPLATE_VALUES['record.too_few']).toEqual([]);
  });

  it("a topic line's window travels as cycles", () => {
    expect(TEMPLATE_VALUES['money.pointer']).toEqual(['name', 'fromCycle', 'toCycle', 'names']);
    for (const keys of Object.values(TEMPLATE_VALUES)) {
      expect(keys).not.toContain('window');
    }
  });

  it('no record template carries an amount', () => {
    for (const id of RECORD_TEMPLATE_IDS) {
      for (const key of TEMPLATE_VALUES[id]) {
        expect(key.endsWith('Cents'), `${id} ${key}`).toBe(false);
      }
    }
  });

  it('no funding template carries a vote', () => {
    for (const id of FUNDING_TEMPLATE_IDS) {
      for (const key of TEMPLATE_VALUES[id]) {
        expect(VOTE_KEYS, `${id} ${key}`).not.toContain(key);
      }
    }
  });

  it('the earlier office, local, Form 3L, state, platform, totals check and own spending ids carry their values', () => {
    const added = { ...ADDED_RECORD_VALUES, ...ADDED_FUNDING_VALUES };
    expect(Object.keys(added)).toHaveLength(22);
    const values: Readonly<Record<string, readonly string[]>> = TEMPLATE_VALUES;
    for (const [id, keys] of Object.entries(added)) {
      expect(values[id], id).toEqual(keys);
    }
    // INV-77: the tallies of a unanimous item are counts of votes, not money.
    expect(TEMPLATE_VALUES['record.approved_unanimous'].some((key) => key.endsWith('Cents'))).toBe(
      false,
    );
  });

  it('the depth ids carry no amount on a record line and no vote on a money line', () => {
    for (const id of Object.keys(DEPTH_RECORD_VALUES)) {
      expect(id.startsWith('record.'), id).toBe(true);
    }
    // D-414 rule 6: a payee and a lobbying line name an organisation; a person is a value only as
    // the official the line is about, and a spending line's people are one amount.
    expect(TEMPLATE_VALUES['money.spend_people']).toEqual(['amountCents']);
    expect(TEMPLATE_VALUES['money.sources_individuals']).toEqual(['amountCents']);
    for (const id of Object.keys(DEPTH_FUNDING_VALUES)) {
      expect(TEMPLATE_VALUES[id as keyof typeof TEMPLATE_VALUES]).not.toContain('lobbyist');
      expect(TEMPLATE_VALUES[id as keyof typeof TEMPLATE_VALUES]).not.toContain('donor');
    }
  });

  it('nested phrases travel as codes', () => {
    const ieSupport = TEMPLATE_VALUES['money.ie_support'];
    expect(ieSupport).toEqual(expect.arrayContaining(['fecKind', 'election', 'year']));
    expect(ieSupport.some((key) => key.endsWith('Phrase'))).toBe(false);
    expect(TEMPLATE_VALUES['money.type_breakdown_row']).toContain('kind');
    for (const [id, keys] of Object.entries(TEMPLATE_VALUES)) {
      expect(
        keys.filter(
          (key) => key.endsWith('Phrase') && key !== 'oldRubricPhrase' && key !== 'newRubricPhrase',
        ),
        id,
      ).toEqual([]);
    }
  });
});

describe('line', () => {
  it('line refuses a missing or extra value', () => {
    expect(() => line('money.direct', { committee: 'A' })).toThrow(RangeError);
    expect(() =>
      line('money.direct', {
        committee: 'A',
        amountCents: 100000,
        recipientCommittee: 'B',
        cycle: 2026,
        extra: 1,
      }),
    ).toThrow(RangeError);
    expect(() =>
      line('money.direct', { committee: 'A', amountCents: 100000, recipient: 'B', cycle: 2026 }),
    ).toThrow(RangeError);
    expect(
      line('money.direct', {
        committee: 'A',
        amountCents: 100000,
        recipientCommittee: 'B',
        cycle: 2026,
      }),
    ).toEqual({
      template: 'money.direct',
      values: { committee: 'A', amountCents: 100000, recipientCommittee: 'B', cycle: 2026 },
    });
  });

  it('line refuses a state row without its count', () => {
    expect(() => line('money.state_row', { entity: 'Fixture Org', amountCents: 100000 })).toThrow(
      RangeError,
    );
    expect(
      line('money.state_row', { entity: 'Fixture Org', amountCents: 100000, count: 3 }),
    ).toEqual({
      template: 'money.state_row',
      values: { entity: 'Fixture Org', amountCents: 100000, count: 3 },
    });
  });

  it('a prior office line takes its six values', () => {
    const values = {
      office: 'state senator',
      fromYear: 2019,
      toYear: 2024,
      x: 6,
      count: 7,
      phrase: 'expand fixture housing',
    };
    expect(line('record.prior_office', values)).toEqual({
      template: 'record.prior_office',
      values,
    });
    const five = { office: 'state senator', fromYear: 2019, toYear: 2024, x: 6, count: 7 };
    expect(() => line('record.prior_office', five)).toThrow(RangeError);
  });

  it('one of the first nineteen record ids builds a line', () => {
    expect(line('record.effect', { phrase: 'cut taxes' })).toEqual({
      template: 'record.effect',
      values: { phrase: 'cut taxes' },
    });
    expect(line('record.too_few', {})).toEqual({ template: 'record.too_few', values: {} });
    expect(() => line('record.side_line', { k: 1 })).toThrow(RangeError);
  });
});
