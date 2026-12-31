import { describe, expect, it } from 'vitest';
import {
  KS_2026_CLERK_EFFECTIVE_DATE,
  KS_2026_CLERK_TERM_END,
  KS_IKE_LAB_HOME_URL,
  KS_TOWNSHIP_CLERKS_2026,
  SOURCE_IDS,
  aggregateAndResolveKsTownshipClerks,
  discoverKsIkeLab2026TownshipsUrl,
  isJokeOrInvalidKsCandidateName,
  loadKsTownshipClerks2026Registry,
  normalizeKsTownshipContestName,
  parseKsIkeLab2026CountyLinks,
  parseKsIkeLab2026TownshipClerksHtml,
  readKs2026TownshipClerks,
  rowsFromKsTownshipClerksRegistry,
  type KsTownshipClerkContestFragment,
} from './ks-township-clerks-2026.ts';
import { isTermEndBeyondReaderFloor, rowCarriesContact } from './types.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';

describe('ks-township-clerks-2026', () => {
  it('loads and validates all 49 verified county papers with exact official/unofficial and missing-township counts', async () => {
    expect(SOURCE_IDS).toEqual(['ks-township-clerks-2026']);
    const registry = await loadKsTownshipClerks2026Registry();
    expect(registry.state).toBe('KS');
    expect(registry.election_date).toBe('2026-11-03');
    expect(registry.effective_date).toBe(KS_2026_CLERK_EFFECTIVE_DATE);
    expect(registry.term_end).toBe(KS_2026_CLERK_TERM_END);
    expect(registry.county_papers).toHaveLength(49);

    const unofficial = registry.county_papers.filter((p) => !p.official).map((p) => p.county);
    expect(unofficial.sort()).toEqual([
      'Franklin',
      'Leavenworth',
      'Lyon',
      'Montgomery',
      'Phillips',
      'Pottawatomie',
      'Washington',
    ]);

    const officialNew = registry.county_papers
      .filter((p) => p.official)
      .reduce((acc, p) => acc + p.new_named, 0);
    const unofficialNew = registry.county_papers
      .filter((p) => !p.official)
      .reduce((acc, p) => acc + p.new_named, 0);
    expect(officialNew).toBe(222);
    expect(unofficialNew).toBe(49);
    expect(officialNew + unofficialNew).toBe(271);

    const missingTotal = registry.county_papers.reduce((acc, p) => acc + p.missing_townships, 0);
    expect(missingTotal).toBe(47);

    // Special county parsing flags are explicitly recorded.
    const byCounty = new Map(registry.county_papers.map((p) => [p.county, p]));
    expect(byCounty.get('Atchison')?.parse_rules.split_township_parts).toBe(true);
    expect(byCounty.get('Cheyenne')?.parse_rules.split_township_parts).toBe(true);
    expect(byCounty.get('Finney')?.parse_rules.split_township_parts).toBe(true);
    expect(byCounty.get('Leavenworth')?.parse_rules.strip_polling_place_prefix).toBe(true);
    expect(byCounty.get('Pawnee')?.parse_rules.filter_joke_names).toBe(true);
    expect(byCounty.get('Lyon')?.parse_rules.filter_joke_names).toBe(true);
    expect(byCounty.get('Morton')?.parse_rules.min_votes_to_win).toBe(3);
  });

  it('normalizes Leavenworth polling-place prefixes and multi-part township headings', () => {
    expect(
      normalizeKsTownshipContestName('Basehor Community Library - Fairmount Township Clerk', {
        stripPollingPlacePrefix: true,
      }),
    ).toBe('Fairmount');
    expect(
      normalizeKsTownshipContestName('Easton Fire Station / Easton Township Clerk', {
        stripPollingPlacePrefix: true,
      }),
    ).toBe('Easton');
    expect(
      normalizeKsTownshipContestName('Tonganoxie VFW: Tonganoxie Township Clerk', {
        stripPollingPlacePrefix: true,
      }),
    ).toBe('Tonganoxie');
    expect(normalizeKsTownshipContestName('Benton Township - Part 1 Clerk')).toBe('Benton');
    expect(normalizeKsTownshipContestName('Benton Township - Part 2 Clerk')).toBe('Benton');
    expect(normalizeKsTownshipContestName('Wano Township Precinct 1 Clerk')).toBe('Wano');
    expect(normalizeKsTownshipContestName('Wano Township Precinct 2 Clerk')).toBe('Wano');
    expect(normalizeKsTownshipContestName('Garden City Township Clerk (Page 3 of 4)')).toBe(
      'Garden City',
    );
  });

  it('filters joke, fictional, and invalid/fictitious candidate names while accepting real names', () => {
    expect(isJokeOrInvalidKsCandidateName('Mickey Mouse')).toBe(true);
    expect(isJokeOrInvalidKsCandidateName('Santa Claus')).toBe(true);
    expect(isJokeOrInvalidKsCandidateName('Invalid or Fictitious')).toBe(true);
    expect(isJokeOrInvalidKsCandidateName('None of the Above')).toBe(true);
    expect(isJokeOrInvalidKsCandidateName('Batman')).toBe(true);
    expect(isJokeOrInvalidKsCandidateName('Write-In: Darth Vader')).toBe(true);
    expect(isJokeOrInvalidKsCandidateName('Vacant')).toBe(true);
    expect(isJokeOrInvalidKsCandidateName('Clara Vance')).toBe(false);
    expect(isJokeOrInvalidKsCandidateName('Owen Mercer, Jr.')).toBe(false);
  });

  it('enforces Jan 11 handover, sums split townships, strips polling prefixes, filters joke names, marks write-ins, and holds unofficial papers', () => {
    const fragments: KsTownshipClerkContestFragment[] = [
      // Atchison: Benton split into two parts — Clara Vance leads Part 1 (40 vs 35),
      // but Owen Mercer leads after summing both parts (85 vs 60).
      {
        county: 'Atchison',
        rawHeading: 'Benton Township - Part 1 Clerk',
        sourceUrl: 'https://www.atchisoncountyks.org/example-2026.pdf',
        official: true,
        page: 4,
        candidates: [
          { name: 'Clara Vance', votes: 40, writeIn: false },
          { name: 'Owen Mercer', votes: 35, writeIn: false },
        ],
      },
      {
        county: 'Atchison',
        rawHeading: 'Benton Township - Part 2 Clerk',
        sourceUrl: 'https://www.atchisoncountyks.org/example-2026.pdf',
        official: true,
        page: 5,
        candidates: [
          { name: 'Clara Vance', votes: 20, writeIn: false },
          { name: 'Owen Mercer', votes: 50, writeIn: false },
        ],
      },
      // Cheyenne: Wano split into two precinct contests.
      {
        county: 'Cheyenne',
        rawHeading: 'Wano Township Precinct 1 Clerk',
        sourceUrl: 'https://cncoks.us/example-2026.pdf',
        official: true,
        candidates: [{ name: 'Nora Halstead', votes: 18, writeIn: false }],
      },
      {
        county: 'Cheyenne',
        rawHeading: 'Wano Township Precinct 2 Clerk',
        sourceUrl: 'https://cncoks.us/example-2026.pdf',
        official: true,
        candidates: [{ name: 'Nora Halstead', votes: 24, writeIn: false }],
      },
      // Finney: four-page contest with Invalid or Fictitious skipped and write-in winner marked.
      {
        county: 'Finney',
        rawHeading: 'Sherlock Township Clerk (Page 1 of 4)',
        sourceUrl: 'https://www.finneycountyks.gov/example-2026.pdf',
        official: true,
        candidates: [
          { name: 'Invalid or Fictitious', votes: 19, writeIn: true },
          { name: 'Write-In: Tessa Dalton', votes: 9, writeIn: true },
        ],
      },
      {
        county: 'Finney',
        rawHeading: 'Sherlock Township Clerk (Page 2 of 4)',
        sourceUrl: 'https://www.finneycountyks.gov/example-2026.pdf',
        official: true,
        candidates: [{ name: 'Write-In: Tessa Dalton', votes: 12, writeIn: true }],
      },
      // Pawnee: joke write-ins filtered before ranking.
      {
        county: 'Pawnee',
        rawHeading: 'Larned Township Clerk',
        sourceUrl: 'https://www.pawneecountykansas.com/example-2026.pdf',
        official: true,
        candidates: [
          { name: 'Mickey Mouse', votes: 15, writeIn: true },
          { name: 'Santa Claus', votes: 8, writeIn: true },
          { name: 'Grant Holloway', votes: 11, writeIn: true },
        ],
      },
      // Leavenworth (official override test for polling-place prefix stripping).
      {
        county: 'Leavenworth',
        rawHeading: 'Basehor Community Library - Fairmount Township Clerk',
        sourceUrl: 'https://www.livevoterturnout.com/example-official.html',
        official: true,
        stripPollingPlacePrefix: true,
        candidates: [{ name: 'Maren Lindholm', votes: 312, writeIn: false }],
      },
      // Washington: unofficial paper -> MUST be held.
      {
        county: 'Washington',
        rawHeading: 'Hanover Township Clerk',
        sourceUrl: 'https://washingtoncountyks.gov/example-unofficial.pdf',
        official: false,
        candidates: [{ name: 'Paulina Kent', votes: 95, writeIn: false }],
      },
      // Marion: unresolved tie -> MUST be held.
      {
        county: 'Marion',
        rawHeading: 'Center Township Clerk',
        sourceUrl: 'https://www.marioncoks.net/example-2026.pdf',
        official: true,
        candidates: [
          { name: 'Devon Brooks', votes: 7, writeIn: true },
          { name: 'Sonia Alvarez', votes: 7, writeIn: true },
        ],
      },
      // Cowley: tie broken by coin toss (explicitly printed) -> seated.
      {
        county: 'Cowley',
        rawHeading: 'Vernon Township Clerk',
        sourceUrl: 'https://www.cowleycountyks.gov/example-2026.pdf',
        official: true,
        tieBreakerWinner: 'Hannah Briggs',
        candidates: [
          { name: 'Hannah Briggs', votes: 6, writeIn: true },
          { name: 'Eliot Park', votes: 6, writeIn: true },
        ],
      },
      // Morton: requires 3 votes to win -> 2 votes held.
      {
        county: 'Morton',
        rawHeading: 'Taloga Township Clerk',
        sourceUrl: 'https://mtcoks.com/example-2026.pdf',
        official: true,
        minVotesToWin: 3,
        candidates: [{ name: 'Caleb Monroe', votes: 2, writeIn: true }],
      },
    ];

    // Before Jan 11, 2027: ZERO 2026 clerks show.
    const before = aggregateAndResolveKsTownshipClerks(fragments, { today: '2027-01-10' });
    expect(before.rows).toEqual([]);
    expect(before.heldBeforeHandover.length).toBe(6);
    expect(before.heldUnofficial.map((h) => h.county)).toEqual(['Washington']);
    expect(before.heldTies.map((h) => h.county)).toEqual(['Marion']);
    expect(before.filteredJokeCandidates).toBe(3);

    // On Jan 11, 2027: all 6 official verified clerks show, unofficial/ties/low-votes stay held.
    const onHandover = aggregateAndResolveKsTownshipClerks(fragments, { today: '2027-01-11' });
    expect(onHandover.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      onHandover.resolved.map((r) => [
        r.county,
        r.township,
        r.name,
        r.votes,
        r.writeIn,
        r.partsMerged,
      ]),
    ).toEqual([
      ['Atchison', 'Benton', 'Owen Mercer', 85, false, 2],
      ['Cheyenne', 'Wano', 'Nora Halstead', 42, false, 2],
      ['Cowley', 'Vernon', 'Hannah Briggs', 6, true, 1],
      ['Finney', 'Sherlock', 'Tessa Dalton', 21, true, 2],
      ['Leavenworth', 'Fairmount', 'Maren Lindholm', 312, false, 1],
      ['Pawnee', 'Larned', 'Grant Holloway', 11, true, 1],
    ]);

    // Write-in winners explicitly note `elected by write-in` in their quote.
    const finneyRow = onHandover.rows.find((r) => r.unit.name === 'Sherlock township');
    expect(finneyRow?.quote).toContain('elected by write-in');
    expect(finneyRow?.termStart).toBe('2027-01-11');
    expect(finneyRow?.termEnd).toBe('2031-01-13');
    expect(finneyRow?.asOf).toBe('2026-11-03');

    // Unofficial Washington paper and Morton < 3 votes remain held.
    expect(onHandover.heldUnofficial).toHaveLength(1);
    expect(onHandover.heldTies).toHaveLength(1);
    expect(
      onHandover.heldOther.some((h) => h.county === 'Morton' && h.reason === 'below_min_votes'),
    ).toBe(true);
  });

  it('discovers ike-lab.com Nov 2026 statewide township list while ignoring primary and 2024 pages', async () => {
    const prePublishHtml = `<html><body>
      <a href="complete_elex_2024_gen_cotwp_list.html">2024 County and Township Results</a>
      <a href="complete_elex_2026_pri_prec_list.html">2026 Primary Precinct Committee</a>
    </body></html>`;
    expect(discoverKsIkeLab2026TownshipsUrl(prePublishHtml, KS_IKE_LAB_HOME_URL)).toEqual({
      published: false,
      listUrl: null,
      checkedUrl: KS_IKE_LAB_HOME_URL,
    });

    const publishedHtml = `<html><body>
      <a href="complete_elex_2024_gen_cotwp_list.html">2024 County and Township Results</a>
      <a href="complete_elex_2026_gen_cotwp_list.html">2026 General County and Township Results</a>
    </body></html>`;
    const found = discoverKsIkeLab2026TownshipsUrl(publishedHtml, KS_IKE_LAB_HOME_URL);
    expect(found).toEqual({
      published: true,
      listUrl: 'https://www.ike-lab.com/complete_elex_2026_gen_cotwp_list.html',
      checkedUrl: KS_IKE_LAB_HOME_URL,
    });

    const listHtml = `<html><body>
      <a href="complete_elex_2026_gen_cotwp_Lincoln.html">Lincoln County</a>
    </body></html>`;
    const links = parseKsIkeLab2026CountyLinks(listHtml, found.listUrl ?? '');
    expect(links).toEqual([
      {
        county: 'Lincoln',
        url: 'https://www.ike-lab.com/complete_elex_2026_gen_cotwp_Lincoln.html',
      },
    ]);

    const countyPageHtml = `<html><body>
      <h2>County Races</h2>
      <h4>County Clerk:</h4><br>Ignored County: 999*<br>
      <h2>Township Races</h2>
      <h4>Battle Creek Township Clerk:</h4><br>
      Lydia Rowan (R): 45*<br>
      Other (write-in): 2<br>
      <h4>Cedron Township Clerk:</h4><br>
      Martin Shaw (write-in): 8*<br>
      Other (write-in): 10<br>
      <h4>Colorado Township Clerk:</h4><br>
      Hidden Person: -2*<br>
      <h4>Grant Township Trustee:</h4><br>
      Not A Clerk: 80*<br>
    </body></html>`;

    // Before handover: 0 rows even when IKE Lab is live.
    const beforeCtx = tableContext(
      {
        [KS_IKE_LAB_HOME_URL]: new TextEncoder().encode(publishedHtml),
        'https://www.ike-lab.com/complete_elex_2026_gen_cotwp_list.html': new TextEncoder().encode(
          listHtml,
        ),
        'https://www.ike-lab.com/complete_elex_2026_gen_cotwp_Lincoln.html':
          new TextEncoder().encode(countyPageHtml),
      },
      '2027-01-10T12:00:00Z',
    );
    const beforeRead = await readKs2026TownshipClerks(beforeCtx.ctx);
    expect(beforeRead.kind).toBe('ok');
    if (beforeRead.kind === 'ok') {
      expect(beforeRead.rows).toEqual([]);
    }

    // On Jan 11, 2027: automatically reads IKE Lab statewide township clerks (and skips trustees, county clerk, and -2 hidden counts).
    const onCtx = tableContext(
      {
        [KS_IKE_LAB_HOME_URL]: new TextEncoder().encode(publishedHtml),
        'https://www.ike-lab.com/complete_elex_2026_gen_cotwp_list.html': new TextEncoder().encode(
          listHtml,
        ),
        'https://www.ike-lab.com/complete_elex_2026_gen_cotwp_Lincoln.html':
          new TextEncoder().encode(countyPageHtml),
      },
      '2027-01-11T12:00:00Z',
    );
    const onRead = await readKs2026TownshipClerks(onCtx.ctx);
    expect(onRead.directory).toBe(KS_TOWNSHIP_CLERKS_2026.key);
    expect(onRead.kind).toBe('ok');
    if (onRead.kind === 'ok') {
      expect(onRead.rows.map((r) => [r.unit.county, r.unit.name, r.holder?.full])).toEqual([
        ['Lincoln County', 'Battle Creek township', 'Lydia Rowan'],
        ['Lincoln County', 'Cedron township', 'Martin Shaw'],
      ]);
      expect(onRead.rows[1]?.quote).toContain('elected by write-in');
    }

    // Also verify direct parse helper and 1-year term-end floor helper.
    const parsedDirect = parseKsIkeLab2026TownshipClerksHtml(
      countyPageHtml,
      'Lincoln',
      'https://www.ike-lab.com/complete_elex_2026_gen_cotwp_Lincoln.html',
      '2027-01-11',
    );
    expect(parsedDirect.rows).toHaveLength(2);
    expect(isTermEndBeyondReaderFloor('2031-01-13', '2031-06-01')).toBe(false);
    expect(isTermEndBeyondReaderFloor('2031-01-13', '2032-01-14')).toBe(true);
  });

  it('validates rowsFromKsTownshipClerksRegistry with curated synthetic rows and unofficial holds', async () => {
    const base = await loadKsTownshipClerks2026Registry();
    const withSynthetic = {
      ...base,
      clerks: [
        {
          county: 'Jewell',
          township: 'Athens',
          name: 'Evelyn Park',
          votes: 14,
          write_in: true,
          official: true,
          source_url: 'https://example.invalid/jewell-2026.pdf',
          page: 2,
          note: null,
        },
        {
          county: 'Washington',
          township: 'Barnes',
          name: 'Arthur Cole',
          votes: 31,
          write_in: false,
          official: true, // county paper itself is unofficial -> must stay held!
          source_url: 'https://example.invalid/washington-2026.pdf',
          page: 1,
          note: null,
        },
      ],
    };

    const before = rowsFromKsTownshipClerksRegistry(withSynthetic, '2027-01-10');
    expect(before.rows).toEqual([]);
    expect(before.heldBeforeHandover).toHaveLength(1);
    expect(before.heldUnofficial).toHaveLength(1);

    const onDay = rowsFromKsTownshipClerksRegistry(withSynthetic, '2027-01-11');
    expect(onDay.rows).toHaveLength(1);
    expect(onDay.rows[0]?.unit).toEqual({
      state: 'KS',
      kind: 'township',
      name: 'Athens township',
      county: 'Jewell County',
    });
    expect(onDay.rows[0]?.holder?.full).toBe('Evelyn Park');
    expect(onDay.rows[0]?.quote).toContain('elected by write-in');
    expect(onDay.heldUnofficial).toHaveLength(1);
  });
});
