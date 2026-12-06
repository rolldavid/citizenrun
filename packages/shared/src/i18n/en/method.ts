export const method = {
  title: 'How we count',
  section: {
    money: 'What Funding shows',
    kinds: 'The kinds of row',
    numbers: 'The numbers',
    order: 'Order and comparison',
    pages: 'Which committees have a page',
    platforms: 'Payment platforms',
    status: "How complete each committee's rows are",
    notShown: 'Committees whose rows are not shown',
    cannotShow: 'What public records do not show',
    corrections: 'Corrections',
  },
  statements: {
    disclosure:
      'Money is shown here as disclosure, not as a forecast. We tested one committee, AIPAC PAC, on five Israel votes. Among House Democrats, members with more of its money and of the earmarked money it passed on voted for those measures more often. On four of the five votes most of those members still voted no. Among Republicans the money added almost nothing to party. Much of the money arrived after the vote. No other committee was tested.',
    cannotShow:
      "Public records do not show giving on a group's recommendation without an earmark, donor networks, donors to organizations that do not report to the FEC, issue ads outside the FEC's reporting windows, lobbying spending as money a member received, refunds a campaign later made to individuals who gave through a conduit, or a super PAC's spending passed on through another committee. None of it is estimated here.",
    partyCoordinated: 'Party coordinated spending is party money and is not shown.',
  },
  money: {
    intro:
      'Funding lists what committees reported to the Federal Election Commission, in kinds of row that are never added together: what a committee gave from its own account, what individuals gave earmarked through a committee, and what others reported spending for or against a candidate. Every row links to the filing it comes from.',
  },
  channel: {
    direct:
      "A committee's own contribution to a candidate's authorized committees, net of refunds and of voided contributions.",
    earmarked_through:
      "Individuals' contributions that a committee received and passed on to the candidate named by each donor. Federal rules count each one as the individual's contribution (11 CFR 110.6).",
    ie_support:
      'Independent expenditures that name the candidate, as the spender reported them, by election. They are not contributions to any candidate.',
    ie_oppose:
      'Independent expenditures that name the candidate, as the spender reported them, by election. They are not contributions to any candidate.',
    comm_cost_support:
      "A corporation's or union's reported cost of communications to its own members for or against the candidate (FEC Form 7).",
    comm_cost_oppose:
      "A corporation's or union's reported cost of communications to its own members for or against the candidate (FEC Form 7).",
    ec: 'An electioneering communication that names the candidate (FEC Form 9). The report states no direction, and neither does the row.',
    via_jfc:
      'Money that reached a campaign through a joint fundraising committee several candidates share. It is listed under its own heading and never credited to one participant.',
    jfc_transfer:
      'Money that reached a campaign through a joint fundraising committee several candidates share. It is listed under its own heading and never credited to one participant.',
  },
  kinds: {
    colWhat: 'What it is',
    colSource: 'Read from',
  },
  channelSource: {
    direct: "The FEC's coded files, or the committee's own filings where those are read.",
    earmarked_through: "The passing committee's own filings only.",
    ie_support: "The spender's reports and its 24- and 48-hour notices.",
    ie_oppose: "The spender's reports and its 24- and 48-hour notices.",
    comm_cost_support: "The spender's reports and its 24- and 48-hour notices.",
    comm_cost_oppose: "The spender's reports and its 24- and 48-hour notices.",
    ec: "The spender's reports and its 24- and 48-hour notices.",
    via_jfc: "The recipient's reports, checked against the giver's own.",
    jfc_transfer: "The recipient's reports, checked against the giver's own.",
  },
  numbers: {
    rowFloor:
      'A row of {{floorCents, money}} or more shows its exact amount. A smaller amount is shown as under {{floorCents, money}}.',
    smallGroup: 'No amount or count is shown for fewer than {{count, number}} individuals.',
    median:
      'A median among campaigns is printed only when {{count, number}} or more campaigns have such a row.',
    shortList:
      'The short list holds the first {{max, number}} own contributions of {{directCents, money}} or more, every earmarked row, and every spending row of {{spendingCents, money}} or more. Show all lists everything from {{floorCents, money}}.',
    typeBreakdown:
      "Committee money is split by the FEC's committee types only when it is at least {{shareBp, percent}} of total receipts.",
  },
  order: {
    rows: 'Rows are listed by kind, then by FEC committee id. They are never ordered by amount.',
    limit:
      "Beside a committee's own contribution stands the legal limit for that kind of committee.",
    median:
      'Beside an earmarked row stands the median among campaigns for the same office in the same period.',
    context:
      "Beside independent spending stands the spender's reported total and the number of candidates it named.",
    noRank:
      "No person is ranked. The number of officeholders with a row from a committee is printed on the committee's page, by chamber, and nowhere else.",
  },
  ruleM: {
    intro:
      'A committee has a page here when, in the current or the previous two-year period, it reached any one of these amounts. Party committees, candidate committees, leadership PACs and payment platforms are outside the rule.',
    direct: 'Its own contributions to federal candidates',
    independent: 'Independent expenditures',
    earmarked: 'Contributions earmarked through it',
    periods: 'Periods counted',
    note: "The rule decides which committees have a page. It does not decide which rows are shown: every committee's row of {{floorCents, money}} or more appears in Funding.",
  },
  platforms: {
    intro:
      "A payment platform passes on donors' gifts for campaigns of any party. A platform never has a named row.",
    name: 'Name',
    basis: 'Basis',
  },
  status: {
    intro:
      "Each committee's rows carry a status for each period. A status describes how far the FEC's files and our reading of them match the committee's own reported totals.",
    colStatus: 'Status',
    colMeaning: 'Meaning',
    colShown: 'Rows',
    colGiving: 'Committees today, contributions',
    colSpending: 'Committees today, spending',
  },
  statusName: {
    reconciled: 'Reconciled',
    complete: 'Complete',
    lagging: 'Lagging',
    over_itemised: 'Over-itemized',
    no_report: 'No report',
    not_yet_due: 'Not yet due',
    unreconciled: 'Not shown',
    held: 'Held',
    partial: 'Partial',
  },
  statusMeaning: {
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
    partial: 'Shown from its notices and the reports the FEC has itemized so far.',
  },
  statusShown: {
    reconciled: 'Rows shown',
    complete: 'Rows shown',
    lagging: 'Rows shown, with a dated note',
    over_itemised: 'Rows shown, with a dated note',
    no_report: 'Nothing to show',
    not_yet_due: 'Nothing to show',
    unreconciled: 'Rows not shown',
    held: 'Rows not shown',
    partial: 'Rows shown, with a dated note',
  },
  notShown: {
    none: 'Every committee read from its own filings matched its reported totals.',
  },
  corrections: {
    intro:
      'Any vote, tag, direction, count, quote, money row or committee placement can be reported with a link to the official page or filing. A report with an official source hides the item at once. Reports are decided within 5 business days, and within 2 business days in the 60 days before an election. Corrections are listed on the corrections page.',
    title: 'Corrections',
    lead: 'Changes to labels and corrections in force, newest first.',
    none: 'No changes recorded yet.',
  },
  publicPage: {
    howWeCountTitle: 'How we count | {{appName}}',
    howWeCountDescription: 'How votes and committee money are shown, and what is not shown.',
    correctionsTitle: 'Corrections | {{appName}}',
    correctionsDescription: 'Label changes and corrections in force.',
  },
} as const;
