// The session the live updates run in. What was noted in one (a limit, a gap, a timer) says nothing in
// the next, which may be another person's on this device.

let session = 0;

/** Holds on to the session as it is now; the answer says whether it is still that one. */
export function holdLive(): () => boolean {
  const own = session;
  return () => own === session;
}

/** The session is over: a sign-out, or another person in its place. */
export function endLive(): void {
  session += 1;
}
