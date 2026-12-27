// The share window and the controls that open it.
export const share = {
  button: 'Share',
  buttonNamed: 'Share {{name}}',
  sheet: {
    label: 'Share',
    note: 'Say something (optional)',
    main: 'Share to your followers',
    message: 'Send in a message',
    copy: 'Copy link',
    more: 'More',
    cardFailed: 'The card did not load.',
  },
  // The same thing shared before: within a week the window leads to it, later a new share replaces it.
  earlier: {
    today: 'You shared this today.',
    on: 'You shared this on {{day}}.',
    replaces: 'You shared this on {{date}}. A new share takes its place.',
    see: 'See your share',
  },
  // Why a thing cannot go to followers now. Its link can always be copied.
  refused: {
    underReview: 'This is being checked, so it cannot go to followers now. The link still works.',
    notRecorded:
      'This vote is worked out from the result, so it cannot go to followers. The link still works.',
    notShareable: 'This cannot go to followers. The link still works.',
    paused: 'Sharing to followers is paused now. The link still works.',
  },
  // Asked of a visitor at the main button, in the same window.
  account: {
    title: 'Share with your followers',
    body: 'You need an account for that. The card will be here when you come back.',
    bodyWords: 'You need an account for that. Your words will be here when you come back.',
    main: 'Sign up or log in',
    back: 'Not now',
  },
  offline: 'You are offline. Nothing is lost.',
  // In a thread, for something shared that this version of the app does not know.
  unknownItem: 'This version of the app cannot show this yet.',
  done: 'Shared with your followers',
  see: 'See it',
};
