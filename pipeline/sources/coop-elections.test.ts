import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { harness, html } from '../crawlers/discover.fixtures.ts';
import { textKeys } from '../extract/grounding.ts';
import {
  CoopElectionRowSchema,
  ElectionEventFactSchema,
  MemberCountFactSchema,
  PENSION_SYSTEMS,
  ROW_FIELDS,
  classifyLink,
  coopNameWords,
  coopTargets,
  countGrounded,
  datesIn,
  decideMemberCounts,
  dueTargets,
  electorateGroup,
  eventGrounded,
  eventsIn,
  memberCountsIn,
  namesTarget,
  nextEvent,
  pensionElectorate,
  pensionTargets,
  quoteAround,
  readElectionTargets,
  readTarget,
  sentencesIn,
} from './coop-elections.ts';
import type {
  CoopElectionRow,
  ElectionEventFact,
  ElectionRegisters,
  ElectionTarget,
  MemberCountFact,
} from './coop-elections.ts';

const NOW = new Date('2026-12-14T12:00:00.000Z');
const TODAY = '2026-12-14';
const CHECKED = NOW.toISOString();
const REGISTERS: ElectionRegisters = { termsDecisions: new Map(), excludedHosts: new Set() };

// --- fixture sites (made-up organisations on example hosts) ---

const C = 'https://www.fixture-electric.example.org';
const P = 'https://www.fixture-retirement.example.org';

function page(title: string, nav: string, main: string): string {
  return `<!doctype html><html><head><title>${title}</title></head><body><header><img alt="${title} logo" src="/logo.png"></header><nav><ul>${nav}</ul></nav><main>${main}</main><footer>Fixture footer</footer></body></html>`;
}

const COOP_HOME = page(
  'Fixture Valley Electric Cooperative | Home',
  [
    '<li><a href="/annual-meeting">Annual Meeting</a></li>',
    '<li><a href="/board-elections">Director Elections</a></li>',
    '<li><a href="/about-us">About Us</a></li>',
    '<li><a href="/account/login">Member Login</a></li>',
    '<li><a href="https://social.example.net/fixture">Social</a></li>',
  ].join(''),
  '<p>Join us for the 2027 Annual Meeting of Members on Thursday, June 3, 2027.</p><p>Call 555-555-0100 to report an outage.</p>',
);

const COOP_SITE = {
  [`${C}/`]: html(COOP_HOME),
  [`${C}/annual-meeting`]: html(
    page(
      'Annual Meeting',
      '',
      [
        '<p>The 2027 Annual Meeting will take place on Thursday, June 3, 2027, at 123 Fixture Road, Fixture City.</p>',
        '<p>The 2026 annual meeting was held June 4, 2026.</p>',
        '<p>Registration begins at 5 p.m. and dinner is served at 6 p.m.</p>',
        '<p>Questions? Email meeting@fixture-electric.example.org.</p>',
      ].join(''),
    ),
  ),
  [`${C}/board-elections`]: html(
    page(
      'Director Elections',
      '',
      [
        '<p>Nominating petitions for director must be received by February 26, 2027.</p>',
        '<p>Director election ballots will be mailed April 30, 2027 and must be returned by May 28, 2027.</p>',
        '<p>Your capital credit election form is due March 1, 2027.</p>',
        '<p>The board meets on January 20, 2027.</p>',
      ].join(''),
    ),
  ),
  [`${C}/about-us`]: html(
    page(
      'About Us',
      '<li><a href="/board-of-directors">Board of Directors</a></li>',
      '<p>We serve members in three counties.</p>',
    ),
  ),
  [`${C}/board-of-directors`]: html(
    page(
      'Board of Directors',
      '',
      '<p>Directors serve three-year terms and are elected by the members at the annual meeting.</p>',
    ),
  ),
};

const COOP: ElectionTarget = {
  key: 'coop:99001',
  kind: 'coop',
  state: 'ZZ',
  names: ['Fixture Valley Electric Coop Inc'],
  nameWords: coopNameWords('Fixture Valley Electric Coop Inc'),
  site: `${C}/`,
  pages: [],
  entries: [],
};

