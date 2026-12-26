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
    places: 'Where campaign money is covered',
    topics: 'Topic lists',
    record: 'What the Record shows',
    counting: 'What counts as one vote',
    rubric: 'The rubric',
    motions: 'Motion rules',
    coverage: 'Coverage by body',
    corrections: 'Corrections',
  },
  summary: {
    money:
      'Campaign money is what campaigns and committees reported to the FEC and to state and local agencies. Every row links to its official source.',
    votes: 'Votes are recorded floor votes. Each links to the official record.',
    missing: 'What has no official source is never guessed. It reads "not known yet".',
  },
  places: {
    loaded: 'Campaign money is loaded for {{places}}.',
    noneLoaded: 'No campaign money is loaded yet.',
    unknown: 'It is not known yet for {{places}}.',
    held: 'It is not shown for {{places}}.',
    federal: 'the federal level',
    states_one: '1 state',
    states_other: '{{count, number}} states',
    district: 'the District of Columbia',
    locals_one: '1 city or county',
    locals_other: '{{count, number}} cities and counties',
    listLoaded: 'Places with money data',
    listMissing: 'States without money data',
    showLoaded: 'See the places with money data',
    hideLoaded: 'Hide the places with money data',
    showMissing: 'See the states without it',
    hideMissing: 'Hide the states without it',
    periods_one: '1 two-year period, {{span}}.',
    periods_other: '{{count, number}} two-year periods, {{span}}.',
    endings_one: '1 campaign period, ending {{span}}.',
    endings_other: '{{count, number}} campaign periods, ending {{span}}.',
    span: '{{from}} to {{to}}',
    through: 'Reports through {{date}}.',
    checked: 'Last checked {{date}}.',
    throughUnknown: 'The last day the reports cover is not known yet.',
    nobody: 'No one is linked to it yet.',
    rowUnknown: 'Not known yet.',
    rowHeld: 'Not shown here.',
    site: 'Official site: {{host}}.',
    lastLoaded: 'Money data was last loaded on {{date}}.',
  },
  sources: {
    title: 'How we group donors',
    individuals:
      'The block "Where the money comes from" groups individuals by the employer and the occupation each contributor reported. It groups committees by a code they filed with the FEC where there is one, or by a reviewed decision.',
    sorting:
      'A published rule sorts first. An AI model proposes a group for the contributions the rule cannot place, and the block says when a model was used. What fits no group is shown as not classified.',
    people_one:
      'A group of fewer than {{count, number}} different person is not shown. No individual is named.',
    people_other:
      'A group of fewer than {{count, number}} different people is not shown. No individual is named.',
    updated: 'The groups are updated when new filings are loaded.',
    sorted: 'How much was sorted, {{period}}',
    sortedIn: 'How much was sorted in {{place}}, period ending {{period}}',
    sortedUnknown: 'How much was sorted is not known yet.',
    byIndividuals: 'Money from individuals',
    byCommittees: 'Money from committees',
    share: 'Share',
    rule: 'By the published rule',
    model: 'By an AI model',
    review: 'By a reviewed decision',
    filedCode: 'By codes filed with the FEC',
    notClassified: 'Not classified',
    showPlaces: 'See other places',
    hidePlaces: 'Hide other places',
    showGroups: 'See every group and its official basis',
    hideGroups: 'Hide the groups',
    list: 'Donor groups',
    industry: 'Industry.',
    interestGroup: 'Interest group.',
    workStatus: 'Work status.',
    basis: 'Basis: code {{code}}, {{host}}.',
    basisNoLink: 'Basis: code {{code}}.',
  },
  executive: {
    title: 'Where executive actions come from',
    body: "Signatures and vetoes are read from the legislature's own record of each bill's actions. Executive orders are read from the official register that publishes them. A 287(g) agreement is listed only when the list published by U.S. Immigration and Customs Enforcement names the agency. Every action links to its official page. Only what these sources hold is shown, so an action that is missing here may still have been taken.",
  },
  statements: {
    disclosure:
      'Money is shown here as disclosure, not as a forecast. We tested one committee, AIPAC PAC, on five Israel votes. Among House Democrats, members with more of its money and of the earmarked money it passed on voted for those measures more often. On four of the five votes most of those members still voted no. Among Republicans the money added almost nothing to party. Much of the money arrived after the vote. No other committee was tested.',
    cannotShow:
      "Public records do not show giving on a group's recommendation without an earmark, donor networks, donors to organizations that report them to no election agency, issue ads outside the FEC's reporting windows, lobbying spending as money a member received, refunds a campaign later made to individuals who gave through a conduit, or a super PAC's spending passed on through another committee. None of it is estimated here.",
    partyCoordinated: 'Party coordinated spending is party money and is not shown.',
    noTopic:
      "Committees about guns, abortion and crypto match none of the app's 19 issues. They appear in Funding like every other committee and are on no topic's list.",
    noDescription: 'Committees that publish no description are on no list.',
    issueListOwn:
      "The issue list is the app's own. A committee is placed on a topic's list only by its own name, its own published words, or the published words of the organization its own FEC registration names. The money on this list is not a full picture of money in politics.",
    congressParty:
      "In Congress, a category will be rare and will mostly repeat the member's party. The rows, the lopsided dissents and the votes on fast-track motions are where a record adds something.",
    wilson:
      'The rule treats votes as independent, which they are not, so it is a published consistency bar and not a probability claim about the person.',
    model:
      "An AI model reads each measure's own text and tags its issue, its family, which way a yes vote points and whether it carries unrelated provisions, each with a quote. It never sees a person, a vote or a party. Counts and categories come from code. Where a position summary is shown, it was written by an AI model from the votes, bills and statements it cites, is marked as written by AI, and each of its sentences was checked by code against those items.",
    directions: 'Directions are measured against effects the app chose for its 19 issues.',
  },
  money: {
    intro:
      'Funding lists what was reported to the Federal Election Commission and to state and local agencies, in kinds of row that are never added together: what a committee or an organization gave from its own account, what individuals gave earmarked through a committee, and what others reported spending for or against a candidate. Every row links to its official source.',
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
    bundled_3l:
      "Contributions a campaign reported as forwarded by, or credited to, a registered lobbyist, a registrant or their committee, above the FEC's yearly threshold (FEC Form 3L).",
    state_direct:
      'Contributions and spending as filed with a state or local agency, shown against a reviewed table of donor names.',
    state_ie:
      'Contributions and spending as filed with a state or local agency, shown against a reviewed table of donor names.',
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
    bundled_3l: "The campaign's Form 3L.",
    state_direct: "The state or local agency's file.",
    state_ie: "The state or local agency's file.",
  },
  numbers: {
    rowFloor:
      'A row of {{floorCents, money}} or more shows its exact amount. A smaller federal amount is shown as under {{floorCents, money}}. A smaller state or local contribution is not listed.',
    smallGroup: 'No amount or count is shown for fewer than {{count, number}} individuals.',
    median:
      'A median among campaigns is printed only when {{count, number}} or more campaigns have such a row.',
    shortList:
      "The short list holds the first {{max, number}} contributions of {{directCents, money}} or more from a federal committee's own account, every earmarked row, and every spending row of {{spendingCents, money}} or more. Show all lists everything from {{floorCents, money}}. State and local contributions are always listed in full.",
    typeBreakdown:
      "Federal committee money is split by the FEC's committee types only when it is at least {{shareBp, percent}} of total receipts.",
  },
  order: {
    rows: "Rows are listed by kind. Within a kind, federal rows follow the FEC committee id, and state and local rows the donor's name. They are never ordered by amount.",
    limit:
      "Beside a federal committee's own contribution stands the legal limit for that kind of committee.",
    median:
      'Beside an earmarked row stands the median among campaigns for the same office in the same period.',
    context:
      "Beside independent spending in a federal race stands the spender's reported total and the number of candidates it named.",
    noRank:
      "No person is ranked. The number of officeholders with a row from a committee is printed on the committee's page, by chamber, and nowhere else.",
  },
  ruleM: {
    intro:
      'A committee that files with the FEC has a page here when, in the current or the previous two-year period, it reached any one of these amounts. Party committees, candidate committees, leadership PACs and payment platforms are outside the rule.',
    direct: 'Its own contributions to federal candidates',
    independent: 'Independent expenditures',
    earmarked: 'Contributions earmarked through it',
    periods: 'Periods counted',
    note: "The rule decides which committees have a page. It does not decide which rows are shown: every federal committee's row of {{floorCents, money}} or more appears in Funding.",
  },
  platforms: {
    intro:
      "A payment platform passes on donors' gifts for campaigns of any party. In federal money a platform never has a named row.",
    name: 'Name',
    basis: 'Basis',
  },
  status: {
    intro:
      "This covers only committees that file with the FEC. Each committee's rows carry a status for each period. A status describes how far the FEC's files and our reading of them match the committee's own reported totals.",
    colStatus: 'Status',
    colMeaning: 'Meaning',
    colShown: 'Rows',
    colGiving: 'Committees, contributions',
    colSpending: 'Committees, spending',
    period: 'Period',
    counted: 'Committees by status, {{period}}',
    countedUnknown: 'Committees by status',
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
    none: 'Every FEC committee read from its own filings matched its reported totals.',
  },
  corrections: {
    intro:
      'Any vote, tag, direction, count, quote, money row or committee placement can be reported with a link to the official page or filing. A report with an official source hides the item at once. Reports are decided within 5 business days, and within 2 business days in the 60 days before an election. Corrections are listed on the corrections page.',
    title: 'Corrections',
    lead: 'Changes to labels and corrections in force, newest first.',
    none: 'No changes recorded yet.',
  },
  ruleP: {
    intro:
      "A committee is on a topic's list when its own name, its own published description, or the published description of the connected organization named on its own FEC registration concerns that topic's subject. A name that states only a people, a religion, an ethnicity or a national origin places a committee nowhere. Donors, recipients, addresses and lines of business are never a basis. Every placement is reviewed by a person before it is listed.",
  },
  topics: {
    subject: 'Subject',
    terms: 'Scan terms',
    exclusions: 'Exclusions',
    queued: 'In the queue',
    listed: 'Listed',
    rejected: 'Not listed',
    committees: 'Committees listed',
    people: 'People named, by party',
    party: '{{party}}: {{count, number}}',
    showList_one: 'Show the 1 listed committee',
    showList_other: 'Show the {{count, number}} listed committees',
  },
  record: {
    intro:
      "The Record lists a person's recorded floor votes under topics, each with a link to the official record. After a body's labels are checked, it also counts votes on clean, single-subject measures under one published rule.",
  },
  counting: {
    rule1: "It is the member's deciding vote on the measure in their own chamber.",
    rule2: 'The roll call was contested: at least 10% of yes and no votes were on the losing side.',
    rule3:
      'The measure is clean for this family: no other division or title, no offset, no rescission, no rider.',
    rule4: "The label was made from the text the vote was on and has passed the body's audit.",
    rule5: 'One vote per member per measure. Absences are outside the count.',
    never:
      'Listed and never counted: amendments, cloture, ordinary motions to proceed, recommit, previous question, special rules, tabling motions, points of order, consent items, committee votes, nominations, non-binding resolutions with no direction, larger or mixed bills, and lopsided votes.',
    directionMin: 'Direction lines from {{count, number}} counted votes',
    categoryMin: 'A category from {{count, number}} counted votes',
    contested: 'Contested from {{shareBp, percent}} on the losing side',
    complete: 'Complete vote data from {{shareBp, percent}} of roll calls linked',
    passingCounted: 'Counted votes',
    passingSmallest: 'Smallest count that passes',
    ruleVersion: 'Rule version {{version}}',
  },
  rubric: {
    outcome: 'Outcome',
    advancing: 'Counted as advancing: measures that would',
    reversing: 'Counted as reversing: measures that would',
    exclusions: 'Not included',
    country: 'Country',
    version: 'Version {{version}}',
    none: 'The rubric is not published yet.',
  },
  motions: {
    none: "No body's motion rules are published yet.",
  },
  coverage: {
    body: 'Body',
    coverage: 'Coverage',
    shows: 'Shows',
    asOf: 'As of',
    minutes: 'Minutes page',
    procedural_one: '1 measure decided only on procedural votes is listed, not counted.',
    procedural_other:
      '{{count, number}} measures decided only on procedural votes are listed, not counted.',
    majority: 'Majority that backed the measure',
    labels: 'Labels checked',
    errors: 'Errors found',
    upheld: 'Upheld reports',
    republican: 'Most Republicans',
    democratic: 'Most Democrats',
    both: 'Majorities of both',
    neither: "Neither party's majority",
    scopeFederal: 'Congress',
    none: 'No body is loaded yet.',
  },
  publicPage: {
    howWeCountTitle: 'How we count | {{appName}}',
    howWeCountDescription: 'How votes and committee money are shown, and what is not shown.',
    correctionsTitle: 'Corrections | {{appName}}',
    correctionsDescription: 'Label changes and corrections in force.',
  },
} as const;
