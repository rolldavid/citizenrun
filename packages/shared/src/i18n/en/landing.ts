export const landing = {
  hero: {
    title: 'See who represents you.',
    line: '{{appName}} is the most comprehensive source for public offices.',
    explore: 'Explore the map',
    zip: 'Or start with your ZIP code',
    showOffices: 'Show offices',
  },
  steps: {
    explore: {
      label: 'Explore',
      title: 'Find the seat.',
      line: 'Tap an issue to see the offices behind it, and its heart to save it.',
    },
    offices: {
      label: 'Offices and people',
      title: 'See who holds it, and who’s running.',
      line: 'Every office has one clear page, with Run if you want the seat.',
    },
    campaigns: {
      label: 'Campaigns',
      title: 'Follow it in Campaigns.',
      line: 'Your offices and people, in a list only you can see.',
    },
    chats: {
      label: 'Chats',
      title: 'Talk it over in Chats.',
      line: 'Message a neighbor, start a group or join a community discussion.',
      lineWithoutDiscussions: 'Message a neighbor or start a group.',
    },
    activity: {
      label: 'Activity',
      title: 'Know when something changes.',
      line: 'New filings and conversations, each one tap away.',
    },
  },
  close: { title: 'Find your offices.' },
  nav: { explore: 'Explore', signIn: 'Sign in', signUp: 'Sign up' },
} as const;
