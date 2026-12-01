export const profile = {
  own: {
    avatarPending: 'Your new photo is being checked.',
    title: 'Profile',
    edit: 'Edit profile',
    settings: 'Settings',
  },
  tabs: {
    label: 'Your profile',
    running: 'Running',
    bookmarks: 'Bookmarks',
  },
  running: {
    private: 'Only you can see this',
    public: 'Public · listed as not verified',
    publicUnlisted: 'Public · no longer listed',
    filed: 'Filed · verified',
    emptyTitle: 'You are not running for anything yet.',
    emptyBody: 'Tap Run on an office to start a private plan.',
  },
  bookmarks: {
    emptyTitle: 'Nothing saved yet.',
    emptyBody: 'Bookmark an office and it stays here with its filing date.',
  },
  person: {
    documentTitle: 'Profile',
    holds: '{{office}}, {{place}}',
    fromFilings: 'Created from public filings',
    retired: 'This profile is no longer listed.',
    seats: 'Offices held',
    since: 'Since {{year}}',
    until: 'Until {{year}}',
    sinceUnknown: 'Start year not known yet',
    noSeats: 'Offices held are not known yet.',
  },
  notFound: {
    title: "We can't find that profile.",
    home: 'See your offices',
  },
  empty: {
    explore: 'Explore offices',
  },
  photo: {
    credit: 'Photo: {{credit}}, {{license}}.',
    creditNoLicense: 'Photo: {{credit}}.',
    creditUnknown: 'Photo credit not known yet.',
  },
} as const;
