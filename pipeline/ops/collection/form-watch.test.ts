import { describe, expect, it } from 'vitest';
import { expiringCalendarLines, formWatchLines, PA_2027_NOTICES } from './form-watch.ts';

describe('Pennsylvania county packet review prompts', () => {
  it('keeps official notices scoped to one county and one stage', () => {
    const scope = PA_2027_NOTICES.map((n) => [n.geoid, new URL(n.url).host, n.stage]);
    expect(scope).toEqual([
      ['42011', 'www.berkspa.gov', 'primary guidance'],
      ['42017', 'www.buckscounty.gov', 'primary petitions'],
      ['42003', 'www.alleghenycounty.us', 'primary petitions'],
      ['42017', 'www.buckscounty.gov', 'independent papers'],
    ]);
    for (const n of PA_2027_NOTICES) {
      expect(n.publisher).toContain(n.county);
      expect(n.url).toMatch(/^https:\/\/www\.[a-z]+\.(?:gov|us)\/[^?#]+$/);
      expect(n.evidence).toContain(n.release === 'on request' ? 'upon request' : n.release);
    }
  });

  it('prints only guidance, without implying a current download or an exact release day', () => {
    const january = formWatchLines('2027-01-02').join('\n');
    expect(january).toContain('primary guidance | January | Review this month');
    expect(january).toContain('primary petitions | end of January | Review this month');
    expect(january).toContain('primary petitions | February | Upcoming');
    expect(january).toContain('independent papers | on request | Issuer only');
    expect(january).toContain('revised notice');
    expect(january).toContain('SHA-256');
    expect(january).not.toMatch(/https?:|2027-\d{2}-|deadline/i);
    for (const n of PA_2027_NOTICES) expect(january).not.toContain(n.evidence);
    const february = formWatchLines('2027-02-01').join('\n');
    expect(february).toContain('end of January | Recheck issuer');
    expect(february).toContain('February | Review this month');
  });

  it('retires each line separately and withholds historical, invalid or future-cycle prompts', () => {
    expect(formWatchLines('2027-03-09').join('\n')).toContain('primary petitions');
    expect(formWatchLines('2027-03-10').join('\n')).not.toContain('primary');
    expect(formWatchLines('2027-08-02').join('\n')).toContain('independent papers');
    for (const day of ['2026-12-20', '2027-02-30', '2027-08-03', '2028-01-01', '']) {
      expect(formWatchLines(day)).toEqual([]);
    }
  });

  it('flags finance calendars expiring within 60 days while omitting future calendars', () => {
    const out = expiringCalendarLines(
      [
        { scope: 'CA', sourceId: 'ca-calaccess', lastDueDate: '2028-01-31' },
        { scope: 'MN', sourceId: 'mn-cfb', lastDueDate: '2027-02-01' },
        { scope: 'VT', sourceId: 'vt-sos', lastDueDate: '2026-12-15' },
      ],
      '2026-12-24',
    ).join('\n');
    expect(out).not.toContain('| CA |');
    expect(out).toContain('| MN | mn-cfb | 2027-02-01 | Expires in 39d |');
    expect(out).toContain('| VT | vt-sos | 2026-12-15 | Expired (9d ago) |');
  });
});