const PENSION_HOME = page(
  'Fixture Retirement System',
  [
    '<li><a href="/about/board-elections">Board Elections</a></li>',
    '<li><a href="/reports/2025-acfr">Annual Comprehensive Financial Report 2025</a></li>',
    '<li><a href="/reports/2019-annual-report">Annual Report 2019</a></li>',
    '<li><a href="/forms/payment-election">Retirement Election Forms</a></li>',
    '<li><a href="/terms">Terms of Use</a></li>',
  ].join(''),
  '<p>Serving the public employees of the state.</p>',
);

const PENSION_SITE = {
  [`${P}/`]: html(PENSION_HOME),
  [`${P}/terms`]: html(page('Terms of Use', '', '<p>Content may be shared with credit.</p>')),
  [`${P}/about/board-elections`]: html(
    page(
      'Board Elections',
      '',
      '<p>Trustee election voting is open from September 1, 2027 through September 30, 2027.</p>',
    ),
  ),
  [`${P}/reports/2025-acfr`]: html(
    page(
      'Annual Comprehensive Financial Report 2025',
      '',
      [
        '<p>Total membership as of June 30, 2025: 123,456</p>',
        '<p>Active members 80,000</p>',
        '<p>Retirees and beneficiaries 40,000</p>',
        '<p>Retirees 38,000</p>',
        '<p>The System serves more than 120,000 members.</p>',
      ].join(''),
    ),
  ),
};

const PENSION: ElectionTarget = {
  key: 'pension:ZZ:fixture-system',
  kind: 'pension',
  state: 'ZZ',
  names: ['FRS', 'Fixture Retirement System'],
  nameWords: null,
  site: `${P}/`,
  pages: [],
  entries: ['fixture-all-members', 'fixture-retired-member', 'fixture-division-trustee'],
};

function fact(event: ElectionEventFact['event'], date: string, quote: string): ElectionEventFact {
  return ElectionEventFactSchema.parse({
    event,
    date,
    source_url: `${C}/x`,
    quote,
    checked_at: CHECKED,
  });
}

function count(
  group: MemberCountFact['group'],
  value: number,
  quote: string,
  asOf: string | null = null,
): MemberCountFact {
  return MemberCountFactSchema.parse({
    group,
    count: value,
    as_of: asOf,
    source_url: `${P}/r`,
    quote,
    checked_at: CHECKED,
  });
}

// --- dates and sentences ---

describe('datesIn', () => {
  it('reads every written form with its year and nothing without one', () => {
    expect(
      datesIn(
        'June 4, 2026; Sept. 9 2027; 4 June 2026; 6/4/2026; 06/04/26; 2026-06-04; Thursday, May 6th, 2027',
      ).map((m) => m.iso),
    ).toEqual([
      '2026-06-04',
      '2027-09-09',
      '2026-06-04',
      '2026-06-04',
      '2026-06-04',
      '2026-06-04',
      '2027-05-06',
    ]);
    expect(datesIn('The annual meeting is June 4 at the fairgrounds.')).toEqual([]);
    expect(datesIn('February 30, 2027 and 13/40/2027')).toEqual([]);
  });
});

describe('sentencesIn', () => {
  it('does not cut after a month, a.m. or p.m. abbreviation', () => {
    expect(
      sentencesIn(
        'Voting ends at 5 p.m. Central Time on Jan. 5, 2027. Results follow. Next line\nSecond line',
      ),
    ).toEqual([
      'Voting ends at 5 p.m. Central Time on Jan. 5, 2027.',
      'Results follow.',
      'Next line',
      'Second line',
    ]);
  });
});

// --- date grounding ---

