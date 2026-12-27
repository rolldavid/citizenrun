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
    // Said before a new share takes the place of an old one.
    replaces:
      'You shared this on {{date}}. Sharing it again takes that share away, with its likes and comments.',
    // The words of the earlier share, under the sentence.
    quote: '“{{note}}”',
    // Words written now, where the earlier share stands with others or with none.
    wordsKept: 'What you wrote now is not in it. It stays here.',
    see: 'See your share',
    again: 'Share again',
  },
  // Why a thing cannot go to followers now. Its link can always be copied.
  refused: {
    underReview: 'This is being checked, so it cannot go to followers now. The link still works.',
    notRecorded:
      'This vote is worked out from the result, so it cannot go to followers. The link still works.',
    notShareable: 'This cannot go to followers. The link still works.',
    paused: 'Sharing to followers is paused now. The link still works.',
    // Also said of what a block hides, so nobody can tell the two apart.
    notFound: 'This is not here. It may have been removed.',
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
  // No answer came in time.
  unknown: "We don't know yet if it was shared. Try again to find out. It is never shared twice.",
  // Names a tile of a grid until its card's own words have come.
  tile: 'What {{name}} shared',
  // In a thread, under the words of a shared card.
  by: 'Shared by @{{handle}}',
  // In a thread, for something shared that this version of the app does not know.
  unknownItem: 'This version of the app cannot show this yet.',
  done: 'Shared with your followers',
  posting: 'Posting. Your followers see it in a moment.',
  see: 'See it',
};
