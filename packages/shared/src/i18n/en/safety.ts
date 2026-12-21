export const safety = {
  // In the order of REPORT_REASONS
  reason: {
    harassment: 'Harassment',
    threat: 'A threat of violence',
    doxxing: "Sharing someone's private information",
    impersonation: 'Pretending to be someone else',
    sexual: 'Sexual content',
    violence: 'Violent or graphic content',
    votingMisinfo: 'False information about voting',
    spam: 'Spam',
    copyright: 'Copyright infringement',
    intimateImage: 'An intimate image shared without consent',
    under18: 'Someone under 18',
    childSafety: "A child's safety",
    manipulatedMedia: 'Altered or AI-made media',
    other: 'Something else',
  },
  reasonHelp: {
    votingMisinfo: 'False claims about how, when or where to vote',
    intimateImage: 'A private or sexual photo or video of someone, shared without their consent',
    childSafety: 'Anything that sexualises, exploits or endangers a child',
    manipulatedMedia: 'A photo or video changed to mislead',
  },
  report: {
    title: {
      post: 'Report this post',
      comment: 'Report this comment',
      user: 'Report this account',
      message: 'Report this message',
      conversation: 'Report this conversation',
      person: 'Report this profile',
      declaration: 'Report this listing',
    },
    messagesNote: 'The messages around this one are included so a moderator can review it.',
    detailLabel: 'Add details (optional)',
    send: 'Send report',
    sentTitle: 'Report sent.',
    sentBody: 'We review reports within 24 hours and will tell you the outcome in Activity.',
    policyLink: 'Content policy',
  },
  block: {
    title: 'Block @{{handle}}?',
    body: "You will not see each other's posts, comments, profiles or messages. They are not told.",
    confirm: 'Block',
    done: 'Blocked. Neither of you will see the other.',
  },
  // The development preview that draws each overlay from a fixture.
  preview: {
    title: 'Safety overlays',
    intro: 'The report sheet, the block dialog and the share menu, one open in each fixture.',
    shareAnchor: 'Share anchor',
  },
} as const;