describe('eventsIn', () => {
  const read = (text: string, electionPage = false) =>
    eventsIn({ text, url: `${C}/x`, electionPage, today: TODAY, checkedAt: CHECKED }).map((f) => [
      f.event,
      f.date,
      f.quote,
    ]);

  it('reads the annual meeting, the voting window and the nomination deadline with their quotes', () => {
    expect(
      read(
        [
          'The 2027 Annual Meeting of Members will be held Thursday, June 3, 2027.',
          'Director election ballots will be mailed April 30, 2027 and must be returned by May 28, 2027.',
          'Nominating petitions for director are due February 26, 2027.',
        ].join('\n'),
      ),
    ).toEqual([
      [
        'annual_meeting',
        '2027-06-03',
        'The 2027 Annual Meeting of Members will be held Thursday, June 3, 2027.',
      ],
      [
        'voting_opens',
        '2027-04-30',
        'Director election ballots will be mailed April 30, 2027 and must be returned by May 28, 2027.',
      ],
      [
        'voting_closes',
        '2027-05-28',
        'Director election ballots will be mailed April 30, 2027 and must be returned by May 28, 2027.',
      ],
      [
        'nomination_deadline',
        '2027-02-26',
        'Nominating petitions for director are due February 26, 2027.',
      ],
    ]);
  });

  it('reads a range as the opening and the closing of the vote', () => {
    expect(
      read(
        'Trustee election voting is open from September 1, 2027 through September 30, 2027.',
      ).map(([event, date]) => [event, date]),
    ).toEqual([
      ['voting_opens', '2027-09-01'],
      ['voting_closes', '2027-09-30'],
    ]);
  });

  it('gives the meeting and the election when one sentence names both', () => {
    expect(
      read('The annual meeting and director election will be held June 3, 2027.').map(
        ([event, date]) => [event, date],
      ),
    ).toEqual([
      ['annual_meeting', '2027-06-03'],
      ['election', '2027-06-03'],
    ]);
  });

  it('keeps no date without its year, outside the window, or about something else', () => {
    expect(read('The annual meeting is Thursday, June 3 at 6 p.m.')).toEqual([]);
    expect(read('The 2019 annual meeting was held June 6, 2019.')).toEqual([]);
    expect(read('Your retirement election form must be returned by June 1, 2027.', true)).toEqual(
      [],
    );
    expect(read('The board meets on January 20, 2027.', true)).toEqual([]);
    expect(read('Ballots for the bond election are due May 4, 2027.')).toEqual([]);
    expect(read('Ballots are due May 4, 2027.', true).map(([event]) => event)).toEqual([
      'voting_closes',
    ]);
  });

  it('cuts a street address out of the quote and keeps the date', () => {
    expect(
      read(
        'The 2027 Annual Meeting will take place on Thursday, June 3, 2027, at 123 Fixture Road, Fixture City.',
      ),
    ).toEqual([
      [
        'annual_meeting',
        '2027-06-03',
        // "2027 Annual Meeting will take place" reads as a street address, so the year goes too.
        'Annual Meeting will take place on Thursday, June 3, 2027',
      ],
    ]);
  });

  it('drops a value whose only quote holds a contact detail', () => {
    expect(read('Annual meeting June 3, 2027 call 555-555-0100')).toEqual([
      ['annual_meeting', '2027-06-03', 'Annual meeting June 3, 2027'],
    ]);
    expect(read('Email annual.meeting.june.3.2027@example.org')).toEqual([]);
  });
});

describe('eventGrounded', () => {
  const pageText = 'Nominating petitions for director are due February 26, 2027.';
  const keys = textKeys(pageText);

  it('keeps a quote that is on the page and states the event and the date', () => {
    expect(eventGrounded(fact('nomination_deadline', '2027-02-26', pageText), keys)).toBe(true);
  });

  it('refuses a quote that is not on the page', () => {
    expect(
      eventGrounded(
        fact(
          'nomination_deadline',
          '2027-02-26',
          'Nominating petitions are due February 26, 2027.',
        ),
        keys,
      ),
    ).toBe(false);
  });

  it('refuses a date the quote does not state', () => {
    expect(eventGrounded(fact('nomination_deadline', '2027-02-27', pageText), keys)).toBe(false);
  });

  it('refuses an event the quote does not state', () => {
    expect(eventGrounded(fact('annual_meeting', '2027-02-26', pageText), keys)).toBe(false);
  });
});

describe('quoteAround', () => {
  it('returns the sentence when it qualifies and null when no piece does', () => {
    const sentence = 'The annual meeting is June 3, 2027.';
    expect(quoteAround(sentence, 22, 34, [/annual meeting/i])).toBe(sentence);
    expect(quoteAround(sentence, 22, 34, [/election/i])).toBeNull();
  });
});

// --- member-count grounding ---

