export const nudges = {
  after_run: {
    text: 'Get deadline alerts on your phone.',
  },
  after_follow_office: {
    text: 'Hear the moment someone files.',
  },
  messages_inbox: {
    text: 'Get replies the moment they arrive.',
  },
  after_post: {
    text: 'Shoot and post straight from your phone.',
  },
  activity_empty: {
    text: 'Turn on alerts in the app.',
  },
  right_rail: {
    text: 'Scan to get the app on your phone.',
  },
  button: 'Get the app',
  bar: {
    text: 'Deadline alerts, the camera and one-tap calendar are in the app.',
    // Said on a phone, whose width cuts the whole line.
    textShort: 'Get deadline alerts',
    button: 'Get the app',
  },
  public: {
    signUp: 'Sign up',
    openInApp: 'Open in app',
  },
  qr: {
    label: 'QR code that opens {{appName}} on your phone',
    text: 'Scan with your phone’s camera.',
  },
  storeBadges: {
    apple: 'Download on the App Store',
    google: 'Get it on Google Play',
  },
} as const;
