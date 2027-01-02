import { describe, expect, it } from 'vitest';
import { heldDiscoveryCandidatesForState } from '../crawl/bodies-discover.ts';
import {
  filterPaidSearchByHeldAddresses,
  heldDiscoverySweepTargets,
  loadHeldDiscoverySweepTargets,
} from '../ops/collection/weekly-sweep.ts';
import {
  allVacancyNewspaperHosts,
  buildHeldBoardUnitKeyIndex,
  countyPapersForState,
  eligibleCountyVotePapers,
  hasUnreadHeldAddress,
  heldUrlsForKey,
  loadCoDirectNoticeUrls,
  loadCouncilMinutesUrls,
  loadCountyLocalVotePapers,
  loadHeldBoardAddresses,
  loadHeldDiscoveries,
  loadOtherLaneUrls,
  loadSingleBoardWatches,
  loadVacancyNewspaperRssFeeds,
  resolveHeldBoardUnitKey,
  vacancyRssFeedsForState,
} from './held-discoveries.ts';

describe('held discovery registries', () => {
  it('loads and schema-validates all committed address-only JSON registries under data/discovered/', async () => {
    const [boards, singleBoards, minutes, papers, otherLanes, rssFeeds, coDirect] =
      await Promise.all([
        loadHeldBoardAddresses(),
        loadSingleBoardWatches(),
        loadCouncilMinutesUrls(),
        loadCountyLocalVotePapers(),
        loadOtherLaneUrls(),
        loadVacancyNewspaperRssFeeds(),
        loadCoDirectNoticeUrls(),
      ]);

    expect(boards.entries.length).toBeGreaterThanOrEqual(2095);
    expect(singleBoards.entries.length).toBeGreaterThanOrEqual(500);
    expect(singleBoards.entries.filter((e) => e.free_recurring).length).toBeGreaterThanOrEqual(460);
    const totalOpenSeats = boards.entries.reduce((sum, e) => sum + (e.seats_open ?? 0), 0);
    expect(totalOpenSeats).toBeGreaterThanOrEqual(10_100);

    expect(minutes.entries).toHaveLength(197);
    expect(minutes.entries.filter((e) => e.votes_printed === 'names')).toHaveLength(17);
    expect(minutes.entries.find((e) => e.unit_key === 'census:177137')?.url).toBe(
      'https://eauclairewi.granicus.com/ViewPublisher.php?view_id=1',
    );

    expect(papers.county_papers).toHaveLength(38);
    expect(papers.county_papers.filter((p) => p.opened)).toHaveLength(29);
    expect(papers.multi_board_directories.length).toBeGreaterThanOrEqual(8);
    expect(
      papers.multi_board_directories.filter((d) => d.state === 'PA').length,
    ).toBeGreaterThanOrEqual(7);
    expect(papers.multi_board_directories.some((d) => d.state === 'OK')).toBe(true);

    expect(otherLanes.entries).toHaveLength(138);
    expect(rssFeeds.feeds).toHaveLength(251);
    expect((rssFeeds.candidate_hosts ?? []).length).toBe(268);
    expect(coDirect.entries).toHaveLength(29);
  });

  it('blocks paid search via hasUnreadHeldAddress until held URLs are read', async () => {
    const index = await loadHeldDiscoveries();

    // Board held by office slug
    const sampleSlug = 'ca-brisbane-city-council-member';
    expect(hasUnreadHeldAddress(sampleSlug, undefined, index)).toBe(true);
    const urls = heldUrlsForKey(sampleSlug, index);
    expect(urls).toEqual(['https://brisbaneca.civicclerk.com/']);
    expect(hasUnreadHeldAddress(sampleSlug, new Set(urls), index)).toBe(false);
    expect(hasUnreadHeldAddress(sampleSlug, new Set([sampleSlug]), index)).toBe(false);

    // Board held by census unit_key (council minutes / CO direct notice / other lanes)
    expect(hasUnreadHeldAddress('census:111616', undefined, index)).toBe(true);
    expect(hasUnreadHeldAddress('census:215982', undefined, index)).toBe(true);
    expect(hasUnreadHeldAddress('census:999999', undefined, index)).toBe(false);
  });

  it('exposes state-filtered county local-vote papers and verified free RSS feeds', async () => {
    const index = await loadHeldDiscoveries();
    const pa = countyPapersForState('PA', index);
    expect(pa.multiBoardDirectories.length).toBeGreaterThanOrEqual(7);

    const il = countyPapersForState('IL', index);
    expect(il.countyPapers.some((p) => p.county === 'Champaign' && p.opened)).toBe(true);

    const caFeeds = vacancyRssFeedsForState('CA', index);
    expect(caFeeds.length).toBeGreaterThan(0);
    expect(caFeeds.every((f) => f.states.includes('CA'))).toBe(true);

    const withUntagged = vacancyRssFeedsForState('CA', index, true);
    expect(withUntagged.length).toBeGreaterThan(caFeeds.length);

    const eligiblePapers = eligibleCountyVotePapers(undefined, index);
    expect(eligiblePapers.length).toBeGreaterThanOrEqual(18);
    expect(eligiblePapers.some((p) => p.county === 'Champaign')).toBe(false);

    const allPapers = allVacancyNewspaperHosts(undefined, index);
    expect(allPapers.feeds.length + allPapers.candidateHosts.length).toBe(519);
  });

  it('actively feeds bodies-discover candidates and weekly-sweep targets from all five held registries', async () => {
    const index = await loadHeldDiscoveries();

    // bodies-discover caller: consumes heldBoards, councilMinutes (with meetings role), and otherLanes
    const wiCandidates = heldDiscoveryCandidatesForState('WI', index);
    expect(
      wiCandidates.get('census:177137')?.some((c) => c.pages?.some((p) => p.role === 'meetings')),
    ).toBe(true);

    // weekly-sweep caller: consumes held boards, council minutes, county papers, other lanes, and RSS feeds
    const sweepNoRss = heldDiscoverySweepTargets({ index });
    const sweepWithRss = await loadHeldDiscoverySweepTargets({ includeRssFeeds: true });
    expect(sweepNoRss.length).toBeGreaterThan(2000);
    expect(sweepWithRss.length).toBeGreaterThan(sweepNoRss.length);

    // Pre-search gate actively blocks unread held keys and allows read/unheld keys
    const gate = filterPaidSearchByHeldAddresses(
      ['ca-brisbane-city-council-member', 'census:111616', 'census:999999'],
      new Set(['https://brisbaneca.civicclerk.com/']),
      index,
    );
    expect(gate.allowed).toEqual(['ca-brisbane-city-council-member', 'census:999999']);
    expect(gate.held).toEqual(['census:111616']);
  });

  it('resolves held-board-addresses.json entries without literal unit_key via office_slugs and unambiguous jurisdiction fallback', async () => {
    const index = await loadHeldDiscoveries();
    const piedmont = index.heldBoards.entries.find((e) =>
      e.office_slugs.includes('ca-piedmont-city-council-member'),
    );
    expect(piedmont).toBeDefined();
    if (piedmont === undefined) return;
    expect(piedmont.unit_key).toBeUndefined();

    // 1. Resolve via office_slugs -> jurisdiction_key
    const slugResolver = buildHeldBoardUnitKeyIndex({
      unitKeyByOfficeSlug: new Map([
        ['ca-piedmont-city-council-member', 'census:101001'],
        ['ca-huron-city-council-member', 'census:101002'],
        ['ca-mendocino-unified-school-district-governing-board-member', 'census:101003'],
      ]),
    });
    expect(resolveHeldBoardUnitKey(piedmont, slugResolver)).toBe('census:101001');

    // Conflicting office_slugs never guess.
    const conflictResolver = buildHeldBoardUnitKeyIndex({
      unitKeyByOfficeSlug: new Map([
        ['slug-a', 'census:200001'],
        ['slug-b', 'census:200002'],
      ]),
    });
    expect(
      resolveHeldBoardUnitKey(
        {
          state: 'CA',
          kind: 'city',
          body: 'Sample City',
          county: 'Sample County',
          office_slugs: ['slug-a', 'slug-b'],
        },
        conflictResolver,
      ),
    ).toBeNull();

    // 2. Unambiguous (state, kind, body[, county]) fallback when office_slugs are not yet indexed.
    const fallbackResolver = buildHeldBoardUnitKeyIndex({
      jurisdictions: [
        {
          source_key: 'census:300001',
          state: 'CA',
          kind: 'city',
          name: 'Piedmont city',
          county: 'Alameda County',
        },
        {
          source_key: 'census:300002',
          state: 'OH',
          kind: 'township',
          name: 'Washington township',
          county: 'Franklin County',
        },
        {
          source_key: 'census:300003',
          state: 'OH',
          kind: 'township',
          name: 'Washington township',
          county: 'Lucas County',
        },
      ],
    });
    expect(resolveHeldBoardUnitKey(piedmont, fallbackResolver)).toBe('census:300001');
    // Ambiguous same-name township without county -> null; with county -> resolves cleanly.
    expect(
      resolveHeldBoardUnitKey(
        {
          state: 'OH',
          kind: 'township',
          body: 'Washington township',
          county: '',
          office_slugs: ['oh-washington-twp-trustee'],
        },
        fallbackResolver,
      ),
    ).toBeNull();
    expect(
      resolveHeldBoardUnitKey(
        {
          state: 'OH',
          kind: 'township',
          body: 'Washington township',
          county: 'Lucas County',
          office_slugs: ['oh-washington-twp-trustee'],
        },
        fallbackResolver,
      ),
    ).toBe('census:300003');

    // 3. Resolved held-board entries enter heldDiscoveryCandidatesForState (upgrading http -> https).
    const caCandidates = heldDiscoveryCandidatesForState('CA', index, undefined, slugResolver);
    expect(
      caCandidates.get('census:101001')?.some((c) => c.url === 'https://ci.piedmont.ca.us/'),
    ).toBe(true);
    expect(caCandidates.get('census:101002')?.some((c) => c.url === 'https://huronca.gov/')).toBe(
      true,
    );
    expect(
      caCandidates.get('census:101003')?.some((c) => c.url === 'https://mendocinousd.org/'),
    ).toBe(true);
  });
});