describe('memberCountsIn', () => {
  const read = (text: string) =>
    memberCountsIn({ text, url: `${P}/r`, checkedAt: CHECKED }).map((f) => [
      f.group,
      f.count,
      f.as_of,
      f.quote,
    ]);

  it('reads exact counts by group, with the date they count on', () => {
    expect(
      read(
        [
          'Total membership as of June 30, 2025: 123,456',
          'Active members 80,000',
          'Retirees and beneficiaries 40,000',
          'Retirees 38,000',
          'There were 1,250 total members in the smaller plan.',
        ].join('\n'),
      ),
    ).toEqual([
      ['total', 123456, '2025-06-30', 'Total membership as of June 30, 2025: 123,456'],
      ['active', 80000, null, 'Active members 80,000'],
      ['retired', 38000, null, 'Retirees 38,000'],
      ['total', 1250, null, 'There were 1,250 total members in the smaller plan.'],
    ]);
  });

  it('keeps no approximate count, no year and no count of a mixed group', () => {
    expect(read('The System serves more than 2,000,000 members.')).toEqual([]);
    expect(read('Over 500,000 active members rely on the fund.')).toEqual([]);
    expect(read('Active members 1.2 million')).toEqual([]);
    expect(read('Total membership 2025 report')).toEqual([]);
    expect(read('Active members and inactive members 90,000')).toEqual([]);
  });
});

describe('countGrounded', () => {
  const pageText = 'Total membership as of June 30, 2025: 123,456';
  const keys = textKeys(pageText);

  it('keeps a quote on the page that states the group, the count and its date', () => {
    expect(countGrounded(count('total', 123456, pageText, '2025-06-30'), keys)).toBe(true);
  });

  it('refuses a count, a group or a date the quote does not state', () => {
    expect(countGrounded(count('total', 123457, pageText, '2025-06-30'), keys)).toBe(false);
    expect(countGrounded(count('active', 123456, pageText, '2025-06-30'), keys)).toBe(false);
    expect(countGrounded(count('total', 123456, pageText, '2024-06-30'), keys)).toBe(false);
  });

  it('refuses a quote that is not on the page', () => {
    expect(countGrounded(count('total', 123456, 'Total membership: 123,456'), keys)).toBe(false);
  });
});

describe('decideMemberCounts', () => {
  it('keeps a lone value, picks the newest dated one, and leaves a conflict out', () => {
    const decided = decideMemberCounts([
      count('total', 100, 'Total members 100'),
      count('total', 100, 'Total members 100'),
      count('active', 90, 'Active members as of June 30, 2024: 90', '2024-06-30'),
      count('active', 95, 'Active members as of June 30, 2025: 95', '2025-06-30'),
      count('retired', 40, 'Retirees 40'),
      count('retired', 41, 'Retirees 41'),
    ]);
    expect(decided.kept.map((f) => [f.group, f.count])).toEqual([
      ['total', 100],
      ['active', 95],
    ]);
    expect(decided.conflicts).toEqual(['retired']);
  });
});

// --- the electorate of a trustee office ---

describe('electorateGroup', () => {
  it('maps only titles that name all, the retired or the active members of the system', () => {
    expect(
      electorateGroup(
        "Public Employees' Retirement System Board of Administration, members elected by all members",
      ),
    ).toBe('total');
    expect(
      electorateGroup(
        "Public Employees' Retirement System Board of Trustees, members elected by the members of the system",
      ),
    ).toBe('total');
    expect(
      electorateGroup(
        'Teachers Retirement Association Board of Trustees, retiree elected by the retirees of the association',
      ),
    ).toBe('retired');
    expect(electorateGroup('Board, member elected by the active members')).toBe('active');
    expect(
      electorateGroup(
        "Public Employees' Retirement System Board of Administration, member elected by the active state members",
      ),
    ).toBeNull();
    expect(electorateGroup('Colorado PERA Board of Trustees, State Division Trustee')).toBeNull();
    expect(
      electorateGroup(
        "Teachers' Retirement System retirement board, members elected from among the members of the system",
      ),
    ).toBeNull();
  });
});

// --- targets ---

