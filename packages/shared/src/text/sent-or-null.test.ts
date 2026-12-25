import { describe, expect, it } from 'vitest';
import { sentOrNull } from './sent-or-null.ts';

describe('sentOrNull', () => {
  it('keeps what was sent and reads a field that was not sent as null', () => {
    const older: { endedOn?: string | null } = {};
    expect(sentOrNull(older.endedOn)).toBeNull();
    expect(sentOrNull(null)).toBeNull();
    expect(sentOrNull('2026-06-30')).toBe('2026-06-30');
    expect(sentOrNull(0)).toBe(0);
    expect(sentOrNull('')).toBe('');
  });
});
