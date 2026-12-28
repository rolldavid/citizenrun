export const funding = {
  money: {
    raised: "{{name}}'s campaign reported raising {{totalCents, money}} in {{cycle, cycle}}.",
    raised_campaigns:
      "{{name}}'s campaigns together reported raising {{totalCents, money}} in {{cycle, cycle}}.",
    direct:
      '{{committee}} gave {{amountCents, money}} to {{recipientCommittee}} in {{cycle, cycle}}, net of refunds and voided contributions.',
    limit_multicandidate:
      '{{committee}} is registered as a multicandidate committee, which may give a candidate {{limitCents, money}} per election.',
    limit_other:
      '{{committee}} is not a multicandidate committee, and may give a candidate {{limitCents, money}} per election.',
    earmarked_one:
      "Individuals gave {{amountCents, money}} to {{recipientCommittee}} in {{count, number}} contribution earmarked for it through {{committee}}, {{cycle, cycle}}. {{committee}} passed them on. Federal rules count each one as the individual's contribution, not {{committee}}'s (11 CFR 110.6). Shown as passed on: refunds the campaign later made to individuals are not subtracted.",
    earmarked_other:
      "Individuals gave {{amountCents, money}} to {{recipientCommittee}} in {{count, number}} contributions earmarked for it through {{committee}}, {{cycle, cycle}}. {{committee}} passed them on. Federal rules count each one as the individual's contribution, not {{committee}}'s (11 CFR 110.6). Shown as passed on: refunds the campaign later made to individuals are not subtracted.",
    earmarked_no_count:
      "Individuals gave {{amountCents, money}} to {{recipientCommittee}} earmarked for it through {{committee}}, {{cycle, cycle}}. {{committee}} passed them on. Federal rules count each one as the individual's contribution, not {{committee}}'s (11 CFR 110.6). Shown as passed on: refunds the campaign later made to individuals are not subtracted.",
    earmarked_small:
      'Individuals gave to {{recipientCommittee}} in fewer than 5 contributions earmarked through {{committee}}, {{cycle, cycle}}. The amount is not shown for a group this small.',
    earmarked_withheld:
      'Individuals gave to {{recipientCommittee}} in contributions earmarked through {{committee}}, {{cycle, cycle}}. The amount is not shown: it could give away what only a few people gave.',
    earmark_median_house:
      'Among {{cycle, cycle}} campaigns for the House that received {{floorCents, money}} or more in contributions earmarked through {{committee}}, the median was {{medianCents, money}}.',
    earmark_median_senate_year:
      'Among {{cycle, cycle}} campaigns for the {{year}} Senate elections that received {{floorCents, money}} or more in contributions earmarked through {{committee}}, the median was {{medianCents, money}}.',
    earmark_median_senate_later:
      'Among {{cycle, cycle}} campaigns for a later Senate election that received {{floorCents, money}} or more in contributions earmarked through {{committee}}, the median was {{medianCents, money}}.',
    others_heading:
      "Spending by others, for or against {{name}}. Not received by {{name}}'s campaign.",
    ie_support:
      '{{committee}}, {{fecKindPhrase}}, reported spending {{amountCents, money}} supporting {{name}} {{electionPhrase}}. Independent spending is not a contribution to any candidate.',
    ie_oppose:
      '{{committee}}, {{fecKindPhrase}}, reported spending {{amountCents, money}} opposing {{name}} {{electionPhrase}}. Independent spending is not a contribution to any candidate.',
    ie_partial:
      "From {{committee}}'s notices and the reports the FEC has itemized so far. Its latest reports are not itemized yet, so this may change.",
    ie_context_one:
      '{{committee}} reported {{totalCents, money}} of independent spending in {{cycle, cycle}} through {{through, date}}, for or against 1 federal candidate.',
    ie_context_other:
      '{{committee}} reported {{totalCents, money}} of independent spending in {{cycle, cycle}} through {{through, date}}, for or against {{count, number}} federal candidates.',
    ie_context_partial_one:
      '{{committee}} reported {{totalCents, money}} of independent spending in {{cycle, cycle}} through {{through, date}}, for or against {{count, number}} federal candidate, plus {{noticesCents, money}} in 24- and 48-hour notices since {{noticesSince, date}}.',
    ie_context_partial_other:
      '{{committee}} reported {{totalCents, money}} of independent spending in {{cycle, cycle}} through {{through, date}}, for or against {{count, number}} federal candidates, plus {{noticesCents, money}} in 24- and 48-hour notices since {{noticesSince, date}}.',
    comm_cost_support:
      '{{organization}} reported spending {{amountCents, money}} on communications to its own members supporting {{name}}, {{electionYearPhrase}} (FEC Form 7).',
    comm_cost_oppose:
      '{{organization}} reported spending {{amountCents, money}} on communications to its own members opposing {{name}}, {{electionYearPhrase}} (FEC Form 7).',
    ec: "{{organization}} reported {{amountCents, money}} for electioneering communications that name {{name}}, {{year}}: the FEC's calculated share for {{name}}. The report does not say for or against (FEC Form 9).",
    via_jfc:
      '{{committee}} gave to {{jfc}}; {{recipientCommittee}} reported {{amountCents, money}} of it as its share, {{cycle, cycle}}.',
    jfc_heading:
      'Joint fundraising committees {{name}} takes part in. Their money is shared among their participants.',
    jfc_transfer:
      "{{jfc}}, a joint fundraising committee {{name}} takes part in, transferred {{amountCents, money}} to {{recipientCommittee}} in {{cycle, cycle}}. The money came from the joint committee's own donors.",
    jfc_line:
      '{{jfc}} received {{amountCents, money}} in contributions earmarked through {{committee}}, {{cycle, cycle}}. Its money is shared among its participants.',
    leadership_heading:
      "Money given to {{name}}'s leadership PAC, which is separate from the campaign.",
    leadership:
      "{{committee}} gave {{amountCents, money}} to {{leadershipPac}}, {{name}}'s leadership PAC, in {{cycle, cycle}}.",
    under_direct:
      '{{committee}} gave under {{floorCents, money}} to {{recipientCommittee}} in {{cycle, cycle}}.',
    under_earmarked:
      'Individuals gave under {{floorCents, money}} to {{recipientCommittee}} earmarked through {{committee}}, {{cycle, cycle}}.',
    refunded_by_recipient:
      '{{recipientCommittee}} reported refunding {{amountCents, money}} to {{committee}} in {{cycle, cycle}}.',
    refunded_by_giver:
      '{{committee}} reported receiving a refund of {{amountCents, money}} from {{recipientCommittee}} in {{cycle, cycle}}.',
    voided:
      '{{committee}} reported voiding {{amountCents, money}} of contributions it made to {{recipientCommittee}} in an earlier period.',
    filer_asof_complete:
      'The FEC has itemized all {{sCents, money}} that {{committee}} reported giving in {{cycle, cycle}} through {{through, date}}.',
    filer_asof_lagging:
      'The FEC has itemized {{oCents, money}} of the {{sCents, money}} that {{committee}} has reported giving in {{cycle, cycle}} through {{through, date}}. Contributions in its later reports are not listed here yet.',
    filer_asof_over_itemised:
      "The FEC's itemized rows for {{committee}} in {{cycle, cycle}} ({{oCents, money}}) exceed the total it reported on this line ({{sCents, money}}). We have not found why.",
    funded:
      '{{committee}} reported receiving {{amountCents, money}} from {{funder}} in {{cycle, cycle}}, {{shareBp, percent}} of its receipts.',
    funded_amount:
      '{{committee}} reported receiving {{amountCents, money}} from {{funder}} in {{cycle, cycle}}.',
    receipts_mix:
      '{{committee}} reported {{receiptsCents, money}} in receipts in {{cycle, cycle}}: {{individualsBp, percent}} from individuals, {{organizationsBp, percent}} from organizations and committees.',
    receipts_mix_small:
      '{{committee}} reported receipts from organizations and committees and from fewer than five individuals.',
    affiliated: '{{a}} and {{b}} report transfers between affiliated committees (FEC).',
    own_words:
      "{{organization}} describes {{committee}} as '{{quote}}' ({{site}}, read {{readOn, date}}).",
    not_shown_one:
      "1 committee's rows are not shown: our reading of its filings did not match the total it reported.",
    not_shown_other:
      "{{count, number}} committees' rows are not shown: our reading of their filings did not match the totals they reported.",
    not_shown_item:
      "Our sum of {{committee}}'s itemized contributions differs from the total it reported to the FEC by {{differenceBp, percent}}. We have not found why, so its rows are not shown.",
    not_shown_item_no_total:
      "Our sum of {{committee}}'s itemized contributions differs from the total it reported to the FEC, which was zero or not reported. We have not found why, so its rows are not shown.",
    no_link:
      "No campaign committee is linked to {{name}} in FEC records for {{cycle, cycle}}, so this can't be checked.",
    race_pending: 'Funding for the candidates in this race is not matched yet.',
    window_gap: 'Money from {{cycle, cycle}}, when this seat was last elected, is not loaded yet.',
    not_covered: 'Funding for this office is not covered yet.',
    limits:
      'This list shows who gave, passed on or spent. Committees often give to people who already share their views. It does not show why anyone voted as they did.',
    no_committee_money: 'No committee money in {{cycle, cycle}}.',
    ie_none:
      "No independent spending naming {{name}} appears in the FEC's processed data or its 24- and 48-hour notices through {{through, date}}. Reports the FEC has not yet processed are not included.",
    ie_unchecked: 'Spending by others for this period could not be checked yet.',
    so_far: '{{cycle, cycle}} so far',
    no_registration:
      'No FEC registration found. A candidate who has raised or spent {{thresholdCents, money}} or less need not register.',
    office_pointer: 'Funding on record for {{cycle, cycle}}. See funding.',
    office_pointer_no_period: 'Funding on record. See funding.',
    under_review: 'Under review',
    type_breakdown:
      "Of this, {{committeeCents, money}} came from committees in {{cycle, cycle}}. By the FEC's committee types, in rows the FEC has itemized:",
    type_breakdown_row: '{{kindPhrase}}: {{amountCents, money}}',
    registrant_total:
      'Committees registered with the FEC as lobbyist or registrant committees gave {{amountCents, money}} to the campaign in {{cycle, cycle}}, in rows the FEC has itemized.',
    individuals_total:
      'Individuals gave {{itemizedCents, money}} in itemized contributions and {{unitemizedCents, money}} in unitemized contributions in {{cycle, cycle}}, as the campaign reported them.',
    individuals_itemized:
      'Individuals gave {{itemizedCents, money}} in itemized contributions in {{cycle, cycle}}, as the campaign reported them.',
    seat_window: "This seat's next election is in {{nextElectionYear}}.",
    link_report:
      "{{committee}}'s {{report}}, {{coverageFrom, date}} to {{coverageThrough, date}}, on the FEC's site. Its Schedule B lists every contribution the committee made, and every earmarked contribution it passed on, in that period, not only these.",
    link_report_receipts:
      "{{committee}}'s {{report}}, {{coverageFrom, date}} to {{coverageThrough, date}}, on the FEC's site. Its Schedule A lists every receipt the committee reported in that period, not only these.",
    link_disbursements:
      "All of {{committee}}'s itemized disbursements for {{cycle, cycle}} on fec.gov. The table can't be opened on one recipient, and may not yet include reports filed after {{date, date}}.",
    link_spending: "{{committee}}'s reported spending naming {{name}} on fec.gov.",
    link_form7: "{{organization}}'s Form 7 on the FEC's site.",
    link_form9: "{{organization}}'s Form 9 on the FEC's site.",
    link_committee: '{{committee}} on fec.gov.',
    pointer:
      "Committees on this topic's list that gave to {{name}}'s campaign, or passed on individuals' earmarked contributions to it, in {{window}}: {{names}}. Amounts and filings are in Funding.",
    pointer_none_one:
      "No committee on this topic's list gave {{floorCents, money}} or more to {{name}}'s campaign, or passed on {{floorCents, money}} or more in earmarked contributions to it, in {{window}}. Read from 1 committee's reports through {{through, date}}. See the list.",
    pointer_none_other:
      "No committee on this topic's list gave {{floorCents, money}} or more to {{name}}'s campaign, or passed on {{floorCents, money}} or more in earmarked contributions to it, in {{window}}. Read from {{count, number}} committees' reports through {{through, date}}. See the list.",
    pointer_none_unchecked_one:
      "No committee on this topic's list gave {{floorCents, money}} or more to {{name}}'s campaign, or passed on {{floorCents, money}} or more in earmarked contributions to it, in {{window}}. Read from {{count, number}} committee's reports through {{through, date}}. {{unchecked, number}} could not be checked. See the list.",
    pointer_none_unchecked_other:
      "No committee on this topic's list gave {{floorCents, money}} or more to {{name}}'s campaign, or passed on {{floorCents, money}} or more in earmarked contributions to it, in {{window}}. Read from {{count, number}} committees' reports through {{through, date}}. {{unchecked, number}} could not be checked. See the list.",
    basis_name: "On this topic's list because its name includes '{{term}}'.",
    basis_own_statement:
      "On this topic's list because its own description says: '{{quote}}' ({{site}}, read {{readOn, date}}).",
    basis_connected_org:
      "On this topic's list because its FEC registration names {{organization}} as its connected organization, whose own description says: '{{quote}}' ({{site}}, read {{readOn, date}}).",
    limits_topic:
      'This line names committees that gave or passed on money. Committees often give to people who already share their views. It does not show why anyone voted as they did.',
    bundled:
      '{{recipientCommittee}} reported that {{committee}} forwarded, or was credited with, {{amountCents, money}} in contributions to it, {{periodFrom, date}} to {{periodTo, date}} (FEC Form 3L). Amounts of {{thresholdCents, money}} or less in a period are not reported.',
    bundled_people_one:
      '{{recipientCommittee}} reported {{amountCents, money}} bundled by {{count, number}} registered lobbyist, {{periodFrom, date}} to {{periodTo, date}} (FEC Form 3L).',
    bundled_people_other:
      '{{recipientCommittee}} reported {{amountCents, money}} bundled by {{count, number}} registered lobbyists, {{periodFrom, date}} to {{periodTo, date}} (FEC Form 3L).',
    bundled_people_small:
      '{{recipientCommittee}} reported contributions bundled by fewer than 5 registered lobbyists, {{periodFrom, date}} to {{periodTo, date}} (FEC Form 3L).',
    state_summary:
      "From {{from, date}} to {{to, date}}, {{name}}'s campaign reported {{totalCents, money}} in contributions to {{agency}}: {{orgBp, percent}} from organizations, {{partyBp, percent}} from party and caucus committees and {{individualsBp, percent}} from individuals, by the categories the campaign filed. Organizational contributors of {{floorCents, money}} or more, by reviewed donor name, in alphabetical order:",
    state_row_one: '{{entity}} {{amountCents, money}} (1 contribution)',
    state_row_other: '{{entity}} {{amountCents, money}} ({{count, number}} contributions)',
    state_ie_support:
      '{{entity}} reported spending {{amountCents, money}} supporting {{name}}, {{from, date}} to {{to, date}}. Independent spending is not a contribution to any candidate.',
    state_ie_oppose:
      '{{entity}} reported spending {{amountCents, money}} opposing {{name}}, {{from, date}} to {{to, date}}. Independent spending is not a contribution to any candidate.',
    state_ie_support_year:
      '{{entity}} reported spending {{amountCents, money}} supporting {{name}}, {{year}} election year. Independent spending is not a contribution to any candidate.',
    state_ie_oppose_year:
      '{{entity}} reported spending {{amountCents, money}} opposing {{name}}, {{year}} election year. Independent spending is not a contribution to any candidate.',
    link_form3l:
      'The Form 3L {{recipientCommittee}} filed for {{periodFrom, date}} to {{periodTo, date}}.',
    link_state_report: 'The report as filed with {{agency}}.',
    platform_total:
      "Donors' contributions passed on through {{platform}}, a payment platform, as the campaign reported them: {{amountCents, money}} in {{cycle, cycle}}.",
    platform_total_gifts:
      "Donors' contributions passed on through {{platform}}, a payment platform, as the campaign reported them: {{amountCents, money}} in {{giftCount, number}} gifts, {{averageCents, money}} on average, in {{cycle, cycle}}.",
    totals_conflict:
      "{{name}}'s campaign reports to {{agency}} list {{rowsCents, money}} in itemized contributions from {{from, date}} to {{to, date}}, while the same reports' summary pages state {{secondSourceCents, money}}. Both figures are shown as filed.",
    totals_conflict_small:
      "{{name}}'s campaign reports to {{agency}} list {{rowsCents, money}} in itemized contributions from {{from, date}} to {{to, date}}, while the same reports' summary pages state another total.",
    own_spending_heading:
      "What {{name}}'s campaign spent in {{cycle, cycle}}, as itemized in its reports: {{totalCents, money}}.",
    own_spending_line_one: '{{purposePhrase}}: {{cents, money}} in {{count, number}} payment.',
    own_spending_line_other: '{{purposePhrase}}: {{cents, money}} in {{count, number}} payments.',
    own_spending_line_mapped_one:
      '{{purposePhrase}}: {{cents, money}} in {{count, number}} payment, grouped by the purpose the campaign wrote.',
    own_spending_line_mapped_other:
      '{{purposePhrase}}: {{cents, money}} in {{count, number}} payments, grouped by the purpose the campaign wrote.',
    own_spending_joined_one:
      'Other purposes together: {{cents, money}} in {{count, number}} payment.',
    own_spending_joined_other:
      'Other purposes together: {{cents, money}} in {{count, number}} payments.',
    own_spending_not_itemised:
      "A further {{cents, money}} appears in the campaign's report summaries without itemized detail.",
    own_spending_conflict:
      'The itemized payments add up to {{totalCents, money}}, more than the {{secondSourceCents, money}} the report summaries state. Both figures are shown as filed.',
    link_own_spending: "See the payments on the filing agency's site",
    spend_purpose_total: '{{purposePhrase}}: {{amountCents, money}} in total.',
    spend_heading: 'How the campaign spent, as filed',
    spend_row: '{{payee}}: {{amountCents, money}} for {{purposePhrase}}, {{date, date}}.',
    spend_people: 'Payments to people: {{amountCents, money}}.',
    link_spend_report: 'The payments as filed',
    lobby_expense:
      '{{organization}} reported spending {{amountCents, money}} related to {{person}} in {{period}}.',
    lobby_expense_no_amount:
      '{{organization}} reported spending related to {{person}} in {{period}}.',
    lobby_employment: '{{organization}} reported employing {{person}} in {{period}}.',
    sources_classified: '{{classifiedBp, percent}} of itemized receipts could be classified.',
    sources_individuals: 'Named gifts to this committee: {{amountCents, money}}.',
    sources_committees: 'Contributions from committees: {{amountCents, money}}.',
    sources_individuals_campaign: 'Named gifts to the campaign: {{amountCents, money}}.',
    sources_two_sums:
      "The shares are of {{listedCents, money}} in named gifts, added up from the gifts the campaign's reports list. The campaign's own summary gives {{reportedCents, money}}.",
    sources_group: '{{group}}: {{shareBp, percent}}',
    sources_smaller: 'Smaller groups together: {{shareBp, percent}}',
    sources_unclassified: 'Not classified: {{shareBp, percent}}',
    sources_method: 'Grouped by employer and occupation; some with an AI model.',
    sources_committees_method:
      'Grouped by the kind of committee each one registered as; some by a person who checked it.',
    sources_few: 'Too few donors in any one industry to show this.',
    sources_no_count:
      'The reports do not say how many donors gave, so their industries are not shown.',
    own_money: "{{name}}'s own money in the campaign, as reported. A loan may be paid back later.",
    own_money_none: '{{name}} reported putting no money of their own into the campaign.',
    cash_on_hand: "{{name}}'s campaign had {{amountCents, money}} on {{asOf, date}}.",
    gifts_donors:
      'About {{donorCount, number}} donors gave {{giftCount, number}} itemized gifts, in reports through {{through, date}}.',
    gifts_average:
      'The average itemized gift was {{averageCents, money}}; the median was {{medianCents, money}}.',
    gifts_covered_over:
      'This covers itemized gifts, from donors who gave more than {{thresholdCents, money}}.',
    gifts_covered_all: 'This covers every reported gift from an individual.',
    gifts_covered_itemised: 'This covers itemized gifts from individuals.',
    small_donors: '{{amountCents, money}} came from donors who gave {{limitCents, money}} or less.',
    small_donors_share:
      '{{amountCents, money}} came from donors who gave {{limitCents, money}} or less, {{shareBp, share}} of the {{baseCents, money}} from individuals.',
    outside_ie_support:
      'Independent spending supporting {{name}} in {{cycle, cycle}}: {{amountCents, money}}.',
    outside_ie_oppose:
      'Independent spending opposing {{name}} in {{cycle, cycle}}: {{amountCents, money}}.',
    outside_comm_cost_support:
      "Organizations' communications to their own members supporting {{name}} in {{cycle, cycle}}: {{amountCents, money}}.",
    outside_comm_cost_oppose:
      "Organizations' communications to their own members opposing {{name}} in {{cycle, cycle}}: {{amountCents, money}}.",
    outside_ec:
      "Electioneering communications that name {{name}} in {{cycle, cycle}}: {{amountCents, money}}, the FEC's calculated share. The reports do not say for or against.",
    outside_state_support:
      'Independent spending supporting {{name}}, {{from, date}} to {{to, date}}: {{amountCents, money}}, from the spenders identified so far.',
    outside_state_oppose:
      'Independent spending opposing {{name}}, {{from, date}} to {{to, date}}: {{amountCents, money}}, from the spenders identified so far.',
    state_total:
      "From {{from, date}} to {{to, date}}, {{name}}'s campaign reported {{totalCents, money}} in itemized contributions to {{agency}}.",
    total_not_known: 'The total raised is not known yet.',
    no_report_exempt: 'The law asks for no report from this office.',
    no_report_declared: 'The campaign declared it would stay under {{thresholdCents, money}}.',
    no_report_none_listed: 'Filed its reports; none lists a contribution.',
    no_report_none_on_file:
      'None on file; the law asks for one only above {{thresholdCents, money}}.',
    race_outside_support:
      'Independent spending supporting the candidates in this race, {{year}} election year, in {{cycle, cycle}}: {{amountCents, money}}.',
    race_outside_oppose:
      'Independent spending opposing the candidates in this race, {{year}} election year, in {{cycle, cycle}}: {{amountCents, money}}.',
    race_outside_state_support:
      'Independent spending supporting the candidates in this race, {{year}} election year, {{from, date}} to {{to, date}}: {{amountCents, money}}, from the spenders identified so far.',
    race_outside_state_oppose:
      'Independent spending opposing the candidates in this race, {{year}} election year, {{from, date}} to {{to, date}}: {{amountCents, money}}, from the spenders identified so far.',
    outside_state_support_year:
      'Independent spending supporting {{name}}, {{year}} election year: {{amountCents, money}}, from the spenders identified so far.',
    outside_state_oppose_year:
      'Independent spending opposing {{name}}, {{year}} election year: {{amountCents, money}}, from the spenders identified so far.',
    race_outside_state_support_year:
      'Independent spending supporting the candidates in this race, {{year}} election year: {{amountCents, money}}, from the spenders identified so far.',
    race_outside_state_oppose_year:
      'Independent spending opposing the candidates in this race, {{year}} election year: {{amountCents, money}}, from the spenders identified so far.',
    race_outside_counted:
      'Counted for {{counted, number}} of {{listed, number}} candidates in this race, {{year}} election year. The rest are not known yet.',
    race_outside_counted_review:
      'Counted in full for {{counted, number}} of {{listed, number}} candidates in this race, {{year}} election year. At least one entry about the others is under review.',
    race_outside_none:
      "No independent spending naming {{name}} as a candidate for this office appears in the FEC's processed data or its 24- and 48-hour notices through {{through, date}}. Reports the FEC has not yet processed are not included.",
  },
  purpose: {
    administrative: 'Staff, salaries and overhead',
    travel: 'Travel',
    fundraising: 'Fundraising',
    advertising: 'Advertising',
    polling: 'Polling',
    materials: 'Campaign materials',
    events: 'Campaign events',
    transfers: 'Transfers to other committees',
    loan_repayments: 'Loan repayments',
    refunds: 'Refunds of contributions',
    contributions: 'Contributions to other campaigns and committees',
    donations: 'Donations',
    not_categorised: 'Payments with no category',
  },
  fecKind: {
    O: 'a super PAC',
    V: 'a hybrid PAC',
    W: 'a hybrid PAC',
    N: 'a PAC',
    Q: 'a PAC',
    I: 'a person or group that is not a political committee',
    X: 'a party committee',
    Y: 'a party committee',
    Z: 'a party committee',
    C: 'an organization reporting communication costs',
    E: 'an electioneering communications filer',
    H: 'a candidate committee',
    S: 'a candidate committee',
    P: 'a candidate committee',
    U: 'a single-candidate independent expenditure committee',
    D: 'a delegate committee',
    other: 'a committee',
  },
  committeeKind: {
    party: 'party committees',
    pac_corporation: 'corporate PACs',
    pac_labor: 'labor PACs',
    pac_membership: 'membership-organization PACs',
    pac_trade: 'trade-association PACs',
    pac_cooperative: 'cooperative PACs',
    pac_corporation_without_stock: 'PACs of corporations without stock',
    pac_other: 'other PACs',
    leadership_pac: 'leadership PACs',
    candidate_committee: "other candidates' committees",
    other_committee: 'other committees',
  },
  electionIn: {
    primary: 'in the {{year}} primary',
    general: 'in the {{year}} general election',
    runoff: 'in the {{year}} runoff',
    special: 'in the {{year}} special election',
    convention: 'at the {{year}} convention',
    other: 'in a {{year}} election',
  },
  electionYear: {
    primary: '{{year}} primary',
    general: '{{year}} general election',
    runoff: '{{year}} runoff',
    special: '{{year}} special election',
    convention: '{{year}} convention',
    other: '{{year}} election',
  },
  windowOne: '{{cycle}}',
  windowRange: '{{from}} to {{to}}',
  publicPage: {
    committeeTitle: '{{name}}: Committee | {{appName}}',
    committeeDescription: 'Committee',
    committeeFacts: '{{name}} reported {{amount}} in receipts for {{cycle, cycle}}.',
  },
  ui: {
    section: { title: 'Funding', method: 'How this is counted' },
    screen: { title: 'Funding' },
    lead: {
      raised: 'Raised, {{cycle}}',
      contributions: 'Contributions reported',
      contributionsIn: 'Contributions reported, {{period}}',
      fromCommittees: 'From committees',
      namedGifts: 'Named gifts',
      ofTotal: '{{percent}} of the total',
      donors_one: '{{count, number}} donor',
      donors_other: '{{count, number}} donors',
      largestFirst: 'Committees, largest first',
    },
    group: {
      campaign: "Committees' own contributions to the campaign",
      earmarked: "Individuals' contributions earmarked through a committee",
      bundled: 'Reported on FEC Form 3L',
      state: 'Organizations, as filed with the state',
      spending: 'How the campaign spent',
      lobbying: 'Reported by lobbyists',
      lobbyingIn: 'Reported by lobbyists to {{state}}',
    },
    sources: {
      title: 'Where the money comes from',
      method: 'How donors are grouped',
      group: 'Group',
      share: 'Share',
      committeesOpen: 'See which kinds of committees gave',
      committeesClose: 'Hide which kinds of committees gave',
      committeesTitle: 'The committees that gave',
      basisOpen: 'See what these are shares of',
      basisClose: 'Hide what these are shares of',
    },
    campaign: {
      spent: 'Spent, itemized',
      through: 'Through {{date}}',
      cash: 'Cash on hand',
      on: 'On {{date}}',
      cashSource: 'Source of the cash on hand: {{host}}',
      purposesOpen: 'See what it was spent on',
      purposesClose: 'Hide what it was spent on',
      purpose: 'Purpose',
      payments_one: '{{count, number}} payment',
      payments_other: '{{count, number}} payments',
      joined: 'Other purposes together',
      fromWords: 'Payments filed with no category are grouped by the purpose the campaign wrote.',
      link: '{{label}}: {{host}}',
      given: 'Own gifts',
      lent: 'Own loans',
    },
    glance: {
      spent: 'Spent',
      owes: 'The campaign owes {{amount}}.',
      owesTogether: 'The campaigns together owe {{amount}}.',
      notKnown: 'Spending and cash on hand are not known yet.',
      spendingNotKnown: 'Spending is not known yet.',
      // Where one person has several campaigns in the period, under their one sum.
      together_one: '{{count}} campaign',
      together_other: '{{count}} campaigns together',
      accountsTogether_one: '{{count}} campaign account',
      accountsTogether_other: '{{count}} campaign accounts together',
      movedBetween: 'Money moved from one to another may be counted twice.',
      day: 'From reports through {{date}}',
      open: 'What is behind these amounts',
      close: 'Hide what is behind these amounts',
      from: 'Where it came from',
      own: 'Own money',
      owesHead: 'Owes',
      committees: 'Committees',
      ofTotal: '{{share}} of the total',
      homeState: 'From their state',
      homeDistrict: 'From their district',
      ofNamed: "Of the named gifts with the giver's state on file",
      ofNamedUnsure:
        "Of the named gifts with the giver's state on file; the district is not known for {{share}}",
      given: 'Gifts',
      lent: 'Loans',
      repaid: 'Loans paid back',
      debts: 'Debts',
      begins: 'The amounts begin on {{date}}.',
    },
    raceMoney: {
      title: 'Campaign money',
      note: 'Raised in {{period}}, in reports through {{date}}',
      noteNoDay: 'Raised in {{period}}',
      noteContributions: 'Contributions reported, {{period}}, in reports through {{date}}',
      amount: '${{amount}}',
      holder: 'Holds the seat',
      holderOfSeveral: 'Holds a seat',
      // Someone who is still on the list of candidates.
      gone: 'No longer running',
      day: 'Only through {{date}}',
      noDay: 'The day of the report is not known',
      otherPeriod: 'In {{period}}, through {{date}}',
      otherPeriodNoDay: 'In {{period}}; the day of the report is not known',
      spent: 'Spent {{amount}}',
      cash: 'Cash {{amount}}',
      zero: 'Reported no money raised or spent',
      zeroRaised: 'Reported no money raised',
      zeroContributions: 'Reported no contributions',
      unknown: 'Not known yet',
      otherRace: 'The reports on file are of another campaign',
      together_one: '{{count}} campaign: {{amount}}',
      together_other: '{{count}} campaigns together: {{amount}}',
      accountsTogether_one: '{{count}} campaign account: {{amount}}',
      accountsTogether_other: '{{count}} campaign accounts together: {{amount}}',
      raisedUnknown: 'Raised: not known yet',
      contributionsUnknown: 'Contributions: not known yet',
      raised: 'Raised',
      first: 'The first amount is what was raised',
      firstContributions: 'The first amount is the contributions reported',
      ofTotal: 'Of the total',
      smallDonors: 'Small donors',
      ofIndividuals: 'Of the money from individuals',
      othersUnknown: 'What was spent and what is left are not known yet.',
      spentUnknown: 'What was spent is not known yet.',
      notKnown: 'What the campaigns in this race raised is not known yet.',
      nothingKnown:
        'What the campaigns in this race raised, and what others spent on it, is not known yet.',
      unread_one: '1 more person in this race is not listed here.',
      unread_other: '{{count, number}} more people in this race are not listed here.',
      see: 'See funding',
      seeSaid: 'See funding of {{name}}',
    },
    seatMoney: {
      both: 'The last winner spent {{winner}}, the runner-up {{runnerUp}}',
      winner: 'The last winner spent {{winner}}',
      raised: 'The last winner raised {{winner}}',
      contributions: 'The last winner reported {{winner}} in contributions',
      plain: 'Campaign money in the last races for this seat',
      election: 'Election of {{date}}',
      runoff: 'Runoff election of {{date}}',
      special: 'Special election of {{date}}',
      winnerIs: 'Winner',
      runnerUpIs: 'Runner-up',
      spent: 'Spent',
      perVote: '{{amount}} spent for each vote',
      onlyRaised: 'Raised; the spending is not known yet',
      onlyContributions: 'Contributions; the spending is not known yet',
      margin: 'Won by',
      ofVotes: 'Of all votes',
      votes: 'Votes',
      tie: 'A tie',
      tied: 'Both received the same number',
    },
    agrees: "The reports' summary pages agree with this total: {{host}}",
    source: 'Source: {{host}}',
    whereCovered: 'Where campaign money is covered',
    lobbyingTo: 'Reported to {{state}}.',
    district: 'the District of Columbia',
    washington: 'Washington State',
    gifts: {
      smallDonors: 'From small donors',
      ofIndividuals: '{{share}} of the money from individuals',
      count: 'Itemized gifts',
      average: 'Average gift',
      median: 'Median gift',
      rule: 'The rule on naming donors: {{host}}',
    },
    outside: {
      title: 'Outside spending',
      note: 'Others spent this. The campaign did not receive it, and it is not part of the money raised.',
      for: 'For',
      against: 'Against',
      noSide: 'Side not stated',
      independent: 'Independent spending',
      independentSoFar: 'Independent spending, from the spenders identified so far',
      members: "Organizations' messages to their own members",
      naming: "Electioneering communications, the FEC's calculated share",
      period: '{{kind}} ({{period}})',
      year: '{{year}} election year',
      span: '{{from}} to {{to}}',
      said: '{{kind}}. {{side}}: {{amount}}.',
      sideSaid: '{{kind}}. {{side}}: {{words}}.',
      noneFor: 'No spending for this person is listed',
      noneAgainst: 'No spending against this person is listed',
      who: 'Who spent it',
    },
    history: {
      title: 'Every campaign on record',
      noteSmall:
        'A small donor is someone who gave {{limit}} or less in total. The share is of the money from individuals.',
      noteAverage: "Each average is of the campaign's itemized gifts.",
      noteOutside: 'Outside spending is spent by others, not received by the campaign.',
      byOthers: 'Spent by others, not received by the campaign',
      shownAbove: 'Shown above',
      link: 'Every campaign on record ({{total, number}})',
      heading: '{{period}} · {{place}}',
      raised: 'Raised, as the campaign reported it',
      raisedThrough: 'Raised, in reports through {{date}}',
      contributions: 'Contributions reported',
      conflict: "The reports' own summary pages state another total.",
      smallDonors: 'Small donors',
      smallDonorsSaid: 'Small donors: {{amount}}, {{share}} of the money from individuals.',
      gifts: 'Itemized gifts',
      average: 'Average gift',
      said: '{{label}}: {{value}}.',
      showAll_one: 'Show the 1 campaign',
      showAll_other: 'Show all {{count, number}} campaigns',
    },
    race: {
      note: 'What others spent for or against the people in this race. Their campaigns did not receive it.',
      total: 'Independent spending in the race',
      totalSoFar: 'Independent spending in the race, from the spenders identified so far',
      countedAll_one: 'Counted for the 1 candidate in this race, {{year}} election year.',
      countedAll_other:
        'Counted for all {{count, number}} candidates in this race, {{year}} election year.',
      noneFor: 'No spending for the people counted is listed',
      noneAgainst: 'No spending against the people counted is listed',
      countedEveryone_one: 'Counted for the 1 candidate in this race.',
      countedEveryone_other: 'Counted for all {{count, number}} candidates in this race.',
      listDiffers_one:
        'This covers 1 person. The list above counts a person once for each election they are in, so its number can differ.',
      listDiffers_other:
        'This covers {{count, number}} people. The list above counts a person once for each election they are in, so its number can differ.',
      showAll_one: 'Show the 1 person',
      showAll_other: 'Show all {{count, number}} people',
      short_one:
        '1 of {{listed, number}} people is listed here. A person left out may still have outside spending.',
      short_other:
        '{{count, number}} of {{listed, number}} people are listed here. A person left out may still have outside spending.',
      othersNone_one: 'No independent spending appears for the 1 other person so far.',
      othersNone_other: 'No independent spending appears for the other {{count, number}} so far.',
      unknown: 'Not known yet: {{names}}.',
      notKnown: 'Outside spending in this race is not known yet.',
      unnamed_one: '1 more person in this race is not known yet.',
      unnamed_other: '{{count, number}} more people in this race are not known yet.',
    },
    level: { federal: 'Federal', state: 'State', local: 'Local' },
    bars: {
      committees: 'Bars compare each committee with the largest.',
      amounts: 'Bars compare each amount with the largest.',
    },
    period: { soFar: '{{period}} so far' },
    pointer: { see: 'See funding', said: 'See funding of {{name}}' },
    showAll_one: 'Show the 1 row',
    showAll_other: 'Show all {{count, number}} rows',
    showMore: 'Show more',
    showMoreOf: 'Show more: {{list}}',
    showFewer: 'Show fewer',
    receipt: {
      through: 'Filings · reports through {{date}}',
      plain: 'Filings',
      open: '{{label}}, for this row',
    },
    detail: {
      asFiled: 'Name as filed: {{name}}',
      through: 'Built from reports through {{date, date}}.',
      committee: 'About this committee',
    },
    newerLines: 'Some lines need a newer version of the app.',
    notFound: { title: 'That page is not available.' },
    topicRows: 'Rows of the committees named on the topic line.',
    topicLine: { unchecked: 'Could not be checked yet' },
    scope: { federal: 'Federal', system: 'Filed with {{system}}' },
    state: {
      seeAll: 'See all on the state site',
      matchedByName: 'Matched to this person by name, office and district.',
      asFiled: 'Totals for this state are shown as filed.',
    },
    committee: {
      title: 'Committee',
      asFiled: 'As filed: {{name}}',
      kind: 'Registration',
      facts: 'Reported facts',
      totals: 'Reported totals',
      transfers: 'Transfers to other committees',
      status: 'Filing status',
      registrant: 'Lobbying registration',
      changes: 'Changes',
      reportedCaption: 'As the committee reported',
      shownCaption: 'Rows shown here',
      reachCaption: 'Current officeholders with a row of {{floorCents, money}} or more',
      reachNote: 'Counts of officeholders, by chamber. No names are listed here.',
      notShown:
        'Its rows are not shown: our reading of its filings did not match the total it reported.',
      noChanges: 'No changes recorded.',
      topics: 'Topic lists',
      sources: 'Where money comes from',
      campaignOf:
        "This is a campaign committee of {{name}}. The whole campaign's money is shown together on their page.",
      campaignLink: "{{name}}'s funding",
      lobbying: 'State lobbying',
      lobbyingBy: 'As {{employer}} reported to {{state}}',
      lobbyingYear: 'Year',
      lobbyingPay: 'Pay to lobbyists',
      lobbyingExpenses: 'Expenses',
      lobbyingNotKnown: 'Not known yet',
      lobbyingConflict:
        '{{year}}: another list of the state gives {{amount}} for both together. Both figures are shown as filed.',
    },
    basis: { reviewed: 'Reviewed {{date, date}}' },
    field: {
      type: 'Type',
      designation: 'Designation',
      orgType: 'Organization type',
      multicandidate: 'Multicandidate committee',
      registrantCommittee: 'Lobbyist or registrant committee',
      connected: 'Connected organization',
      registrantName: 'Registrant',
      issueCodes: 'Issue codes it reported',
    },
    column: {
      period: 'Period',
      line23: 'Contributions to committees',
      through: 'Through',
      independent: 'Independent spending',
      kind: 'Kind',
      amount: 'Amount',
      rows: 'Rows',
      house: 'House',
      senate: 'Senate',
      to: 'To',
    },
    designation: {
      A: 'Authorized by a candidate',
      B: 'Lobbyist or registrant PAC',
      D: 'Leadership PAC',
      J: 'Joint fundraising committee',
      P: 'Principal campaign committee',
      U: 'Not authorized by a candidate',
      other: 'Other',
    },
    orgType: {
      C: 'Corporation',
      L: 'Labor organization',
      M: 'Membership organization',
      T: 'Trade association',
      V: 'Cooperative',
      W: 'Corporation without capital stock',
      other: 'Other',
    },
    connectedSource: {
      bulk_cm: "From the FEC's committee file",
      form1: 'From its Form 1',
      api: "From the FEC's API",
    },
    channel: {
      direct: "A committee's own contribution",
      earmarked_through: 'Earmarked through a committee',
      ie_support: 'Independent spending, supporting',
      ie_oppose: 'Independent spending, opposing',
      comm_cost_support: 'Communication costs, supporting',
      comm_cost_oppose: 'Communication costs, opposing',
      ec: 'Electioneering communications',
      via_jfc: 'Through a joint fundraising committee',
      jfc_transfer: 'Joint fundraising transfer',
      bundled_3l: 'Reported on Form 3L',
      state_direct: 'State contribution',
      state_ie: 'State independent spending',
    },
    status: {
      reconciled: "Read from its own filings. Every filing's rows equal its own summary line.",
      complete: "The FEC's itemized rows match the total it reported.",
      lagging: 'The FEC has not itemized all of the total it reported yet.',
      over_itemised:
        "The FEC's itemized rows exceed the total it reported on this line. We have not found why.",
      no_report: 'It has filed no report covering this period.',
      not_yet_due: 'Its first report for this period is not due yet.',
      unreconciled:
        'Our reading of its filings did not match the total it reported, so its rows are not shown.',
      held: 'Its rows are held until a check is finished.',
    },
    spendStatus: {
      reconciled:
        "Independent spending read from its own filings. Every filing's rows equal its own summary line.",
      complete: "The FEC's itemized spending rows match the total it reported.",
      lagging: 'The FEC has not itemized all of its reported spending yet.',
      over_itemised:
        "The FEC's itemized spending rows exceed the total it reported. We have not found why.",
      no_report: 'It has filed no spending report covering this period.',
      not_yet_due: 'Its first report for this period is not due yet.',
      unreconciled:
        'Our reading of its spending filings did not match the total it reported, so its rows are not shown.',
      held: 'Its spending rows are held until a check is finished.',
      partial: 'Shown from its notices and the reports the FEC has itemized so far.',
    },
  },
} as const;
