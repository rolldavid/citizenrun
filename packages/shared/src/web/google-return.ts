// Signing in with Google on the web is a page of Google's own (D-1232). It sends the browser back here
// with the answer behind the '#', which no server is sent.
export const GOOGLE_RETURN = {
  path: '/sign-in/google',
  /** Where the page's first script keeps the answer for the app, once it has taken it out of the address. */
  held: '__googleReturn',
} as const;
