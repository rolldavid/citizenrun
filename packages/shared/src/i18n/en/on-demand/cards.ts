// The words of a shared thing's card, tile, row and sentence. The app loads them with the drawings.
export const cards = {
  // What a shared thing says as one sentence: the text of a link preview, and the start of a card's
  // description for a screen reader. A key is the statement's template id in camelCase; a value that
  // may be missing has a form without it.
  share: {
    office: '{{office}}, {{place}}. See what it does and how to run for it.',
    officeFiling: 'Filing for {{office}}, {{place}}, closes {{date}}.',
    officeFilingAbout: 'Filing for {{office}}, {{place}}, closes about {{date}}.',
    officeEnded: '{{office}}, {{place}}. This government ended on {{date}}.',
    officeRetired: '{{office}}, {{place}}. This office is not in the newest data we hold.',
    person: 'Get to know {{name}} from public records.',
    personHolds: '{{name}}, {{office}}, {{place}}. In office since {{year}}.',
    personHoldsNow: '{{name}}, {{office}}, {{place}}. In office now.',
    personTermEnded:
      '{{name}}, {{office}}, {{place}}. The term ended on {{date}}, successor not confirmed.',
    personCandidate:
      '{{name}} is a candidate for {{office}}, {{place}}. The election is on {{date}}.',
    personCandidateNoDate: '{{name}} is a candidate for {{office}}, {{place}}.',
    personHeld: '{{name}} held this office before: {{office}}, {{place}}.',
    vote: {
      yes: '{{name}} voted yes on {{identifier}}.',
      no: '{{name}} voted no on {{identifier}}.',
      present: '{{name}} voted present on {{identifier}}.',
      abstain: '{{name}} abstained on {{identifier}}.',
      absent: '{{name}} was absent for the vote on {{identifier}}.',
      excused: '{{name}} was excused from the vote on {{identifier}}.',
      notVoting: '{{name}} did not vote on {{identifier}}.',
    },
    voteMotion: {
      yes: '{{name}} voted yes on a motion about {{identifier}}, not on the measure itself.',
      no: '{{name}} voted no on a motion about {{identifier}}, not on the measure itself.',
      present:
        '{{name}} voted present on a motion about {{identifier}}, not on the measure itself.',
      abstain: '{{name}} abstained on a motion about {{identifier}}, not on the measure itself.',
      absent:
        '{{name}} was absent for the vote on a motion about {{identifier}}, not on the measure itself.',
      excused:
        '{{name}} was excused from the vote on a motion about {{identifier}}, not on the measure itself.',
      notVoting:
        '{{name}} did not vote on a motion about {{identifier}}, not on the measure itself.',
    },
    money: '{{name}} raised {{amount}} for {{year}}, by the reports through {{date}}.',
    moneyPeriod: '{{name}} raised {{amount}} in {{cycle, cycle}}, by the reports through {{date}}.',
    moneyNone: 'No money reported for {{name}}, by the reports through {{date}}.',
    // After a sum raised for another office than the one the person is shown with.
    moneyCampaign: 'The campaign is for {{office}}.',
    moneyCampaignPlace: 'The campaign is for {{office}}, {{place}}.',
    resultWon_one: '{{winner}} won {{office}}, {{place}}, by {{count, number}} vote on {{date}}.',
    resultWon_other:
      '{{winner}} won {{office}}, {{place}}, by {{count, number}} votes on {{date}}.',
    resultWonBy_one: '{{office}}, {{place}}: won by {{count, number}} vote on {{date}}.',
    resultWonBy_other: '{{office}}, {{place}}: won by {{count, number}} votes on {{date}}.',
    resultDecided_one: '{{office}}, {{place}}: decided by {{count, number}} vote on {{date}}.',
    resultDecided_other: '{{office}}, {{place}}: decided by {{count, number}} votes on {{date}}.',
    resultUnopposed: '{{winner}} won {{office}}, {{place}}, on {{date}}. The race was uncontested.',
    resultUnopposedBy: '{{office}}, {{place}}: the race on {{date}} was uncontested.',
    resultNoneListed:
      '{{winner}} won {{office}}, {{place}}, on {{date}}. No other candidate was listed.',
    resultNoneListedBy:
      '{{office}}, {{place}}: no other candidate was listed in the race on {{date}}.',
    resultKept:
      '{{office}}, {{place}}: voters kept the holder in office on {{date}}, with {{share}} yes.',
    resultKeptNoShare: '{{office}}, {{place}}: voters kept the holder in office on {{date}}.',
    resultNotKept:
      '{{office}}, {{place}}: voters did not keep the holder in office on {{date}}, with {{share}} yes.',
    resultNotKeptNoShare:
      '{{office}}, {{place}}: voters did not keep the holder in office on {{date}}.',
    resultYesShare:
      '{{office}}, {{place}}: {{share}} voted yes on {{date}} to keep the holder in office.',
    resultIn: '{{office}}, {{place}}: the results of the election on {{date}} are in.',
  },
  // The words a shared thing's card, its tile in a grid and its row in a message draw.
  sharedCard: {
    vote: {
      yes: 'Voted yes on {{identifier}}',
      no: 'Voted no on {{identifier}}',
      present: 'Voted present on {{identifier}}',
      abstain: 'Abstained on {{identifier}}',
      absent: 'Absent for the vote on {{identifier}}',
      excused: 'Excused from the vote on {{identifier}}',
      notVoting: 'Did not vote on {{identifier}}',
    },
    motion: {
      yes: 'Voted yes on a motion',
      no: 'Voted no on a motion',
      present: 'Voted present on a motion',
      abstain: 'Abstained on a motion',
      absent: 'Absent for a vote on a motion',
      excused: 'Excused from a vote on a motion',
      notVoting: 'Did not vote on a motion',
    },
    // The measure a motion was about.
    measureOf: '{{identifier}}: {{title}}',
    motionNote: 'A vote on a motion, not on the measure itself.',
    // The record page's own sentence, held here because the app loads the record's words on demand.
    yesStopped: 'A yes vote stopped this measure.',
    raisedRow: '{{amount}} raised',
    noMoney: 'No money reported',
    // The period a sum was raised for, with the last day its reports cover.
    forYear: 'For {{year}}, by the reports through {{date}}',
    inPeriod: 'In {{cycle, cycle}}, by the reports through {{date}}',
    // The office a sum was raised for.
    campaign: 'For {{office}}',
    campaignPlace: 'For {{office}}, {{place}}',
    // Under a bar that is filled as far as the share.
    smallDonors: '{{share}} from people who gave $200 or less',
    smallDonorsOf: 'Of money from individuals',
    // How a person stands to the office, where they are not in it now.
    candidateFor: 'Candidate for {{office}}',
    formerly: 'Formerly {{office}}',
    formerlyUntil: 'Formerly {{office}}, until {{year}}',
    officeTermEnded: '{{office}}, term ended {{date}}',
    // The same in a cell of a grid, beside the name.
    tileCandidate: 'Candidate',
    tileFormer: 'Former holder',
    tileTermEnded: 'Term ended',
    tileThrough: 'Through {{date}}',
    // The same in a small square, under the sum.
    tileBy: 'By {{date}}',
    filingAbout: 'Filing closes about {{date}}',
    resultUnofficial: 'Unofficial result',
    since: 'In office since {{year}}',
    inOffice: 'In office now',
    record: 'See the public record',
    termEnded: 'Term ended {{date}}',
    election: 'Election {{date}}',
    withParty: '{{line}} · {{party}}',
    payYear: '{{amount}} a year',
    payYear_about: 'About {{amount}} a year',
    payMonth: '{{amount}} a month',
    payMonth_about: 'About {{amount}} a month',
    payMeeting: '{{amount}} per meeting',
    payMeeting_about: 'About {{amount}} per meeting',
    payDay: '{{amount}} per day served',
    payDay_about: 'About {{amount}} per day served',
    unpaid: 'Unpaid',
    payAndVotes: '{{pay}} · {{votes}}',
    day: '{{date}}',
    pair: '{{first}} · {{second}}',
    votes_one: '{{count, number}} vote to win',
    votes_other: '{{count, number}} votes to win',
    votes_about_one: 'about {{count, number}} vote to win',
    votes_about_other: 'about {{count, number}} votes to win',
    officeEnded: 'This government ended {{date}}',
    officeRetired: 'Not in the newest data we hold',
    dateAt: '{{date}} at {{time}}',
    dateNoHour: '{{date}}, hour not known',
    closesToday: 'Filing closes today',
    dateAbout: 'About {{date}}',
    turnout: 'About {{share}} turnout',
    kept: 'Kept in office.',
    notKept: 'Not kept in office.',
    yesShare: '{{share}} voted yes',
    unopposed: 'The race was uncontested.',
    changed: 'Corrected since this was shared.',
    // A fact that is held back while it is checked: the fact is named, never the person.
    checkingVote: 'We are checking this vote record.',
    checkingMoney: 'We are checking these money reports.',
    checkingResult: 'We are checking this result.',
    checkingOffice: 'We are checking the facts of this office.',
    checkingPerson: 'We are checking this public record.',
    checkingMore: 'It is hidden until the check is done.',
    gone: 'No longer in the public record we hold.',
    goneMore: 'You still see this share. Your followers do not.',
    source: 'Source: {{publisher}}, {{date}}.',
    sourceNoDay: 'Source: {{publisher}}.',
    sourceChecked: 'Checked {{date}}.',
    photo: 'Photo: {{credit}}',
  },
  // The first line of a shared thing's card: what kind of fact it is.
  sharedKicker: {
    inOffice: 'In office',
    termEnded: 'Last known holder',
    candidate: 'Candidate',
    held: 'Held office before',
    person: 'Public records',
    result: 'Result',
    unofficial: 'Unofficial result',
    checking: 'Being checked',
  },
} as const;
