// SCR-system-suspended: "once per visit" is a flag in memory, never stored.
let continuedFor: string | null = null;

/** Whether this account pressed Continue on the suspended screen during this visit. */
export function hasContinued(userId: string): boolean {
  return continuedFor === userId;
}

export function markContinued(userId: string): void {
  continuedFor = userId;
}

/** Forgets the visit's Continue. Called by tests. */
export function resetSuspensionVisit(): void {
  continuedFor = null;
}
