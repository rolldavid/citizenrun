export function newSnapshotAction(
  stale: boolean,
  atTop: boolean,
  alreadyRequested: boolean,
): 'none' | 'loadNow' | 'showPill' {
  if (!stale) return 'none';
  if (!atTop) return 'showPill';
  return alreadyRequested ? 'none' : 'loadNow';
}
