import { describe, expect, it } from 'vitest';
import { cacheRaw, fetchedOk } from './discover.fixtures.ts';
import type { FetchedPage } from './discover.ts';
import { HOST_PARSERS, parserFor } from './parsers/index.ts';
import type { HostParser } from './parsers/index.ts';
import {
  KEYWORD_RULE,
  MAX_SELECTED_PER_JURISDICTION,
  NOTICE_RULE,
  ROSTER_RULE,
  isNoticePage,
  isRosterPage,
  keywordMatches,
  pageKindOf,
  pageScore,
  selectPages,
  splitByParser,
} from './select.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';

const SHA = 'a'.repeat(64);

function page(url: string, extra: Partial<FetchedPage> = {}): FetchedPage {
  return fetchedOk(url, SHA, 'html', extra);
}

describe('selection', () => {
  it('the keyword rule finds pay, schedules, benefits, vacancies, rosters and notices', () => {
    expect(KEYWORD_RULE.source).toBe(
      'salary|compensation|stipend|per meeting|regular meeting|meeting schedule|meeting calendar|benefits|vacanc|roster|elected officials|council members|board members|commissioners|trustees|filing|candidate|clerk|sample ballot|notice of election|qualified candidates|certified candidates|caucus|spring election results',
    );
    expect(KEYWORD_RULE.flags).toBe('gi');
    expect(NOTICE_RULE.source).toBe(
      'filing|candidate|sample ballot|notice of election|qualified candidates|certified candidates|caucus|spring election results',
    );
    expect(ROSTER_RULE.source).toBe(
      'roster|elected officials|council members|board members|commissioners|trustees',
    );
    for (const word of [
      'salary',
      'compensation',
      'stipend',
      'per meeting',
      'regular meeting',
      'meeting schedule',
      'meeting calendar',
      'benefits',
      'vacancy',
      'roster',
      'elected officials',
      'board members',
      'commissioners',
      'trustees',
      'filing',
      'clerk',
      'sample ballot',
      'notice of election',
      'caucus',
      'spring election results',
    ]) {
      expect(keywordMatches(`the ${word} page`)).toBe(1);
    }
    // Case-insensitive; the exact rule matches `salary`, not the plural `salaries`.
    expect(keywordMatches('Salary of the mayor')).toBe(1);
    expect(keywordMatches('Salaries of the mayor')).toBe(0);
    expect(keywordMatches('Salary of elected officials')).toBe(2);
    expect(keywordMatches('CLERK')).toBe(1);
    expect(keywordMatches('the next meeting')).toBe(0);
    // The global flag never carries state between calls.
    expect(keywordMatches('clerk clerk')).toBe(2);
    expect(keywordMatches('clerk clerk')).toBe(2);
  });

  it('scores add URL, anchor and title', () => {
    expect(
      pageScore({
        url: 'https://www.fixturecounty.test/clerk/salary%20schedule?view=per+meeting',
        anchor: 'Candidate filing',
        title: 'Compensation',
      }),
    ).toBe(6);
    expect(
      pageScore({ url: 'https://www.fixturecounty.test/about', anchor: 'About', title: null }),
    ).toBe(0);
  });

  it('the top six by score then shorter URL', () => {
    const pages = [
      page('https://f.test/clerk-one'),
      page('https://f.test/clerk'),
      page('https://f.test/filing-and-candidate'),
      page('https://f.test/b/clerk'),
      page('https://f.test/a/clerk'),
      page('https://f.test/clerk-seventh-longest'),
      page('https://f.test/salary', {
        result: { kind: 'error', status: 500, reason: 'http_status' },
      }),
      page('https://f.test/stipend-x'),
    ];
    const selected = selectPages(pages);
    expect(selected).toHaveLength(MAX_SELECTED_PER_JURISDICTION);
    expect(selected.map((s) => s.page.url)).toEqual([
      'https://f.test/filing-and-candidate',
      'https://f.test/clerk',
      'https://f.test/a/clerk',
      'https://f.test/b/clerk',
      'https://f.test/clerk-one',
      'https://f.test/stipend-x',
    ]);
    expect(selected[0]?.score).toBe(2);
  });

  it('a page with no match is not selected', () => {
    expect(
      selectPages([page('https://f.test/about', { anchor: 'About us', title: 'About' })]),
    ).toEqual([]);
    // The home page is selected when its own title matches.
    const home = page('https://f.test/', { depth: 0, title: 'Clerk of Court' });
    expect(selectPages([home]).map((s) => s.page.url)).toEqual(['https://f.test/']);
  });

  it('sample ballots are notices', () => {
    const ballot = page('https://f.test/elections/2027', { anchor: '2027 Sample Ballot' });
    const [chosen] = selectPages([ballot, page('https://f.test/about', { anchor: 'About' })]);
    expect(chosen?.page.url).toBe('https://f.test/elections/2027');
    expect(chosen?.notice).toBe(true);
    expect(chosen?.kind).toBe('notice');
    expect(chosen?.reason).toBe('notice:1');
    expect(pageKindOf(chosen?.reason ?? '')).toBe('notice');
    for (const anchor of [
      'Notice of Election',
      'Qualified Candidates',
      'Certified candidates',
      'Notice of Town Caucus',
      'Spring Election Results',
    ]) {
      expect(isNoticePage({ url: 'https://f.test/x', anchor, title: null })).toBe(true);
    }
    const caucusNotice = page('https://townofmentorwi.gov/caucus-meeting-jan-16-at-10am/', {
      anchor: 'Caucus Meeting Jan 16 at 10am',
    });
    const caucusMinutes = page('https://townofstcroixfallswi.gov/2026-town-caucus/', {
      anchor: 'Town Caucus Minutes',
    });
    const springResults = page('https://f.test/elections/spring-election-results-2027', {
      anchor: 'Spring Election Results',
    });
    for (const entry of selectPages([caucusNotice, caucusMinutes, springResults])) {
      expect(entry.notice).toBe(true);
      expect(entry.kind).toBe('notice');
      expect(entry.score).toBeGreaterThanOrEqual(1);
    }
  });

  it('rosters are found', () => {
    const [roster] = selectPages([page('https://f.test/x', { anchor: 'Board Members' })]);
    expect(roster?.kind).toBe('roster');
    expect(roster?.notice).toBe(false);
    expect(roster?.reason).toBe('roster:1');
    expect(pageKindOf(roster?.reason ?? '')).toBe('roster');
    const [schedule] = selectPages([
      page('https://f.test/y', { anchor: 'Board meeting schedule' }),
    ]);
    expect(schedule?.kind).toBe('site');
    expect(schedule?.reason).toBe('keyword:1');
    expect(pageKindOf(schedule?.reason ?? '')).toBe('site');
    // A notice word wins over a roster word.
    const both = { url: 'https://f.test/trustees', anchor: 'Candidate filing', title: null };
    expect(isRosterPage(both)).toBe(false);
    expect(isNoticePage(both)).toBe(true);
    expect(isRosterPage({ url: 'https://f.test/x', anchor: '', title: 'Elected Officials' })).toBe(
      true,
    );
    // Hyphenated / underscored roster paths and governing-body board URLs are recognized as rosters,
    // while agenda, policy, news, and staff pages are excluded.
    for (const url of [
      'https://f.test/elected-officials',
      'https://f.test/council-members',
      'https://f.test/board-members',
      'https://f.test/board-of-education',
      'https://f.test/school-board',
      'https://f.test/board-of-trustees',
      'https://f.test/township-board',
      'https://f.test/board-of-supervisors',
      'https://f.test/board-of-selectmen',
      'https://f.test/governing-body',
    ]) {
      expect(isRosterPage({ url, anchor: '', title: null }), url).toBe(true);
      expect(pageScore({ url, anchor: '', title: null }), url).toBeGreaterThanOrEqual(1);
    }
    for (const nonRoster of [
      { url: 'https://f.test/board-of-education/agendas', anchor: 'Agendas', title: null },
      { url: 'https://f.test/school-board/policies', anchor: 'Policies', title: null },
      { url: 'https://f.test/news/township-board', anchor: 'News', title: null },
      { url: 'https://f.test/staff-directory', anchor: 'Staff Directory', title: null },
    ]) {
      expect(isRosterPage(nonRoster), nonRoster.url).toBe(false);
    }
  });

  it('limits are unchanged', () => {
    const pages = Array.from({ length: 40 }, (_, i) =>
      page(`https://f.test/${String(i).padStart(2, '0')}`, {
        anchor: i % 2 === 0 ? 'Council members' : 'Sample ballot',
      }),
    );
    expect(MAX_SELECTED_PER_JURISDICTION).toBe(6);
    expect(selectPages(pages)).toHaveLength(6);
  });

  it('the page kind of each index reason', () => {
    expect(pageKindOf('keyword:3')).toBe('site');
    expect(pageKindOf('notice:2')).toBe('notice');
    expect(pageKindOf('roster:1')).toBe('roster');
    expect(pageKindOf('calendar_page')).toBe('calendar');
    expect(pageKindOf('roster_url')).toBe('roster');
    expect(pageKindOf('not_selected')).toBeNull();
    expect(pageKindOf('body:members')).toBeNull();
  });

  it('a filing or candidate page is a notice page', () => {
    const [notice, plain] = selectPages([
      page('https://f.test/x', { anchor: 'Candidate information' }),
      page('https://f.test/clerk-of-the-board'),
    ]);
    expect(notice?.notice).toBe(true);
    expect(plain?.notice).toBe(false);
  });

  it('a host with a parser yields no unit', async () => {
    expect(HOST_PARSERS.size).toBe(0);
    expect(parserFor('www.fixturecounty.test')).toBeNull();
    const parsers: ReadonlyMap<string, HostParser> = new Map([
      ['parsed.fixturecounty.test', { host: 'parsed.fixturecounty.test' }],
    ]);
    const bucket = createMemoryBucket();
    const sha = await cacheRaw(bucket, '<html><title>Clerk</title></html>', 'html');
    const pages = [
      fetchedOk('https://parsed.fixturecounty.test/clerk', sha, 'html'),
      fetchedOk('https://www.fixturecounty.test/clerk', sha, 'html'),
    ];
    const split = splitByParser(
      selectPages(pages).map((s) => s.page),
      parsers,
    );
    expect(split.parsed.map((p) => p.url)).toEqual(['https://parsed.fixturecounty.test/clerk']);
    expect(split.ai.map((p) => p.url)).toEqual(['https://www.fixturecounty.test/clerk']);
  });
});
