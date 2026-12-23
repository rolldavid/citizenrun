import { describe, expect, it } from 'vitest';
import {
  MA_DEMOCRATIC_LOCAL_COMMITTEE_CHAIRS,
  MA_DEMOCRATIC_STATE_COMMITTEE,
  MA_REPUBLICAN_LOCAL_COMMITTEE_CHAIRS,
  MA_REPUBLICAN_STATE_COMMITTEE,
  SOURCE_IDS,
  maPartyPeriod,
  parseMassDemsLocalChairs,
  parseMassDemsStateCommittee,
  parseMassGopLocalChairs,
  parseMassGopStateCommittee,
} from './ma-party-batch1.ts';

function buildMassDemsTwcFixture(): string {
  const towns = [
    [
      'Abington',
      [
        '<strong>Alice Example,</strong> Chair | <a href="mailto:alice@example.org">alice@example.org</a>',
      ],
    ],
    [
      'Acton',
      ['<strong>Bob Sample,</strong> Chair | <a href="mailto:bob@example.org">bob@example.org</a>'],
    ],
    [
      'Adams',
      [
        '<strong>Carol Tester,</strong> Co-Chair | <a href="mailto:carol@example.org">carol@example.org</a>',
      ],
    ],
    [
      'Agawam',
      [
        '<strong>David Mock,</strong> Chair | <a href="mailto:david@example.org">david@example.org</a>',
      ],
    ],
    [
      'Amesbury',
      [
        '<strong>Eve Fixture,</strong> Chair | <a href="mailto:eve@example.org">eve@example.org</a>',
      ],
    ],
    [
      'Amherst',
      [
        '<strong>Frank Demo,</strong> Chair | <a href="mailto:frank@example.org">frank@example.org</a>',
      ],
    ],
    [
      'Andover',
      [
        '<strong>Grace Alpha,</strong> Chair | <a href="mailto:grace@example.org">grace@example.org</a>',
      ],
    ],
    [
      'Arlington',
      [
        '<strong>Henry Beta,</strong> Chair | <a href="mailto:henry@example.org">henry@example.org</a>',
      ],
    ],
    [
      'Ashland',
      [
        '<strong>Irene Gamma,</strong> Chair | <a href="mailto:irene@example.org">irene@example.org</a>',
      ],
    ],
    [
      'Boston',
      [
        '<strong>Jack Delta,</strong> Ward 1 Co-Chair | <a href="mailto:jack@example.org">jack@example.org</a>',
        '<strong>Kate Epsilon,</strong> Ward 2 Chair | <a href="mailto:kate@example.org">kate@example.org</a>',
        '<strong>Vacant,</strong> Ward 3 Chair | <a href="mailto:vacant@example.org">vacant@example.org</a>',
      ],
    ],
  ] as const;

  const blocks = towns
    .map(
      ([town, items]) =>
        `<div data-field="title"><h5>${town}</h5></div><div data-field="value"><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul></div>`,
    )
    .join('\n');
  return `<!doctype html><html><head><title>Town and Ward Committees</title></head><body>${blocks}</body></html>`;
}

function buildMassGopRtcFixture(): string {
  const towns = [
    ['Abington', 'Alice Example'],
    ['Acton', 'Bob Sample'],
    ['Acushnet', 'Carol Tester'],
    ['Adams', 'John, JR Mock'],
    ['Agawam', 'Eve Fixture'],
    ['Alford', 'No organized committee'],
    ['Amesbury', 'Hon. Frank Demo'],
    ['Amesbury (Ward 1)', 'Grace Alpha'],
    ['Amherst', 'Henry Beta'],
    ['Andover', 'Irene Gamma'],
    ['Arlington', 'Jack Delta'],
    ['Ashland', 'Rev. Kate Epsilon'],
  ] as const;

  const cards = towns
    .map(([town, chair]) =>
      chair === 'No organized committee'
        ? `<div><h3>${town}</h3><p>No organized committee</p></div>`
        : `<div><h3>${town}</h3><p class="rtc-chair">${chair}</p><p class="rtc-email"><a href="mailto:test@example.org">test@example.org</a></p></div>`,
    )
    .join('\n');
  return `<!doctype html><html><head><title>City, Town, &amp; Ward Committees - Massachusetts GOP</title></head><body><h3>Contact your local committee</h3>${cards}</body></html>`;
}

function buildMassGopStateCommitteeFixture(): string {
  const districts = [
    ['First Essex', 'Rep. Alice Example', 'Bob Sample'],
    ['Second Essex', 'Carol Tester', 'David Mock'],
    ['First Middlesex', 'Eve Fixture', 'Frank Demo'],
    ['Second Middlesex', 'Grace Alpha', 'Henry Beta'],
    ['First Suffolk', 'Irene Gamma', 'Jack Delta'],
  ] as const;

  const leaderHtml = `
    <div class="committee-leadership-section">
      <div><p>Chairman</p><h3>Kate Epsilon</h3></div>
      <div><p>Vice Chairman</p><h3>Dr. Liam Zeta</h3></div>
    </div>`;
  const membersHtml = `<div class="committee-members-section">${districts
    .map(
      ([dist, a, b]) =>
        `<div><h3>${dist}</h3><div><strong>${a}</strong><a href="mailto:a@example.org">a@example.org</a></div><div><strong>${b}</strong><a href="mailto:b@example.org">b@example.org</a></div></div>`,
    )
    .join('\n')}</div>`;
  return `<!doctype html><html><head><title>State Committee - Massachusetts GOP</title></head><body>${leaderHtml}${membersHtml}</body></html>`;
}

