export const messages = {
  title: 'Messages',
  new: 'New message',
  tabs: {
    label: 'Message boxes',
    inbox: 'Inbox',
    requests: 'Requests',
  },
  pane: {
    empty: 'Pick a conversation',
    body: 'Or start one with someone running where you live.',
  },
  preview: {
    photo: 'Photo',
    sharedPost: 'Shared a post',
    sharedOffice: 'Shared an office',
    sharedPerson: 'Shared a profile',
    sharedUser: 'Shared a profile',
    hidden: 'Hidden message',
    you: 'You: {{text}}',
  },
  share: { title: 'Send to', send: 'Send in a message' },
  picker: {
    search: 'Search by name or handle',
    none: 'No accounts found.',
  },
  empty: {
    title: 'No messages yet.',
    body: "Message someone from their profile, or tap I'll help on a candidate.",
  },
  requests: {
    note: 'Requests are text only. The sender is not told whether you saw them.',
    emptyTitle: 'No requests.',
    emptyBody: "Messages from people you don't follow show up here.",
  },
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
