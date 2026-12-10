export const profile = {
  own: {
    avatarPending: 'Your new photo is being checked.',
    bioHeld: 'Your bio is being reviewed. Only you can see it for now.',
    title: 'Profile',
    edit: 'Edit profile',
    settings: 'Settings',
  },
  tabs: {
    label: 'Your profile',
    posts: 'Posts',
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
  posts: {
    emptyTitle: 'No posts yet.',
    emptyBody: 'Share a photo or a video from where you live.',
    create: 'Create a post',
  },
  stats: {
    posts_one: '{{count, number}} post',
    posts_other: '{{count, number}} posts',
    followers_one: '{{count, number}} follower',
    followers_other: '{{count, number}} followers',
    following: '{{count, number}} following',
  },
  followers: {
    title: 'Followers',
    none: 'No followers yet.',
  },
  following: {
    title: 'Following',
    none: 'Not following anyone yet.',
  },
  follows: {
    capped: 'Showing the first 1,000.',
  },
  user: {
    running: 'Running for',
    runningLine: '{{status}} · {{line}}',
    filed: 'Filed',
    blocked: 'You blocked this account.',
    unblock: 'Unblock',
    noPosts: 'No posts yet.',
    notFound: 'This account is not available.',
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
    posts: 'Posts that tag {{name}}',
    noPosts: 'No posts tag this person yet.',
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