function buildElectionStatsFixture(office: string, prefix: string): string {
  const rows: readonly (readonly [string, string])[] = [
    ['First Essex', `${prefix} Alice Example won against no opponents.`],
    ['Second Essex', `${prefix} Bob Sample won (58%) against 1 opponent.`],
    ['First Middlesex', `${prefix} Carol Tester won against no opponents.`],
    ['Second Middlesex', `${prefix} David Mock won (62%) against 2 opponents.`],
    ['First Suffolk', `${prefix} Eve Fixture won against no opponents.`],
  ];
  const trs = rows
    .map(
      ([dist, summary]) =>
        `<tr><td>2024</td><td>${office}</td><td>${dist}</td><td>Democratic Primary</td><td>${summary}</td></tr>`,
    )
    .join('\n');
  const repRow = `<tr><td>2024</td><td>${office}</td><td>First Essex</td><td>Republican Primary</td><td>Other Candidate won against no opponents.</td></tr>`;
  return `<!doctype html><html><body><table id="search_results_table"><tbody>${trs}${repRow}</tbody></table></body></html>`;
}

describe('ma-party-batch1', () => {
  it('declares all four Massachusetts party source IDs', () => {
    expect(SOURCE_IDS).toEqual([
      'ma-democratic-local-committee-chairs',
      'ma-republican-local-committee-chairs',
      'ma-republican-state-committee',
      'ma-democratic-state-committee',
    ]);
    expect(maPartyPeriod('2026-12-23')).toBe(true);
    expect(maPartyPeriod('2023-01-01')).toBe(false);
  });

  it('parses MassDems local town/ward chairs and drops vacant seats and email links', () => {
    const res = parseMassDemsLocalChairs(buildMassDemsTwcFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(MA_DEMOCRATIC_LOCAL_COMMITTEE_CHAIRS.key);
    expect(res.rows).toHaveLength(11);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.every((r) => !r.quote.includes('@'))).toBe(true);
    const ward1 = res.rows.find((r) => r.seat === 'Boston — Ward 1');
    expect(ward1?.holder?.full).toBe('Jack Delta');
    expect(ward1?.officeTitle).toBe('Democratic Town/Ward Committee Co-Chair');
  });

  it('parses MassGOP local RTC chairs, strips honorifics, normalizes Jr, and skips unorganized towns', () => {
    const res = parseMassGopLocalChairs(buildMassGopRtcFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(MA_REPUBLICAN_LOCAL_COMMITTEE_CHAIRS.key);
    expect(res.rows).toHaveLength(11);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.find((r) => r.seat === 'Adams')?.holder?.full).toBe('John Mock JR');
    expect(res.rows.find((r) => r.seat === 'Amesbury')?.holder?.full).toBe('Frank Demo');
    expect(res.rows.find((r) => r.seat === 'Alford')).toBeUndefined();
  });

  it('parses MassGOP State Committee officers and Senate district members', () => {
    const res = parseMassGopStateCommittee(buildMassGopStateCommitteeFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(MA_REPUBLICAN_STATE_COMMITTEE.key);
    expect(res.rows).toHaveLength(12);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.find((r) => r.officeTitle === 'Chairman')?.holder?.full).toBe('Kate Epsilon');
    expect(res.rows.find((r) => r.officeTitle === 'Vice Chairman')?.holder?.full).toBe('Liam Zeta');
    expect(res.rows.find((r) => r.seat === 'First Essex')?.holder?.full).toBe('Alice Example');
  });

  it('parses 2024 certified Democratic State Committee winners from PD43+ pages', () => {
    const res = parseMassDemsStateCommittee(
      buildElectionStatsFixture('Party State Committee Man', 'Mr.'),
      buildElectionStatsFixture('Party State Committee Woman', 'Ms.'),
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(MA_DEMOCRATIC_STATE_COMMITTEE.key);
    expect(res.rows).toHaveLength(10);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.every((r) => r.party === 'democratic')).toBe(true);
    expect(res.rows[0]?.termStart).toBe('2024-04-01');
    expect(res.rows[0]?.termEnd).toBe('2028-04-01');
  });

  it('rejects out-of-window dates and wrong page titles', () => {
    expect(parseMassDemsLocalChairs(buildMassDemsTwcFixture(), '2029-01-01').kind).toBe('format');
    expect(parseMassGopLocalChairs('<html><title>Wrong</title></html>', '2026-12-23').kind).toBe(
      'format',
    );
  });
});