describe('targets', () => {
  it('turns each co-op website into an https site and keeps the distinctive words of its name', () => {
    const targets = coopTargets(
      [
        {
          jurisdictionKey: 'coop:2',
          name: 'Tri-County Electric Coop, Inc',
          state: 'ZZ',
          website: 'www.fixture-tri.example.org',
        },
        {
          jurisdictionKey: 'coop:1',
          name: 'Rural Electric Cooperative Inc',
          state: 'ZZ',
          website: null,
        },
        {
          jurisdictionKey: 'coop:3',
          name: 'Other Electric Coop',
          state: 'YY',
          website: 'http://other.example.org',
        },
      ],
      new Set(['ZZ']),
    );
    expect(targets.map((t) => [t.key, t.site, t.nameWords])).toEqual([
      ['coop:1', null, ['rural', 'electric', 'cooperative']],
      ['coop:2', 'https://www.fixture-tri.example.org/', ['tri', 'county']],
    ]);
  });

  it('groups template entries by system, reads a lone entry from its roster page, lists the rest', () => {
    const { targets, unsited } = pensionTargets(
      [
        { state: 'CA', key: 'calpers-member-trustees', title: 'x', rosterUrl: null },
        { state: 'CA', key: 'calpers-retired-member-trustee', title: 'x', rosterUrl: null },
        {
          state: 'CA',
          key: 'county-retirement-board-member-trustees',
          title: '{jurisdiction} Board of Retirement, member-elected trustees',
          rosterUrl: null,
        },
        {
          state: 'ZZ',
          key: 'fixture-trustees',
          title: 'Fixture Board of Trustees, trustees elected by the members of the fund',
          rosterUrl: `${P}/board`,
        },
        {
          state: 'MS',
          key: 'pers-board-elected-trustees',
          title: 'x',
          rosterUrl: 'https://www.pers.ms.gov/leadership',
        },
      ],
      new Set(['CA', 'ZZ']),
    );
    expect(targets.map((t) => [t.key, t.site, t.pages, t.entries])).toEqual([
      [
        'pension:CA:calpers',
        'https://www.calpers.ca.gov/',
        [],
        ['calpers-member-trustees', 'calpers-retired-member-trustee'],
      ],
      ['pension:ZZ:fixture-trustees', `${P}/`, [`${P}/board`], ['fixture-trustees']],
    ]);
    expect(unsited.map((e) => e.key)).toEqual(['county-retirement-board-member-trustees']);
  });

  it('lists only systems whose entries are pension-board entries of their state template', () => {
    const templates = join(import.meta.dirname, '..', '..', 'data', 'templates');
    const keysOf = (state: string): Set<string> => {
      const dir = join(templates, state.toLowerCase());
      const keys = new Set<string>();
      for (const file of readdirSync(dir).filter((name) => name.endsWith('.yaml'))) {
        let key: string | null = null;
        for (const line of readFileSync(join(dir, file), 'utf8').split('\n')) {
          const named = /^\s*- key:\s*'?([a-z0-9-]+)'?\s*$/.exec(line);
          if (named?.[1] !== undefined) key = named[1];
          if (/^\s*office_type:\s*'?pension-board'?\s*$/.test(line) && key !== null) keys.add(key);
        }
      }
      return keys;
    };
    const missing: string[] = [];
    const seen = new Set<string>();
    for (const system of PENSION_SYSTEMS) {
      expect(system.site.startsWith('https://')).toBe(true);
      const keys = keysOf(system.state);
      for (const entry of system.entries) {
        const id = `${system.state}:${entry}`;
        if (!keys.has(entry) || seen.has(id)) missing.push(id);
        seen.add(id);
      }
    }
    expect(missing).toEqual([]);
  });

  it('is due when never read or read a week ago or more', () => {
    const row = (key: string, readOn: string): CoopElectionRow =>
      CoopElectionRowSchema.parse({
        target_key: key,
        kind: 'coop',
        state: 'ZZ',
        site: null,
        outcome: 'no_site',
        pages: [],
        events: [],
        member_counts: [],
        read_on: readOn,
      });
    const a = { ...COOP, key: 'coop:1' };
    const b = { ...COOP, key: 'coop:2' };
    const c = { ...COOP, key: 'coop:3' };
    expect(
      dueTargets([a, b, c], [row('coop:1', '2026-12-10'), row('coop:2', '2026-12-07')], TODAY).map(
        (t) => t.key,
      ),
    ).toEqual(['coop:2', 'coop:3']);
  });
});

describe('links and names', () => {
  it('classifies election, meeting, report and hub links and drops benefit elections', () => {
    const role = (anchor: string, path: string, kind: 'coop' | 'pension' = 'coop') =>
      classifyLink({ url: `${C}${path}`, anchor }, kind)?.role ?? null;
    expect(role('Annual Meeting', '/x')).toBe('annual_meeting');
    expect(role('Director Elections', '/x')).toBe('election');
    expect(role('More', '/governance/board-elections')).toBe('election');
    expect(role('ACFR 2025', '/r', 'pension')).toBe('annual_report');
    expect(role('ACFR 2025', '/r', 'coop')).toBeNull();
    expect(role('Payment Election Forms', '/forms')).toBeNull();
    expect(role('Co-ops Vote', '/vote')).toBeNull();
    expect(role('About Us', '/about')).toBe('hub');
    expect(classifyLink({ url: `${P}/fy2025-acfr.pdf`, anchor: 'Report' }, 'pension')?.year).toBe(
      2025,
    );
  });

  it('accepts a home page that names the co-op and refuses one that does not', () => {
    expect(namesTarget(COOP_HOME, COOP)).toBe(true);
    expect(namesTarget(page('Welcome', '', '<p>Fixture Valley</p>'), COOP)).toBe(false);
    expect(namesTarget(PENSION_HOME, PENSION)).toBe(true);
  });
});

