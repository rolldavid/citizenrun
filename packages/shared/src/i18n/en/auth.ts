export const auth = {
  welcome: {
    body: 'See what each office pays, what it decides and how many votes it takes. Then follow the people running, or run.',
  },
  methods: {
    title: 'Sign up or log in',
    body: 'One account for the app and the web. New here? The same button makes your account.',
    documentTitle: 'Sign up or log in',
    or: 'or',
    email: 'Continue with email',
    apple: 'Continue with Apple',
    google: 'Continue with Google',
    legal: '<terms>Terms</terms> · <privacy>Privacy policy</privacy>',
  },
  email: {
    label: 'Email',
    invalid: 'Enter an email address, like name@example.com.',
    refused: "That email can't be used here.",
    continue: 'Continue',
    needAddress: 'Enter your email',
    code: {
      subject: 'Your {{appName}} sign-in code',
      body: 'Your sign-in code is {{code}}. It expires in {{minutes}} minutes. If you did not ask for this code, you can ignore this email.',
    },
  },
  code: {
    title: 'Enter the 6-digit code',
    label: '6-digit code',
    verify: 'Continue',
    needCode: 'Enter the 6 digits',
    resend: 'Send a new code',
    resendIn_one: 'Send a new code in {{count}} second',
    resendIn_other: 'Send a new code in {{count}} seconds',
    resendLimited: 'Too many codes. Try again in {{minutes}} minutes.',
    changeEmail: 'Use a different email',
    sentTo: 'We sent a 6-digit code to {{email}}. It works for 10 minutes.',
    sentToStep: 'We sent it to {{email}}. It works for 10 minutes.',
    noEmail: {
      appleOrGoogle:
        'No email after a few minutes? Check your spam folder, go back and use Apple or Google, or try again tomorrow.',
      apple:
        'No email after a few minutes? Check your spam folder, go back and use Apple, or try again tomorrow.',
      google:
        'No email after a few minutes? Check your spam folder, go back and use Google, or try again tomorrow.',
      emailOnly: 'No email after a few minutes? Check your spam folder, or try again tomorrow.',
    },
    wrong: 'That code did not match. Try again or send a new one.',
    locked: 'Too many tries. Send a new code.',
    lockedShort: 'Too many tries',
    expired: 'That code has expired. Send a new one.',
    expiredShort: 'Code expired',
  },
  wait: {
    title: 'Setting up your account',
  },
  state: {
    title: 'Which state or territory do you live in?',
    body: 'We use this once to check that {{appName}} is offered there. It is not saved.',
    label: 'State or territory',
    placeholder: 'Pick one',
    continue: 'Continue',
    needState: 'Pick a state or territory',
  },
  agree: {
    title: 'Create your account',
    label: 'I agree to the <terms>Terms</terms> and the <privacy>Privacy Policy</privacy>',
    labelText: 'I agree to the Terms and the Privacy Policy',
    continue: 'Continue',
    needTick: 'Check the box to continue',
  },
  reauth: {
    title: 'Sign in again to continue',
    body: 'This keeps your account safe.',
    sendCode: 'Email me a code',
  },
  waiting: {
    tooOld:
      '“{{action}}” was over an hour ago, so it will not finish by itself. Press it again after you sign up.',
    failed: '“{{action}}” did not finish. {{reason}}',
  },
} as const;
