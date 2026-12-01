import { describe, expect, it } from 'vitest';
import { isValidTimeZone } from './zone.ts';

describe('isValidTimeZone', () => {
  it('accepts zone names Intl knows', () => {
    for (const zone of ['America/New_York', 'Pacific/Kiritimati', 'UTC', 'Etc/GMT+5']) {
      expect(isValidTimeZone(zone), zone).toBe(true);
    }
  });

  it('refuses unknown names, empty text, spaces and names over 64 characters', () => {
    for (const zone of [
      'Not/AZone',
      '',
      'America/New York',
      'a'.repeat(65),
      'America/New_York\n',
    ]) {
      expect(isValidTimeZone(zone), JSON.stringify(zone)).toBe(false);
    }
  });
});
