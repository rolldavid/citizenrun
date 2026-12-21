export const messages = {
  title: 'Messages',
  new: 'New message',
  tabs: {
    label: 'Message boxes',
    inbox: 'Inbox',
    requests: 'Requests',
  },
  pane: { empty: 'Pick a conversation.' },
  preview: {
    photo: 'Photo',
    sharedPost: 'Shared a post',
    sharedOffice: 'Shared an office',
    sharedPerson: 'Shared a profile',
    sharedUser: 'Shared a profile',
    hidden: 'Hidden message',
    you: 'You: {{text}}',
  },
  share: { title: 'Send to' },
  picker: {
    search: 'Search by name or handle',
    none: 'No accounts found.',
  },
  empty: {
    title: 'No messages yet.',
    body: 'Message someone from their profile.',
  },
  requests: {
    note: 'Requests are text only. The sender is not told whether you saw them.',
    emptyTitle: 'No requests.',
    emptyBody: "Messages from people you don't follow show up here.",
  },
} as const;
