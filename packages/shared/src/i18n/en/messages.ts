export const messages = {
  title: 'Chats',
  new: 'New chat',
  requests: 'Requests',
  filters: {
    label: 'Kinds of chats',
    all: 'All',
    dm: 'DMs',
    group: 'Groups',
    discussion: 'Discussions',
  },
  pane: {
    empty: 'Choose a conversation',
    body: 'Pick a chat on the left or start a new one.',
    campaigns: 'Campaigns',
  },
  share: { title: 'Send to', send: 'Send in a message' },
  sharedPage: { office: 'An office', person: 'A person', open: 'Open the page' },
  thread: {
    seen: 'Seen',
    newActive: 'This starts a conversation.',
    newRequest: "They don't follow you, so this goes to their requests as text only.",
    waiting: 'Waiting for them to accept.',
    closed: "You can't message this account.",
    unavailable: 'Chats between two people are not available right now.',
    onlyRead:
      'New messages between two people are not available right now. You can read this chat.',
    notFound: 'This conversation is not available.',
    noAccess: 'You no longer have access to this group.',
    announce: 'New message from {{name}}.',
    unverified: 'Not verified as a candidate.',
  },
  helpOffer: { firstMessage: "I'd like to help with your campaign" },
} as const;
