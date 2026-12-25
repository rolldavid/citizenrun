import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { NotificationsCursorSchema } from './groups.ts';

const HEAD = '01890000-0000-7000-8000-000000000001';

function cursorOf(day: string): string {
  return Buffer.from(JSON.stringify({ h: HEAD, d: day })).toString('base64url');
}

describe('the Activity cursor', () => {
  it('a day whose window starts before the first id is an invalid cursor', () => {
    for (const day of ['1970-01-06', '1970-01-01', '1969-12-31', '0001-01-01']) {
      expect(() => decodeCursor(NotificationsCursorSchema, cursorOf(day))).toThrow(
        expect.objectContaining({ code: 'invalid_cursor' }),
      );
    }
  });

  it('reads the first day with a whole window, and a day of today', () => {
    for (const day of ['1970-01-07', '2026-12-24']) {
      const cursor = encodeCursor(NotificationsCursorSchema, { h: HEAD, d: day });
      expect(decodeCursor(NotificationsCursorSchema, cursor)).toEqual({ h: HEAD, d: day });
    }
  });
});