// --- reading a site ---

describe('readTarget', () => {
  it('reads a co-op site: its meeting and election pages, never a sign-in page or another host', async () => {
    const { ctx, urls } = harness(COOP_SITE, NOW);
    const { row } = await readTarget(ctx, COOP, REGISTERS);
    expect(row.outcome).toBe('read');
    expect(row.events.map((f) => [f.event, f.date])).toEqual([
      ['annual_meeting', '2026-06-04'],
      ['nomination_deadline', '2027-02-26'],
      ['voting_opens', '2027-04-30'],
      ['voting_closes', '2027-05-28'],
      ['annual_meeting', '2027-06-03'],
    ]);
    expect(row.pages.map((p) => p.role)).toEqual([
      'home',
      'annual_meeting',
      'election',
      'board',
      'board',
    ]);
    expect([...urls()].sort()).toEqual(
      [
        `${C}/`,
        `${C}/about-us`,
        `${C}/annual-meeting`,
        `${C}/board-elections`,
        `${C}/board-of-directors`,
      ].sort(),
    );
    expect(nextEvent(row, 'annual_meeting', TODAY)).toMatchObject({
      kind: 'date',
      fact: { date: '2027-06-03', source_url: `${C}/` },
    });
  });

  it('reads a pension site: its election page and newest annual report, and terms first', async () => {
    const { ctx, urls } = harness(PENSION_SITE, NOW);
    const { row, conflicts } = await readTarget(ctx, PENSION, REGISTERS);
    expect(row.outcome).toBe('read');
    expect(urls()).toContain(`${P}/terms`);
    expect(urls()).not.toContain(`${P}/reports/2019-annual-report`);
    expect(urls()).not.toContain(`${P}/forms/payment-election`);
    expect(row.events.map((f) => [f.event, f.date])).toEqual([
      ['voting_opens', '2027-09-01'],
      ['voting_closes', '2027-09-30'],
    ]);
    expect(row.member_counts.map((f) => [f.group, f.count, f.source_url])).toEqual([
      ['total', 123456, `${P}/reports/2025-acfr`],
      ['active', 80000, `${P}/reports/2025-acfr`],
      ['retired', 38000, `${P}/reports/2025-acfr`],
    ]);
    expect(conflicts).toEqual([]);

    const all = pensionElectorate(
      { key: 'fixture-all-members', title: 'Fixture Board, members elected by all members' },
      row,
    );
    expect(all).toMatchObject({
      kind: 'value',
      electorate: 123456,
      meta: {
        source_url: `${P}/reports/2025-acfr`,
        quote: 'Total membership as of June 30, 2025: 123,456',
        confidence: 'medium',
        checked_at: CHECKED,
      },
    });
    expect(
      pensionElectorate(
        {
          key: 'fixture-retired-member',
          title: 'Fixture Board, member elected by the retired members',
        },
        row,
      ),
    ).toMatchObject({ kind: 'value', electorate: 38000 });
    expect(
      pensionElectorate(
        { key: 'fixture-division-trustee', title: 'Fixture Board, Division Trustee' },
        row,
      ),
    ).toEqual({ kind: 'none', reason: 'group_unstated' });
  });

  it('stops at a home page that does not name the target, a held terms page or a challenge', async () => {
    const notNamed = harness({ [`${C}/`]: html(page('Welcome', '', '<p>Hello</p>')) }, NOW);
    expect((await readTarget(notNamed.ctx, COOP, REGISTERS)).row.outcome).toBe('not_named');

    const held = harness(
      {
        ...PENSION_SITE,
        [`${P}/terms`]: html(
          page('Terms', '', '<p>Automated collection of content from this site is prohibited.</p>'),
        ),
      },
      NOW,
    );
    expect((await readTarget(held.ctx, PENSION, REGISTERS)).row.outcome).toBe('terms_held');
    expect(held.urls()).toEqual([`${P}/`, `${P}/terms`]);

    const challenged = harness({ [`${C}/`]: { kind: 'challenge', status: 403 } }, NOW);
    expect((await readTarget(challenged.ctx, COOP, REGISTERS)).row.outcome).toBe('challenged');

    const refused = harness(COOP_SITE, NOW);
    const result = await readTarget(refused.ctx, COOP, {
      termsDecisions: new Map([['www.fixture-electric.example.org', 'refuse']]),
      excludedHosts: new Set(),
    });
    expect(result.row.outcome).toBe('terms_refused');
    expect(refused.urls()).toEqual([]);

    const none = harness({}, NOW);
    expect((await readTarget(none.ctx, { ...COOP, site: null }, REGISTERS)).row.outcome).toBe(
      'no_site',
    );
    expect(none.urls()).toEqual([]);
  });
});

