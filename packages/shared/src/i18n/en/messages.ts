export const messages = {
  title: 'Chats',
  new: 'New chat',
  filters: {
    label: 'Kinds of chats',
    all: 'All',
    dm: 'DMs',
    group: 'Groups',
    discussion: 'Discussions',
  },
  pane: {
    empty: 'Choose a conversation',
    campaigns: 'Campaigns',
  },
  share: { title: 'Send to', send: 'Send in a message' },
  sharedPage: {
    office: 'An office',
    person: 'A person',
    user: 'A profile',
    open: 'Open the page',
  },
  thread: {
    seen: 'Seen',
    waiting: 'Waiting for them to accept.',
    closed: "You can't message this account.",
    unavailable: 'Chats between two people are not available right now.',
    onlyRead:
      'New messages between two people are not available right now. You can read this chat.',
    notFound: 'This conversation is not available.',
    noAccess: 'You no longer have access to this group.',
    announce: 'New message from {{name}}.',
    unverified: 'Not verified as a candidate',
  },
} as const;
