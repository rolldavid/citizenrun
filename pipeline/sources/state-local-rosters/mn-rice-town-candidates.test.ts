import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  RICE_COUNTY_TOWNSHIPS,
  SOURCE_IDS,
  isRiceCandidateStoryWindow,
  marchTownElectionDate,
  parseRiceCandidateStory,
  parseSouthernMinnCandidateSearchJson,
  readMnRiceTownCandidates,
} from './mn-rice-town-candidates.ts';

describe('mn-rice-town-candidates', () => {
  it('enforces the January 13–31 active window strictly', () => {
    expect(SOURCE_IDS).toEqual(['mn-rice-town-candidates']);
    expect(RICE_COUNTY_TOWNSHIPS).toHaveLength(14);
    expect(isRiceCandidateStoryWindow('2027-01-12')).toBe(false);
    expect(isRiceCandidateStoryWindow('2027-01-13')).toBe(true);
    expect(isRiceCandidateStoryWindow('2027-01-23')).toBe(true);
    expect(isRiceCandidateStoryWindow('2027-01-31')).toBe(true);
    expect(isRiceCandidateStoryWindow('2027-02-01')).toBe(false);
    expect(isRiceCandidateStoryWindow('2026-12-26')).toBe(false);
  });

  it('computes the exact second Tuesday in March for Rice County town elections', () => {
    expect(marchTownElectionDate(2026)).toBe('2026-03-10');
    expect(marchTownElectionDate(2027)).toBe('2027-03-09');
    expect(marchTownElectionDate(2028)).toBe('2028-03-14');
    expect(marchTownElectionDate(2029)).toBe('2029-03-13');
  });

  it('parses Faribault Daily News JSON search hits and Rice County candidate slates including unfiled seats', () => {
    const searchJson = JSON.stringify({
      rows: [
        {
          title: '2027 township elections just weeks away: slate of candidates set',
          url: '/faribault_daily_news/news/2027-township-slate-of-candidates-set/',
          starttime: '2027-01-18T12:00:00-06:00',
        },
        {
          title: '2026 township elections just weeks away: slate of candidates set',
          url: '/faribault_daily_news/news/2026-township-elections-just-weeks-away-slate-of-candidates-set/',
          starttime: '2026-01-17T12:00:00-06:00',
        },
      ],
    });
    const hits = parseSouthernMinnCandidateSearchJson(searchJson, 2027);
    expect(hits).toEqual([
      {
        title: '2027 township elections just weeks away: slate of candidates set',
        url: 'https://www.southernminn.com/faribault_daily_news/news/2027-township-slate-of-candidates-set/',
        publishedDate: '2027-01-18',
      },
    ]);

    const storyHtml = `
      <article>
        <h3>Bridgewater Township</h3>
        <p>Supervisor Seat A: Alice Anderson (incumbent), Bob Baker</p>
        <p>Clerk: Ignored Appointed</p>
        <p>Treasurer: Carol Clark</p>
        <h3>Cannon City Township</h3>
        <p>Supervisor: David Davis</p>
        <p>Treasurer: No one filed</p>
        <h3>Forest Township</h3>
        <p>Supervisor: Elena Evans</p>
        <p>Treasurer: Ignored Appointed</p>
      </article>
    `;
    const firstHit = hits[0];
    expect(firstHit).toBeDefined();
    if (firstHit === undefined) return;
    const contests = parseRiceCandidateStory(storyHtml, firstHit.url, firstHit.publishedDate);
    expect(contests).toEqual([
      {
        state: 'MN',
        county: 'Rice',
        town: 'Bridgewater',
        censusKey: 'census:129053',
        office: 'Supervisor',
        seat: 'Seat A',
        electionDate: '2027-03-09',
        candidates: ['Alice Anderson', 'Bob Baker'],
        nobodyFiled: false,
        sourceUrl: firstHit.url,
        publishedDate: '2027-01-18',
      },
      {
        state: 'MN',
        county: 'Rice',
        town: 'Bridgewater',
        censusKey: 'census:129053',
        office: 'Treasurer',
        seat: null,
        electionDate: '2027-03-09',
        candidates: ['Carol Clark'],
        nobodyFiled: false,
        sourceUrl: firstHit.url,
        publishedDate: '2027-01-18',
      },
      {
        state: 'MN',
        county: 'Rice',
        town: 'Cannon City',
        censusKey: 'census:168346',
        office: 'Supervisor',
        seat: null,
        electionDate: '2027-03-09',
        candidates: ['David Davis'],
        nobodyFiled: false,
        sourceUrl: firstHit.url,
        publishedDate: '2027-01-18',
      },
      {
        state: 'MN',
        county: 'Rice',
        town: 'Cannon City',
        censusKey: 'census:168346',
        office: 'Treasurer',
        seat: null,
        electionDate: '2027-03-09',
        candidates: [],
        nobodyFiled: true,
        sourceUrl: firstHit.url,
        publishedDate: '2027-01-18',
      },
      {
        state: 'MN',
        county: 'Rice',
        town: 'Forest',
        censusKey: 'census:129054',
        office: 'Supervisor',
        seat: null,
        electionDate: '2027-03-09',
        candidates: ['Elena Evans'],
        nobodyFiled: false,
        sourceUrl: firstHit.url,
        publishedDate: '2027-01-18',
      },
    ]);
  });

  it('returns inactive outside Jan 13–31 without calling the fetcher', async () => {
    let fetched = false;
    const ctx = {
      today: '2027-01-12',
      fetcher: {
        fetch: () => {
          fetched = true;
          return Promise.resolve({ kind: 'error', status: 500, reason: 'http_status' });
        },
      },
    } as unknown as RunContext;

    const result = await readMnRiceTownCandidates(ctx);
    expect(result).toEqual({
      kind: 'inactive',
      source: 'mn-rice-town-candidates',
      today: '2027-01-12',
      contests: [],
    });
    expect(fetched).toBe(false);
  });
});