// --- allow-listed fields ---

describe('allow-listed fields', () => {
  it('a row carries only its listed fields', () => {
    expect([...ROW_FIELDS].sort()).toEqual(
      [
        'events',
        'kind',
        'member_counts',
        'outcome',
        'pages',
        'read_on',
        'site',
        'state',
        'target_key',
      ].sort(),
    );
    expect(Object.keys(ElectionEventFactSchema.shape).sort()).toEqual(
      ['checked_at', 'date', 'event', 'quote', 'source_url'].sort(),
    );
    expect(Object.keys(MemberCountFactSchema.shape).sort()).toEqual(
      ['as_of', 'checked_at', 'count', 'group', 'quote', 'source_url'].sort(),
    );
  });

  it('refuses an extra field and a quote holding an email, a phone number or an address', () => {
    const good = fact('annual_meeting', '2027-06-03', 'Annual meeting June 3, 2027');
    expect(ElectionEventFactSchema.safeParse({ ...good, name: 'A Person' }).success).toBe(false);
    for (const quote of [
      'Annual meeting June 3, 2027, write to someone@example.org',
      'Annual meeting June 3, 2027, call 555-555-0100',
      'Annual meeting June 3, 2027 at 123 Fixture Road',
    ]) {
      expect(ElectionEventFactSchema.safeParse({ ...good, quote }).success).toBe(false);
    }
  });

  it('no row read from the sites holds a contact detail', async () => {
    const { ctx } = harness({ ...COOP_SITE, ...PENSION_SITE }, NOW);
    const { rows, counts } = await readElectionTargets(ctx, [PENSION, COOP], REGISTERS, 'all');
    expect(rows.map((row) => row.target_key)).toEqual(['coop:99001', 'pension:ZZ:fixture-system']);
    for (const row of rows) {
      expect(CoopElectionRowSchema.parse(row)).toEqual(row);
      for (const value of [...row.events, ...row.member_counts].map((f) => f.quote)) {
        expect(looksPersonal(value)).toBe(false);
      }
      expect(JSON.stringify(row)).not.toMatch(/555-555-0100|@fixture-electric|123 Fixture Road/);
    }
    expect(counts).toMatchObject({
      coop_read: 1,
      pension_read: 1,
      coop_event_annual_meeting: 2,
      pension_count_total: 1,
    });
  });

  it('reads only the states in scope', async () => {
    const { ctx, urls } = harness(COOP_SITE, NOW);
    const { rows } = await readElectionTargets(ctx, [COOP], REGISTERS, new Set(['YY']));
    expect(rows).toEqual([]);
    expect(urls()).toEqual([]);
  });
});

describe('nextEvent', () => {
  it('leaves two different dates in one year unknown', () => {
    const row = CoopElectionRowSchema.parse({
      target_key: 'coop:1',
      kind: 'coop',
      state: 'ZZ',
      site: null,
      outcome: 'read',
      pages: [],
      events: [
        fact('annual_meeting', '2027-06-03', 'Annual meeting June 3, 2027'),
        fact('annual_meeting', '2027-06-10', 'Annual meeting June 10, 2027'),
      ],
      member_counts: [],
      read_on: TODAY,
    });
    expect(nextEvent(row, 'annual_meeting', TODAY)).toEqual({ kind: 'none', reason: 'conflict' });
    expect(nextEvent(row, 'election', TODAY)).toEqual({ kind: 'none', reason: 'none_stated' });
  });
});
