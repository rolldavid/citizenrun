export const notifications = {
  channel: {
    social: 'Likes, comments and follows',
    messages: 'Messages',
    civic: 'Offices and candidates',
    deadlines: 'Filing deadlines',
    account: 'Your account',
  },
  like: {
    single: '{{actor}} liked your post.',
    grouped_one: '{{actor}} and {{count, number}} other person liked your post.',
    grouped_other: '{{actor}} and {{count, number}} other people liked your post.',
  },
  comment: {
    single: '{{actor}} commented on your post.',
    grouped_one: '{{actor}} and {{count, number}} other person commented on your post.',
    grouped_other: '{{actor}} and {{count, number}} other people commented on your post.',
  },
  reply: {
    single: '{{actor}} replied to your comment.',
    grouped_one: '{{actor}} and {{count, number}} other person replied to your comment.',
    grouped_other: '{{actor}} and {{count, number}} other people replied to your comment.',
  },
  repost: {
    single: '{{actor}} reposted your post.',
    grouped_one: '{{actor}} and {{count, number}} other person reposted your post.',
    grouped_other: '{{actor}} and {{count, number}} other people reposted your post.',
  },
  follow: {
    single: '{{actor}} followed you.',
    grouped_one: '{{actor}} and {{count, number}} other person followed you.',
    grouped_other: '{{actor}} and {{count, number}} other people followed you.',
  },
  tag: {
    single: '{{actor}} tagged you in a post.',
    grouped_one: '{{actor}} and {{count, number}} other person tagged you in posts.',
    grouped_other: '{{actor}} and {{count, number}} other people tagged you in posts.',
  },
  helpOffer: {
    single: '{{actor}} offered to help your campaign.',
    grouped_one: '{{actor}} and {{count, number}} other person offered to help your campaign.',
    grouped_other: '{{actor}} and {{count, number}} other people offered to help your campaign.',
  },
  publicDeclaration: {
    single: "{{actor}} says they're running for {{office}}. Not verified.",
  },
  newFiling: {
    single: '{{person}} filed for {{office}}.',
  },
  // What a list changed about somebody who is a candidate, in a push and in Activity.
  candidacyChanged: {
    qualified: '{{person}} qualified as a candidate for {{office}}.',
    onBallot: '{{person}} is on the ballot for {{office}}.',
    advanced: '{{person}} advanced in the race for {{office}}.',
    // A list tells who is no longer on it, not why (D-1147).
    withdrawn: '{{person}} is no longer running for {{office}}.',
    disqualified: '{{person}} was disqualified from the race for {{office}}.',
    again: '{{person}} is a candidate for {{office}} again.',
  },
  groupInvited: {
    single: '{{actor}} invited you to {{group}}.',
  },
  roomReply: {
    single: '{{actor}} replied to you in {{room}}.',
    grouped_one: '{{actor}} and {{count, number}} other person replied to you in {{room}}.',
    grouped_other: '{{actor}} and {{count, number}} other people replied to you in {{room}}.',
  },
  newRegistration: {
    row: '{{person}} registered to run.',
  },
  // What follows the sentence of an alert, in a push and under an Activity row: the office the news
  // is about, and in Activity its official source.
  rowOffice: '{{office}}.',
  rowAmong: 'Among them: {{office}}.',
  rowSource: 'Source: {{host}}',
  newVote: {
    row: {
      yes: '{{person}} voted yes on {{identifier}} "{{title}}".',
      no: '{{person}} voted no on {{identifier}} "{{title}}".',
      present: '{{person}} voted present on {{identifier}} "{{title}}".',
      abstain: '{{person}} abstained on {{identifier}} "{{title}}".',
      absent: '{{person}} was absent from the vote on {{identifier}} "{{title}}".',
      excused: '{{person}} was excused from the vote on {{identifier}} "{{title}}".',
      notVoting: '{{person}} did not vote on {{identifier}} "{{title}}".',
      other: '{{person}} is recorded as "{{option}}" on {{identifier}} "{{title}}".',
    },
    rowDay: 'Vote of {{date}}.',
    rowMore_one: '{{count}} more new vote.',
    rowMore_other: '{{count}} more new votes.',
    allIssues: '{{count}} new votes in all, including on {{issues}}.',
  },
  newMoney: {
    row: '{{person}} has raised {{amount}} in {{cycle, cycle}}, as of {{date}}.',
    rowBefore: 'It was {{amount}} as of {{date}}.',
    // Where the reports state no last day.
    rowNoDay: '{{person}} has raised {{amount}} in {{cycle, cycle}}.',
    rowMore_one: '{{count}} more person with a new report for this office.',
    rowMore_other: '{{count}} more people with new reports for this office.',
  },
  resultCertified: {
    row: 'Results are certified: {{office}}.',
    rowDay: 'Election of {{date}}.',
    grouped_one: 'Certified results for {{count}} office.',
    grouped_other: 'Certified results for {{count}} offices.',
  },
  holderChanged: {
    row: '{{person}} is new in office.',
    rowMore_one: '{{person}} and {{count}} more person are new in office.',
    rowMore_other: '{{person}} and {{count}} more people are new in office.',
    rowSince: 'In office since {{date}}.',
    grouped_one: 'New people in {{count}} office.',
    grouped_other: 'New people in {{count}} offices.',
  },
  claimPrompt: {
    body: 'Someone filed for {{office}}. Is this you?',
  },
  deadlineReminder: {
    rowOpen: 'Filing for {{office}} closes {{date}}.',
    rowOpenAt: 'Filing for {{office}} closes {{date}} at {{time}}.',
    rowClosed: 'Filing for {{office}} closed {{date}}.',
  },
  deadlineChanged: {
    body: 'The filing details for {{office}} changed. Check your run plan.',
  },
  governmentEnds: {
    rowEnds: 'The government of {{office}} ends on {{date}}.',
    rowEnded: 'The government of {{office}} ended on {{date}}.',
  },
  claimDecision: {
    approved: 'Your claim to the profile of {{person}} was approved.',
    rejected: 'Your claim to the profile of {{person}} was not approved.',
    revoked: 'Your claim to the profile of {{person}} was withdrawn by an admin.',
  },
  reportOutcome: {
    actioned: 'Thanks for your report. We took action on the content or the account.',
    dismissed: 'Thanks for your report. We reviewed it and found no break of the content policy.',
  },
  accountNotice: {
    suspendedOther: 'Your account is suspended. To appeal, email {{supportEmail}}.',
    restored: 'Your account has been restored.',
    removedPost: 'We removed your post because it broke the content policy.',
    removedComment: 'We removed your comment because it broke the content policy.',
    removedDeclaration: 'We hid your public declaration from the office page.',
    postFailed: "Your post couldn't be processed. Try posting it again.",
    exportReady: 'Your data export is ready. Download it from Settings within 24 hours.',
    profileReset:
      'We removed part of your profile because it broke the content policy. Check your profile.',
  },
} as const;
