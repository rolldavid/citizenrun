// The words round the way into private chats: at the first one, on a new device, and the reminder.
export const unlock = {
  person: 'Nobody but you and {{name}} can ever see this chat.',
  group: 'Nobody but you and your group can ever see this chat.',
  continue: 'Continue',
  notNow: 'Not now',
  locked: 'Your chats are locked',
  open: 'Open my chats',
  // After a sign-in with the passkey of another device.
  here: 'Open your chats here?',
  openHere: 'Open',
  start: 'Start private chats',
  // They were logged out from somewhere else, and no passkey opens them here. Another place of theirs asks
  // "Open your chats in …?", and after that day these are lost.
  sayYes: 'To open them, say yes where your chats are open.',
  sayYesBefore: 'To open them, say yes where your chats are open, before {{when}}.',
  over: "Your old chats can't be opened anymore",
  // The passkey gives no secret: another one may, or none does in this browser.
  cannotThis: "This passkey doesn't work for private chats. Try another one.",
  cannotHere: "Passkeys don't work for private chats here. Try somewhere else.",
  // The server opens none for a moment. The button under it tries again.
  notNowHere: "Your chats can't be opened right now.",
  scan: 'or scan with your phone',
  startOver: 'Start over',
  startOverTitle: 'Start over without your old chats?',
  startsOver: 'Your chats start over at {{time}}.',
  keep: "Don't lose your chats",
  keepThem: 'Keep them',
  email: 'Add an email in case you lose your passkey',
  addEmail: 'Add email',
} as const;
