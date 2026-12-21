import { expect, it } from 'vitest';
import { newSnapshotAction } from './new-snapshot';
it('reloads a stale feed once at its top and offers a pill below it', () => {
  expect(newSnapshotAction(false, false, false)).toBe('none');
  expect(newSnapshotAction(true, true, false)).toBe('loadNow');
  expect(newSnapshotAction(true, true, true)).toBe('none');
  expect(newSnapshotAction(true, false, true)).toBe('showPill');
});
