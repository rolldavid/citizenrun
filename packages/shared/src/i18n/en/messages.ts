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
    body: 'Pick a chat on the left or join a discussion from a campaign.',
    campaigns: 'Campaigns',
  },
  share: { title: 'Send to', send: 'Send in a message' },
  thread: {
    seen: 'Seen',
    newActive: 'This starts a conversation.',
    newRequest: "They don't follow you, so this goes to their requests as text only.",
    waiting: 'Waiting for them to accept.',
    closed: "You can't message this account.",
    notFound: 'This conversation is not available.',
    announce: 'New message from {{name}}.',
    unverified: 'Not verified as a candidate.',
  },
  helpOffer: { firstMessage: "I'd like to help with your campaign" },
} as const;
