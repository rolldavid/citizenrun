import { describe, expect, it } from 'vitest';
import {
  SOURCE_IDS,
  UT_DEMOCRATIC_COUNTY_OFFICERS,
  parseUtDemocraticCountyOfficers,
  utPartyPeriod,
} from './ut-party-batch1.ts';

function buildUtFixture(): string {
  const counties = [
    [
      'Beaver',
      [
        ['Chair', 'Alice Example'],
        ['Vice Chair', 'Bob Sample'],
      ],
    ],
    [
      'Box Elder',
      [
        ['Chair', 'Carol Tester'],
        ['Vice Chair', 'David Mock'],
        ['Secretary', 'Eve Fixture'],
      ],
    ],
    [
      'Cache',
      [
        ['Chair', 'Frank Demo'],
        ['Treasurer', 'Grace Alpha'],
      ],
    ],
    [
      'Carbon',
      [
        ['Chair', 'Henry Beta'],
        ['Secretary/Treasurer', 'Irene Gamma'],
      ],
    ],
    [
      'Davis',
      [
        ['Chair', 'Jack Delta'],
        ['First Vice Chair', 'Kate Epsilon'],
      ],
    ],
    [
      'Iron',
      [
        ['Chair', 'Liam Zeta'],
        ['Second Vice Chair', 'Mia Eta'],
      ],
    ],
    [
      'Summit',
      [
        ['Chair', 'Noah Theta'],
        ['Vice Chair', 'Olivia Iota'],
      ],
    ],
    [
      'Weber',
      [
        ['Chair', 'Paul Kappa'],
        ['Vice Chair', 'Vacant'],
      ],
    ],
  ] as const;

  const blocks = counties
    .map(
      ([county, officers]) => `
      <div class="fe-block"><h3>${county}</h3></div>
      <div class="fe-block">
        <ul><li class="accordion-item">
          <div class="accordion-item__description">
            ${officers.map(([role, name]) => `<p>${role} - <a href="mailto:test@example.org">${name}</a></p>`).join('')}
          </div>
        </li></ul>
      </div>`,
    )
    .join('\n');
  return `<!doctype html><html><head><title>County Parties — Utah Democratic Party</title></head><body>${blocks}</body></html>`;
}

describe('ut-party-batch1', () => {
  it('parses sitting Utah county party officers and skips vacancies and mailto hrefs', () => {
    expect(SOURCE_IDS).toEqual(['ut-democratic-county-officers']);
    expect(utPartyPeriod('2026-12-23')).toBe(true);
    const res = parseUtDemocraticCountyOfficers(buildUtFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(UT_DEMOCRATIC_COUNTY_OFFICERS.key);
    expect(res.rows).toHaveLength(16);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.every((r) => !r.quote.includes('@'))).toBe(true);
    expect(
      res.rows.find((r) => r.seat === 'Weber County' && /Vice Chair/i.test(r.officeTitle ?? '')),
    ).toBeUndefined();
  });
});
