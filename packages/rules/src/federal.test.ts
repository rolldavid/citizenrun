import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { federalNotices } from './index.ts';

describe('federalNotices', () => {
  it('the Hatch Act notice is grounded', () => {
    const notice = federalNotices.hatchAct;
    expect(notice.citation).toBe('5 U.S.C. 7323(a)(3)');
    const parsed = parseSafeUrl(notice.sourceUrl, SOURCE_URL_MAX);
    expect(parsed).not.toBeNull();
    expect(parsed?.domain).toBe('uscode.house.gov');
    expect(notice.quote).toContain('candidate for election to a partisan political office');
    expect(notice.validFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const from = new Date(`${notice.validFrom}T00:00:00Z`);
    expect(Number.isNaN(from.getTime())).toBe(false);
    expect(from.toISOString().slice(0, 10)).toBe(notice.validFrom);
    expect(notice.validFrom < '2026-01-01').toBe(true);
    expect(notice.validTo).toBeNull();
  });
});
