import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BRAND } from '@citizenrun/shared';
import {
  CALENDAR_FEED_FILE,
  calendarTokenHash,
  feedUrls,
  newCalendarToken,
  uidHost,
} from './calendar-token.ts';

// L-calendar-token.
const TOKEN_43 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_x';

// The brand's domain as the brand module types it before OI-domain: a string or null.
function brandDomain(): string | null {
  return BRAND.domain;
}

describe('L-calendar-token', () => {
  it('a token is 43 base64url characters', () => {
    const first = newCalendarToken();
    const second = newCalendarToken();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(first, 'base64url')).toHaveLength(32);
    expect(first).not.toBe(second);
  });

  it('the hash is the lower-case hex SHA-256 of the token', () => {
    const token = newCalendarToken();
    const expected = createHash('sha256').update(token, 'utf8').digest('hex');
    expect(calendarTokenHash(token)).toBe(expected);
    expect(calendarTokenHash(token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('feed URLs', () => {
    expect(feedUrls('https://app.example.test', TOKEN_43)).toEqual({
      url: `https://app.example.test/v1/calendar/${TOKEN_43}.ics`,
      webcalUrl: `webcal://app.example.test/v1/calendar/${TOKEN_43}.ics`,
    });
    expect(feedUrls('http://localhost:8081', TOKEN_43)).toEqual({
      url: `http://localhost:8081/v1/calendar/${TOKEN_43}.ics`,
      webcalUrl: `webcal://localhost:8081/v1/calendar/${TOKEN_43}.ics`,
    });
  });

  it('the file pattern', () => {
    expect(TOKEN_43).toHaveLength(43);
    expect(CALENDAR_FEED_FILE.exec(`${TOKEN_43}.ics`)?.[1]).toBe(TOKEN_43);
    expect(CALENDAR_FEED_FILE.test(`${newCalendarToken()}.ics`)).toBe(true);
    expect(CALENDAR_FEED_FILE.test(`${TOKEN_43.slice(1)}.ics`)).toBe(false);
    expect(CALENDAR_FEED_FILE.test(`${TOKEN_43}a.ics`)).toBe(false);
    expect(CALENDAR_FEED_FILE.test(`${TOKEN_43}.ICS`)).toBe(false);
    expect(CALENDAR_FEED_FILE.test(`${TOKEN_43.slice(1)}+.ics`)).toBe(false);
    expect(CALENDAR_FEED_FILE.test(`${TOKEN_43.slice(1)}/.ics`)).toBe(false);
    expect(CALENDAR_FEED_FILE.test(TOKEN_43)).toBe(false);
  });

  it("the UID host falls back to PUBLIC_URL's hostname while the domain is null", () => {
    for (const url of ['https://app.example.test', 'http://localhost:8081']) {
      expect(uidHost(url)).toBe(brandDomain() ?? new URL(url).hostname);
    }
  });
});
