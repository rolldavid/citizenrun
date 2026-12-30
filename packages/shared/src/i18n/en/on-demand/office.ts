// What only the office page's own parts say. The app loads them with those parts.
export const office = {
  // Who held it before. The years are as far as they are known; "listed" are those of the lists that
  // name the person, who may have come earlier and left later.
  past: {
    title: 'Past holders',
    terms_one: '{{total}} term',
    terms_other: '{{total}} terms',
    range: '{{from}} to {{to}}',
    until: 'until {{year}}',
    from: 'from {{year}}',
    listed: 'listed {{year}}',
    listedRange: 'listed {{from}} to {{to}}',
    showAll: 'Show all {{total}}',
    showMore: 'Show more',
    failed: "The rest didn't load.",
    offline: 'No connection. The rest loads when you are back online.',
  },
  electoral: {
    ofTotal: 'of {{total}} electoral votes win it',
    a11y: '{{count}} of {{total}} electoral votes win it.',
    jointTicket: 'Elected on one ticket with the President.',
    states: {
      show: 'How each state voted, {{year}}',
      hide: 'Hide the states',
      caption: 'State results of the {{year}} presidential election',
      state: 'State',
      votes: 'Electoral votes',
      winner: 'Winner',
      margin: 'Margin, in points',
      statewide: '{{state}}, statewide',
      district: '{{state}}, district {{number}}',
      winnerUnofficial: '{{name}}, unofficial',
      // On a phone each state says its electoral votes, and the margin goes with the winner.
      votesOf_one: '{{count, number}} electoral vote',
      votesOf_other: '{{count, number}} electoral votes',
      winnerBy: '{{name}}, by {{points}} points',
    },
    // The election to come: how many electoral votes each state has in it.
    nextStates: {
      show: 'Electoral votes by state, {{year}}',
      hide: 'Hide the electoral votes',
      caption: 'Electoral votes of each state in the {{year}} presidential election',
    },
  },
  // The next date and who holds the office, first on the page.
  now: {
    closes: 'Filing closes',
    opens: 'Filing opens',
    nextElection: 'Next election',
    heldBy_one: '{{number}} officeholder',
    heldBy_other: '{{number}} officeholders',
    more_one: '{{number}} more',
    more_other: '{{number}} more',
  },
  // Why the next election has no date: who sets the day, or when in a year it falls.
  noDate: {
    town: 'The town sets its own election day',
    district: 'The district sets its own election day',
    local: 'Election day is set locally',
    window: 'Yearly election, usually {{when}}',
    when: {
      month: 'in {{month}}',
      twoMonths: 'in {{from}} or {{to}}',
      months: 'from {{from}} to {{to}}',
      days: 'between {{from}} and {{to}}',
    },
  },
  pay: {
    unpaid: 'Unpaid',
    label: 'Pay',
    periodYear: 'a year',
    periodMonth: 'a month',
    periodMeeting: 'per meeting',
    periodDay: 'per day of service',
    fullTime: 'Full-time',
    noBenefits: 'None',
    hoursValue_one: '{{count}} hour a week',
    hoursValue_other: '{{count}} hours a week',
    termValue_one: '{{count}} year',
    termValue_other: '{{count}} years',
    termLimitValue_one: '{{count}} term',
    termLimitValue_other: '{{count}} terms',
    upToCaption: '{{period}}, the most the law allows',
    upToCaptionNoPeriod: 'The most the law allows',
    atLeastCaption: '{{period}}, the least the law allows',
    max: 'Can rise to',
    years: {
      title: 'Pay by year',
      year: 'Year',
    },
    amountYear: '{{amount}} a year',
    amountMonth: '{{amount}} a month',
    amountMeeting: '{{amount}} per meeting',
    amountDay: '{{amount}} per day of service',
    meets: 'Meets',
    meetsFirst: {
      daytime: 'In the daytime',
      evenings: 'In the evenings',
      weekends: 'On weekends',
    },
    fits: {
      yes: 'Yes',
      likely: 'Likely',
      no: 'No',
    },
    meeting: {
      daytime: 'in the daytime',
      evenings: 'in the evenings',
      weekends: 'on weekends',
    },
  },
  actionCard: {
    left_one: 'day left',
    left_other: 'days left',
    lastDay: 'Last day',
    lastDayNoHour: 'Last day, hour not known',
  },
  electorate: {
    members: 'Only members vote in this election.',
  },
  benefit: {
    health: 'Health insurance',
    retirement: 'Retirement',
    other: 'Other benefits',
  },
  money: {
    compact: '${{amount}}',
  },
  budget: {
    label: 'Budget, {{year}}',
    labelNoYear: 'Budget',
    labelBasis: 'Total spending, {{year}}',
    labelBasisNoYear: 'Total spending',
  },
  board: {
    seatsUpLabel: 'Seats up next',
    seatsUp: '{{up}} of {{size}} seats are up',
    seatsUpNoSize: '{{up}} seats are up',
    majorityLabel: 'Majority',
    majority: '{{count}} make a majority',
    members_one: '{{count}} member',
    members_other: '{{count}} members',
    noParty: 'No party listed',
  },
  track: {
    day: '{{date}}',
  },
  lead: {
    payAndBenefits: '{{period}}, plus benefits',
    placeAndDate: '{{place}}, {{closes}}',
  },
  // How far the office decides a thing it controls.
  relevance: {
    decides: 'Decides this',
    shares: 'Shares the decision',
    indirect: 'Indirect',
  },
} as const;
