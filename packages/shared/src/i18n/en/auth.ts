export const auth = {
  // The words beside each step of sign-up on a wide window.
  hero: {
    start: {
      title: 'See who represents you.',
    },
    photo: {
      title: 'Put a face to your name.',
    },
    handle: {
      title: 'The name people will look for you by.',
    },
    issues: {
      title: 'Start with what matters to you.',
    },
    location: {
      title: 'One ZIP code, many elected offices.',
    },
    offices: {
      schoolBoard: 'School board',
      cityCouncil: 'City council',
      sheriff: 'Sheriff',
    },
  },
  methods: {
    title: 'Sign up or sign in',
    chatTitle: 'Sign in to chat',
    reason: {
      campaigns: 'Sign in to see your campaigns.',
      chats: 'Sign in to see your chats.',
      activity: 'Sign in to see your activity.',
      profile: 'Sign in to see your profile.',
      settings: 'Sign in to see your settings.',
      discussion: 'Anyone signed in can join this discussion.',
      seeDiscussion: 'Sign in to see this discussion.',
      discuss:
        'Anyone signed in can join. Other members will see your name when you send a message.',
    },
    documentTitle: 'Sign up or sign in',
    passkey: 'Continue with passkey',
    email: 'Continue with email',
    apple: 'Continue with Apple',
    google: 'Continue with Google',
    legal:
      'By continuing, you agree to the <terms>Terms</terms> and the <privacy>Privacy Policy</privacy>.',
  },
  emailReminder: {
    text: 'Add an email in case you lose your passkey.',
    go: 'Add email',
  },
  passkey: {
    create: 'Create account',
    signIn: 'Sign in',
  },
  email: {
    label: 'Email',
    invalid: 'Enter an email address, like name@example.com.',
    refused: "That email can't be used here.",
    continue: 'Continue',
    needAddress: 'Enter your email',
    code: {
      subject: 'Your {{appName}} sign-in code',
      // The plain text only: the page of the email shows the code alone, large.
      said: 'Your sign-in code is {{code}}.',
      body: 'It expires in {{minutes}} minutes. If you did not ask for this code, you can ignore this email.',
    },
  },
  code: {
    title: 'Check your email',
    label: '6-digit code',
    verify: 'Continue',
    needCode: 'Enter the 6 digits',
    resend: 'Send a new code',
    resendIn_one: 'Send a new code in {{count}} second',
    resendIn_other: 'Send a new code in {{count}} seconds',
    resendLimited: 'Too many codes. Try again in {{minutes}} minutes.',
    changeEmail: 'Use a different email',
    sentTo: 'We sent a 6-digit code to {{email}}.',
    sentToStep: 'We sent a code to {{email}}.',
    noEmail: {
      appleOrGoogle:
        'No email after a few minutes? Check your spam folder, go back and use Apple or Google, or\u00a0try\u00a0again\u00a0tomorrow.',
      apple:
        'No email after a few minutes? Check your spam folder, go back and use Apple, or\u00a0try\u00a0again\u00a0tomorrow.',
      google:
        'No email after a few minutes? Check your spam folder, go back and use Google, or\u00a0try\u00a0again\u00a0tomorrow.',
      emailOnly:
        'No email after a few minutes? Check your spam folder, or\u00a0try\u00a0again\u00a0tomorrow.',
    },
    wrong: 'That code did not match. Try again or send a new one.',
    locked: 'Too many tries. Send a new code.',
    lockedShort: 'Too many tries',
    expired: 'That code has expired. Send a new one.',
    expiredShort: 'Code expired',
  },
  wait: {
    title: 'Setting up your account',
    signingIn: 'Signing you in',
  },
  state: {
    title: 'Which state or territory do you live in?',
    body: 'We use this once to check that {{appName}} is offered there. It is not saved.',
    label: 'State or territory',
    placeholder: 'Pick one',
    continue: 'Continue',
    needState: 'Pick a state or territory',
  },
  reauth: {
    title: 'Sign in again to continue',
    sendCode: 'Email me a code',
    lost: 'I lost my passkey',
  },
  lost: {
    title: 'New way to sign in',
    when: 'It works after 7 days.',
    passkey: 'New passkey',
    email: 'Email',
  },
  requested: {
    title: 'A new way to sign in was requested.',
    body: 'Not you? Sign in with your passkey.',
    signIn: 'Sign in',
  },
  waiting: {
    tooOld:
      '“{{action}}” was over an hour ago, so it will not finish by itself. Press it again after you sign up.',
    failed: '“{{action}}” did not finish. {{reason}}',
    discussFull: 'This discussion is full.',
    discussPaused: 'Joining discussions is paused right now. Try again later.',
  },
} as const;
