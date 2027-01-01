export const notifications = {
  channel: {
    social: 'Followers and offers of help',
    messages: 'Chats and groups',
    civic: 'Offices and candidates',
    deadlines: 'Filing deadlines',
    account: 'Your account',
  },
  follow: {
    single: '{{actor}} followed you.',
    grouped_one: '{{actor}} and {{count, number}} other person followed you.',
    grouped_other: '{{actor}} and {{count, number}} other people followed you.',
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
  newChat: {
    single: 'New chat with {{actor}}.',
  },
  discussionAdded: {
    single: '{{subject}} was added to your chats.',
    grouped_one: '{{count, number}} discussion was added to your chats.',
    grouped_other: '{{count, number}} discussions were added to your chats.',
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
    single: '{{person}} registered to run for {{office}}.',
  },
  // What follows the sentence, in a push and under an Activity row.
  rowOffice: '{{office}}.',
  rowAmong: 'Among them: {{office}}.',
  rowElection: 'Election of {{date}}.',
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
    // Under the row of somebody who follows a candidate of the race.
    rowPerson: '{{person}} was in this race.',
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
    rowUnsettled:
      'The filing day for {{office}} is not settled. Ask the election office before you plan.',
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
    removedMessage: 'We removed a message of yours in {{room}}.',
    // For a group the person has left, and in a push that may not name the chat.
    removedMessageUnnamed: 'We removed a message of yours in a chat.',
    exportReady: 'Your data export is ready. Download it from Settings within 24 hours.',
    profileReset:
      'We removed part of your profile because it broke the content policy. Check your profile.',
    chatRemoved: 'You can no longer take part in one of your chats.',
    chatRemovedAppeal:
      'You can no longer take part in one of your chats. To appeal, email {{supportEmail}}.',
    wayInAdded: 'A way to sign in was added to your account.',
    wayInRequested: 'A new way to sign in was requested. Not you? Sign in with your passkey.',
    wayInRemoved: 'A way to sign in was removed from your account.',
    wayInNotAdded: 'Your new way to sign in could not be added.',
    chatReadOnly: 'You can no longer write in one of your chats.',
    chatReadOnlyAppeal:
      'You can no longer write in one of your chats. To appeal, email {{supportEmail}}.',
  },
} as const;
