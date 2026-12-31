import { describe, expect, it } from 'vitest';
import {
  FL_ZEPHYRHILLS_COUNCIL,
  FL_ZEPHYRHILLS_COUNCIL_URL,
  SOURCE_IDS,
  isZephyrhillsElectionPageFresh,
  parseFlZephyrhillsCouncilHtml,
} from './fl-zephyrhills-council.ts';
import { rowCarriesContact } from './types.ts';

const DAY = '2026-12-30';

describe('fl-zephyrhills-council roster reader (CR-37)', () => {
  it('exports SOURCE_IDS and DirectorySource metadata for fl-zephyrhills-council', () => {
    expect(SOURCE_IDS).toEqual(['fl-zephyrhills-council']);
    expect(FL_ZEPHYRHILLS_COUNCIL.key).toBe('fl-zephyrhills-council');
    expect(FL_ZEPHYRHILLS_COUNCIL.state).toBe('FL');
    expect(FL_ZEPHYRHILLS_COUNCIL.url).toBe(FL_ZEPHYRHILLS_COUNCIL_URL);
  });

  it('parses 6 current service rows (5 Council Members + 1 separately elected Mayor), keeps President/Vice President as roles without extra seats, and NEVER assigns seat numbers from display order', () => {
    const html = `
      <html><body>
        <h1>Zephyrhills City Council</h1>
        <div class="council-member">
          <h3 class="name">Alice Rivera</h3>
          <p class="title">Mayor</p>
        </div>
        <div class="council-member">
          <h3 class="name">Devon Carter</h3>
          <p class="title">Council President</p>
        </div>
        <div class="council-member">
          <h3 class="name">Jordan Patel</h3>
          <p class="title">Council Vice President</p>
        </div>
        <div class="council-member">
          <h3 class="name">Morgan Ellis</h3>
          <p class="title">Council Member</p>
        </div>
        <div class="council-member">
          <h3 class="name">Taylor Brooks</h3>
          <p class="title">Council Member</p>
        </div>
        <div class="council-member">
          <h3 class="name">Casey Quinn</h3>
          <p class="title">Council Member</p>
        </div>
      </body></html>
    `;

    const read = parseFlZephyrhillsCouncilHtml(html, DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.rows).toHaveLength(6);
    const mayors = read.rows.filter((r) => r.officeTitle === 'Mayor');
    const council = read.rows.filter((r) => r.officeTitle === 'City Council Member');
    expect(mayors).toHaveLength(1);
    expect(council).toHaveLength(5);

    expect(mayors[0]).toMatchObject({
      holder: { full: 'Alice Rivera' },
      officeTitle: 'Mayor',
      seat: null,
      role: null,
      bodySize: 1,
    });

    const pres = council.find((r) => r.holder?.full === 'Devon Carter');
    const vp = council.find((r) => r.holder?.full === 'Jordan Patel');
    expect(pres?.role).toBe('Council President');
    expect(vp?.role).toBe('Council Vice President');

    // Seat numbers are NEVER assigned from HTML card display order!
    for (const member of council) {
      expect(member.seat).toBeNull();
      expect(member.bodySize).toBe(5);
      expect(rowCarriesContact(member)).toBe(false);
    }

    // Seat numbers ARE populated when supplied via an explicit certified-canvass crosswalk.
    const withCrosswalk = parseFlZephyrhillsCouncilHtml(html, DAY, {
      certifiedSeatByPerson: {
        'devon carter': 'Seat 2',
      },
    });
    expect(withCrosswalk.kind).toBe('ok');
    if (withCrosswalk.kind !== 'ok') return;
    expect(withCrosswalk.rows.find((r) => r.holder?.full === 'Devon Carter')?.seat).toBe('Seat 2');
    expect(withCrosswalk.rows.find((r) => r.holder?.full === 'Jordan Patel')?.seat).toBeNull();
  });

  it('rejects a stale 2025 election page returning HTTP 200 when refreshing a 2027 watch', () => {
    const stale2025Html = `
      <html>
        <head><title>2025 Municipal Election — City of Zephyrhills</title></head>
        <body>
          <h1>2025 Municipal Election Information</h1>
          <div class="council-member">
            <h3 class="name">Alice Rivera</h3>
            <p class="title">Mayor</p>
          </div>
        </body>
      </html>
    `;
    expect(isZephyrhillsElectionPageFresh(stale2025Html, 2027)).toBe(false);
    expect(isZephyrhillsElectionPageFresh(stale2025Html, 2025)).toBe(true);

    const rejected = parseFlZephyrhillsCouncilHtml(stale2025Html, DAY, {
      expectedElectionYear: 2027,
    });
    expect(rejected.kind).toBe('format');
  });
});
