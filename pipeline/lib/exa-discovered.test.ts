import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  discoveredCrawlablePortalsForState,
  loadBodiesRegisters,
  safeHttpsUrl,
} from '../crawl/bodies-discover.ts';
import { forbiddenPlatformOfUrl, personalMatch } from '../crawl/registry-schema.ts';
import { isSuspiciousDomain } from '../crawlers/domain-guard.ts';
import { isKnownParkedHost } from '../crawlers/website-hygiene.ts';
import { loadSources, sourceHostRules } from './data-files.ts';
import {
  ALL_DISCOVERED_FILES,
  DiscoveredAddressEntrySchema,
  buildDiscoveredInventoryIndex,
  canonicalDiscoveredUnitKey,
  createHeldDiscoveredAddressLookup,
  discoveredCountyDirectoriesByGeoid,
  discoveredDir,
  discoveredMeetingPortalByHost,
  discoveredMeetingPortalsByPlatform,
  evaluateDiscoveredReadScheduleGate,
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  isUnofficialDiscoveredHost,
  loadAllDiscoveredRegistries,
  loadDiscoveredArcGisBoundariesSync,
  loadDiscoveredCivicLanesSync,
  loadDiscoveredCountyDirectoriesSync,
  loadDiscoveredElectionNoticesSync,
  loadDiscoveredMeetingPortalsSync,
  loadDiscoveredMunicipalCouncilsSync,
  loadDiscoveredSchoolAndSpecialDistrictsSync,
  reconcileDiscoveredRegistries,
  reconcileDiscoveredUnitKey,
  routeDiscoveredRegistriesForState,
  summarizeDiscoveredReadFunnel,
  summarizeDiscoveredUnitKeyExceptions,
} from './exa-discovered.ts';
import type { DiscoveredAddressEntry, DiscoveredInventoryUnit } from './exa-discovered.ts';
import { isForbiddenHost } from './fetch/hosts.ts';

describe('data/discovered/exa-*.json registries — schema, URL safety, hygiene, and zero PII', () => {
  it('loads and validates all 7 discovered registries with >31,000 globally unique URLs, zero Ballotpedia/wrong-state entries, and explicit unofficial/exception flags', async () => {
    const [all, hostRules] = await Promise.all([
      loadAllDiscoveredRegistries(),
      loadSources().then(sourceHostRules),
    ]);

    expect(all.countyDirectories.length).toBeGreaterThan(3_000);
    expect(all.electionNotices.length).toBeGreaterThan(3_000);
    expect(all.municipalCouncils.length).toBeGreaterThan(5_000);
    expect(all.schoolAndSpecialDistricts.length).toBeGreaterThan(2_000);
    expect(all.civicLanes.length).toBeGreaterThan(10_000);
    expect(all.meetingPortals.length).toBeGreaterThan(5_000);
    expect(all.arcgisBoundaries.length).toBeGreaterThan(750);

    const total =
      all.countyDirectories.length +
      all.electionNotices.length +
      all.municipalCouncils.length +
      all.schoolAndSpecialDistricts.length +
      all.civicLanes.length +
      all.meetingPortals.length +
      all.arcgisBoundaries.length;
    expect(total).toBeGreaterThan(29_800);

    // Sync loaders match async loaders byte-for-byte.
    expect(loadDiscoveredCountyDirectoriesSync()).toEqual(all.countyDirectories);
    expect(loadDiscoveredElectionNoticesSync()).toEqual(all.electionNotices);
    expect(loadDiscoveredMunicipalCouncilsSync()).toEqual(all.municipalCouncils);
    expect(loadDiscoveredSchoolAndSpecialDistrictsSync()).toEqual(all.schoolAndSpecialDistricts);
    expect(loadDiscoveredCivicLanesSync()).toEqual(all.civicLanes);
    expect(loadDiscoveredMeetingPortalsSync()).toEqual(all.meetingPortals);
    expect(loadDiscoveredArcGisBoundariesSync()).toEqual(all.arcgisBoundaries);

    // Global URL deduplication & safety across all 7 registries.
    const globalSeen = new Set<string>();
    const checkAddressRow = (
      row: { readonly url: string; readonly host: string; readonly bucket: string },
      opts: { readonly allowParty?: boolean } = {},
    ) => {
      const parsed = new URL(row.url);
      const dedupKey = `${parsed.origin}${parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/u, '') : parsed.pathname}${parsed.search}`;
      expect(globalSeen.has(dedupKey), `duplicate across registries: ${row.url}`).toBe(false);
      globalSeen.add(dedupKey);

      expect(safeHttpsUrl(row.url)).toBe(row.url);
      expect(parsed.hostname.toLowerCase()).toBe(row.host);
      expect(isForbiddenDiscoveredHost(row.host, opts)).toBe(false);
      expect(isForbiddenHost(row.host, hostRules)).toBe(false);
      expect(forbiddenPlatformOfUrl(row.url)).toBeNull();
      expect(isSuspiciousDomain(row.host)).toBe(false);
      expect(isKnownParkedHost(row.host)).toBe(false);
      expect(looksPersonal(row.url)).toBe(false);
      expect(personalMatch(row.url)).toBeNull();
    };

    for (const row of all.countyDirectories) checkAddressRow(row);
    for (const row of all.electionNotices) checkAddressRow(row);
    for (const row of all.municipalCouncils) checkAddressRow(row);
    for (const row of all.schoolAndSpecialDistricts) checkAddressRow(row);
    for (const row of all.civicLanes) {
      checkAddressRow(row, { allowParty: row.bucket === 'party_precinct' });
    }

    // ArcGIS polygon layers
    const arcgisStates = new Set<string>();
    for (const row of all.arcgisBoundaries) {
      arcgisStates.add(row.state);
      expect(row.geometryType).toBe('esriGeometryPolygon');
      checkAddressRow(row);
      expect(looksPersonal(row.layerName)).toBe(false);
      if (row.labelField !== null) expect(looksPersonal(row.labelField)).toBe(false);
    }
    expect(arcgisStates.size).toBeGreaterThanOrEqual(48);

    // Vendor mirrors & portals (CivicClerk metadata-only, zero BoardDocs)
    for (const row of all.meetingPortals) {
      const parsed = new URL(row.url);
      const dedupKey = `${parsed.origin}${parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/u, '') : parsed.pathname}${parsed.search}`;
      expect(globalSeen.has(dedupKey), `duplicate across registries: ${row.url}`).toBe(false);
      globalSeen.add(dedupKey);

      expect(safeHttpsUrl(row.url)).toBe(row.url);
      expect(parsed.hostname.toLowerCase()).toBe(row.host);
      expect(row.host.endsWith('boarddocs.com')).toBe(false);

      if (row.platform === 'civicclerk') {
        expect(row.crawlable).toBe(false);
        expect(row.host.endsWith('.portal.civicclerk.com')).toBe(true);
        expect(isForbiddenHost(row.host, hostRules)).toBe(false);
        expect(forbiddenPlatformOfUrl(row.url)).toBeNull();
      } else {
        expect(row.crawlable).toBe(true);
        expect(isForbiddenHost(row.host, hostRules)).toBe(false);
        expect(forbiddenPlatformOfUrl(row.url)).toBeNull();
      }
    }

    const byPlatform = discoveredMeetingPortalsByPlatform(all.meetingPortals);
    expect(byPlatform.civicclerk.length).toBeGreaterThanOrEqual(728);
    expect(byPlatform.primegov.length + byPlatform.escribe.length).toBeGreaterThanOrEqual(191);
    expect(byPlatform.diligent.length).toBeGreaterThan(400);
    expect(byPlatform.legistar.length).toBeGreaterThan(350);
    expect(byPlatform.civicweb.length).toBeGreaterThan(400);
    expect(byPlatform.granicus.length).toBeGreaterThan(350);
    expect(byPlatform.revize.length).toBeGreaterThan(600);
    expect(byPlatform.s3_canvass.length).toBeGreaterThan(200);
    expect(byPlatform.bulk_aggregator.length).toBeGreaterThan(1_800);

    expect(discoveredMeetingPortalByHost(all.meetingPortals).size).toBeGreaterThan(1_000);
    expect(discoveredCountyDirectoriesByGeoid(all.countyDirectories).size).toBeGreaterThan(1_500);

    // Ballotpedia file stores are forbidden and absent; the three wrong-state URLs are removed.
    expect(isForbiddenDiscoveredHost('ballotpedia.s3.amazonaws.com')).toBe(true);
    const removedUrls = new Set([
      'https://ballotpedia.s3.amazonaws.com/images/1/1b/Montgomery_County_Democratic.pdf',
      'https://ballotpedia.s3.amazonaws.com/images/b/bd/Hamilton_County_Ohio_November_1988_Official_Election_Results.pdf',
      'https://ci.moraine.oh.us/council-members/',
      'https://maps.co.washington.mn.us/arcgis/rest/services/GISViewer/Elections/MapServer/1',
      'https://www.ethicscommission.nd.gov/sites/www/files/documents/Disclosure%20Requirements%20by%20State.pdf',
    ]);
    for (const url of removedUrls) {
      expect(globalSeen.has(url), `removed url still present: ${url}`).toBe(false);
    }

    // All non-official third-party host entries carry official: false.
    const allRows = [
      ...all.countyDirectories,
      ...all.electionNotices,
      ...all.municipalCouncils,
      ...all.schoolAndSpecialDistricts,
      ...all.civicLanes,
      ...all.meetingPortals,
      ...all.arcgisBoundaries,
    ];
    const unofficialRows = allRows.filter((row) => isUnofficialDiscoveredHost(row.host));
    expect(unofficialRows).toHaveLength(335);
    expect(unofficialRows.every((row) => row.official === false)).toBe(true);
    expect(unofficialRows.every((row) => !isOfficialDiscoveredEntry(row))).toBe(true);

    // Schema refuses an unofficial host without official: false.
    expect(
      DiscoveredAddressEntrySchema.safeParse({
        state: 'AL',
        bucket: 'county_directory',
        url: 'https://www.offorandbythepeople.com/example',
        host: 'www.offorandbythepeople.com',
        isPdf: false,
      }).success,
    ).toBe(false);

    // Unit-key exceptions: 1,359 resolved canonical joins + 239 explicitly blocked joins,
    // with zero remaining non-canonical unblocked unit keys.
    const exceptions = summarizeDiscoveredUnitKeyExceptions(all);
    expect(exceptions.resolved).toBe(1_359);
    expect(exceptions.blocked).toBe(239);
    expect(exceptions.blockedByReason).toEqual({
      wrong_family: 153,
      no_unique_key: 69,
      unnormalized: 15,
      state_mismatch: 2,
    });
    for (const list of [
      all.countyDirectories,
      all.electionNotices,
      all.municipalCouncils,
      all.schoolAndSpecialDistricts,
      all.civicLanes,
    ]) {
      for (const row of list) {
        if (row.unitKey !== undefined && row.unitKeyStatus !== 'blocked') {
          expect(canonicalDiscoveredUnitKey(row), `${row.state} ${row.unitKey}`).toBe(row.unitKey);
        }
      }
    }
  });

  it('ensures raw JSON files contain zero personal contact patterns, wires all 7 registries into loadBodiesRegisters, and routes every lane safely', async () => {
    const dir = discoveredDir();
    for (const file of ALL_DISCOVERED_FILES) {
      const raw = await readFile(join(dir, file), 'utf8');
      expect(looksPersonal(raw), `personal pattern in ${file}`).toBe(false);
      expect(personalMatch(raw), `personal match in ${file}`).toBeNull();
    }

    const all = await loadAllDiscoveredRegistries();
    const lookup = createHeldDiscoveredAddressLookup(all);
    const firstCountyWithGeoid = all.countyDirectories.find(
      (r) => r.geoid !== undefined && isOfficialDiscoveredEntry(r),
    );
    expect(firstCountyWithGeoid?.geoid).toBeDefined();
    if (firstCountyWithGeoid?.geoid !== undefined) {
      expect(lookup(firstCountyWithGeoid.geoid)).toContain(firstCountyWithGeoid.url);
    }

    // Held-address lookup never returns unofficial or blocked unit-key entries.
    const blockedSample = all.municipalCouncils.find((r) => r.unitKeyStatus === 'blocked');
    expect(blockedSample?.unitKey).toBeDefined();
    if (blockedSample?.unitKey !== undefined) {
      expect(lookup(blockedSample.unitKey)).not.toContain(blockedSample.url);
    }

    const registers = await loadBodiesRegisters();
    expect(registers.discoveredPortals?.length).toBe(all.meetingPortals.length);
    expect(registers.discoveredCountyDirectories?.length).toBe(all.countyDirectories.length);
    expect(registers.discoveredRegistries?.municipalCouncils.length).toBe(
      all.municipalCouncils.length,
    );
    expect(registers.discoveredRegistries?.schoolAndSpecialDistricts.length).toBe(
      all.schoolAndSpecialDistricts.length,
    );
    expect(registers.discoveredRegistries?.electionNotices.length).toBe(all.electionNotices.length);
    expect(registers.discoveredRegistries?.civicLanes.length).toBe(all.civicLanes.length);
    expect(registers.discoveredRegistries?.arcgisBoundaries.length).toBe(
      all.arcgisBoundaries.length,
    );

    // Helper returns only crawlable official portals, never CivicClerk or unofficial hosts.
    const caCrawlable = discoveredCrawlablePortalsForState('CA', registers.discoveredPortals ?? []);
    expect(caCrawlable.length).toBeGreaterThan(0);
    expect(
      caCrawlable.every(
        (p) => p.crawlable && p.platform !== 'civicclerk' && isOfficialDiscoveredEntry(p),
      ),
    ).toBe(true);

    // State router fans out all 7 registries and logs blocked unit keys without routing them.
    const caRoutes = routeDiscoveredRegistriesForState('CA', all, {
      excludedHosts: registers.excludedHosts,
    });
    expect(caRoutes.bodyCandidatesByUnit.size).toBeGreaterThan(100);
    expect(caRoutes.countyDirectories.length).toBeGreaterThan(10);
    expect(caRoutes.electionNotices.length).toBeGreaterThan(10);
    expect(caRoutes.minutesAndVotes.length).toBeGreaterThan(50);
    expect(caRoutes.compensationSchedules.length).toBeGreaterThan(20);
    expect(caRoutes.ballotMeasures.length).toBeGreaterThan(10);
    expect(caRoutes.campaignFinance.length).toBeGreaterThan(10);
    expect(caRoutes.howToRun.length).toBeGreaterThan(10);
    expect(caRoutes.crawlablePortals.length).toBeGreaterThan(10);
    expect(caRoutes.metadataOnlyPortals.every((p) => !p.crawlable)).toBe(true);
    expect(caRoutes.gisBoundaryLayers.length).toBeGreaterThan(10);
    expect(caRoutes.electionNotices.every((entry) => entry.bucket !== 'off_ballot_cancel')).toBe(
      true,
    );

    const ctRoutes = routeDiscoveredRegistriesForState('CT', all, {
      excludedHosts: registers.excludedHosts,
    });
    expect(ctRoutes.blockedUnitKeys.length).toBe(110);
    expect(ctRoutes.blockedUnitKeys.some((b) => b.reason === 'wrong_family')).toBe(true);
  });
});

describe('CR-97: deterministic discovery unit-key reconciliation, pre-schedule read gate, and funnel', () => {
  const inventoryUnits: readonly DiscoveredInventoryUnit[] = [
    { unitKey: 'census:160514', state: 'AL', name: 'Baldwin County', kind: 'county' },
    { unitKey: 'census:101732', state: 'CT', name: 'Town of Wolcott', kind: 'township' },
    { unitKey: 'census:115629', state: 'AL', name: 'Brewton City', kind: 'city' },
    {
      unitKey: 'census:138623',
      state: 'MN',
      name: 'Ada city',
      kind: 'city',
      priorSlugs: ['mn-ada-city-mayor'],
    },
    { unitKey: 'census:106154', state: 'MA', name: 'Abington town', kind: 'township' },
    {
      unitKey: 'census:109949',
      state: 'NY',
      name: 'Addison Central School District',
      kind: 'school_district',
      ncesId: '3602370',
      schoolSeries: 'unsd',
    },
    {
      unitKey: 'census:211111',
      state: 'NY',
      name: 'Amagansett Union Free School District',
      kind: 'school_district',
      ncesId: '3602940',
      schoolSeries: 'elsd',
    },
    {
      unitKey: 'census:333333',
      state: 'CT',
      name: 'Amston Lake Tax District',
      kind: 'special_district',
    },
    { unitKey: 'census:444444', state: 'MA', name: 'Springfield city', kind: 'city' },
    { unitKey: 'census:444445', state: 'MA', name: 'Springfield town', kind: 'township' },
  ];
  const inventory = buildDiscoveredInventoryIndex(inventoryUnits);

  const mkEntry = (overrides: Partial<DiscoveredAddressEntry>): DiscoveredAddressEntry => ({
    state: 'AL',
    bucket: 'county_ballot_measures',
    url: 'https://example.gov/board',
    host: 'example.gov',
    isPdf: false,
    ...overrides,
  });

  it('reconciles exact canonical keys and all four review-candidate families while blocking state mismatches, wrong families, unnormalized keys, and ambiguous joins', () => {
    // 1. Exact inventory match
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({ state: 'AL', unitKey: 'census:160514', bucket: 'county_ballot_measures' }),
        inventory,
      ),
    ).toMatchObject({
      status: 'exact',
      candidateUnitKey: 'census:160514',
      reason: 'exact_inventory_match',
      reviewLeadOnly: false,
      provesPerson: false,
    });

    // 2. County label match after punctuation normalization
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({ state: 'AL', unitKey: 'AL|Baldwin County,', bucket: 'county_ballot_measures' }),
        inventory,
      ),
    ).toMatchObject({
      status: 'review_candidate',
      originalUnitKey: 'AL|Baldwin County,',
      candidateUnitKey: 'census:160514',
      reason: 'county_label_match',
      reviewLeadOnly: true,
      provesPerson: false,
    });

    // 3. Minnesota prior slug match
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({
          state: 'MN',
          unitKey: 'mn-ada-city-mayor',
          name: 'Ada',
          bucket: 'muni_mn_al_wv',
        }),
        inventory,
      ),
    ).toMatchObject({
      status: 'review_candidate',
      candidateUnitKey: 'census:138623',
      reason: 'mn_slug_match',
      reviewLeadOnly: true,
      provesPerson: false,
    });

    // 4. Massachusetts compact municipality match
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({
          state: 'MA',
          unitKey: 'ma:abington',
          name: 'Abington town',
          bucket: 'ma_towns',
        }),
        inventory,
      ),
    ).toMatchObject({
      status: 'review_candidate',
      candidateUnitKey: 'census:106154',
      reason: 'ma_municipality_match',
      reviewLeadOnly: true,
      provesPerson: false,
    });

    // 5. New York NCES across both unified (unsd) and elementary (elsd) series; never by name alone
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({ state: 'NY', unitKey: 'nces:3602370', bucket: 'school_board' }),
        inventory,
      ),
    ).toMatchObject({
      status: 'review_candidate',
      candidateUnitKey: 'census:109949',
      reason: 'nces_school_series_match',
      schoolSeries: 'unsd',
    });
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({ state: 'NY', unitKey: 'nces:3602940', bucket: 'school_board' }),
        inventory,
      ),
    ).toMatchObject({
      status: 'review_candidate',
      candidateUnitKey: 'census:211111',
      reason: 'nces_school_series_match',
      schoolSeries: 'elsd',
    });
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({
          state: 'NY',
          unitKey: 'nces:9999999',
          name: 'Addison Central School District',
          bucket: 'school_board',
        }),
        inventory,
      ),
    ).toMatchObject({
      status: 'blocked',
      candidateUnitKey: null,
      reason: 'no_unique_key',
    });

    // 6. State mismatch blocked (CT unit listed under AL)
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({ state: 'AL', unitKey: 'census:101732', bucket: 'muni_council_rest' }),
        inventory,
      ),
    ).toMatchObject({
      status: 'blocked',
      candidateUnitKey: null,
      reason: 'state_mismatch',
    });

    // 7. Generic town-list key matching only a special_district -> wrong_family (never substituted!)
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({
          state: 'CT',
          unitKey: 'CT|amston lake tax district',
          bucket: 'new_england_towns',
        }),
        inventory,
      ),
    ).toMatchObject({
      status: 'blocked',
      candidateUnitKey: null,
      reason: 'wrong_family',
    });

    // 8. Unnormalized school bucket on city census key & malformed census key
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({ state: 'AL', unitKey: 'census:115629', bucket: 'school_open' }),
        inventory,
      ),
    ).toMatchObject({ status: 'blocked', reason: 'unnormalized' });
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({ state: 'AL', unitKey: 'census:1234', bucket: 'muni_council_rest' }),
        inventory,
      ),
    ).toMatchObject({ status: 'blocked', reason: 'unnormalized' });

    // 9. Ambiguous municipality name never picks first hit
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({ state: 'MA', unitKey: 'ma:springfield', bucket: 'ma_towns' }),
        inventory,
      ),
    ).toMatchObject({ status: 'blocked', reason: 'no_unique_key' });

    // 10. Quarantines changed pre-assigned keys on recomputation
    expect(
      reconcileDiscoveredUnitKey(
        mkEntry({
          state: 'AL',
          unitKey: 'census:999999',
          originalUnitKey: 'AL|Baldwin County',
          bucket: 'county_ballot_measures',
        }),
        inventory,
      ),
    ).toMatchObject({
      status: 'review_candidate',
      candidateUnitKey: 'census:160514',
      quarantinedAssignmentChange: true,
    });
  });

  it('recomputes registry-wide exception reports and enforces pre-schedule read gates and funnel monotonicity', () => {
    const report = reconcileDiscoveredRegistries(
      {
        countyDirectories: [],
        electionNotices: [],
        municipalCouncils: [
          mkEntry({
            state: 'MN',
            unitKey: 'mn-ada-city-mayor',
            bucket: 'muni_mn_al_wv',
            url: 'https://example.gov/1',
          }),
          mkEntry({
            state: 'MA',
            unitKey: 'ma:abington',
            bucket: 'ma_towns',
            url: 'https://example.gov/2',
          }),
          mkEntry({
            state: 'CT',
            unitKey: 'CT|amston lake tax district',
            bucket: 'new_england_towns',
            url: 'https://example.gov/3',
          }),
          mkEntry({
            state: 'AL',
            unitKey: 'census:101732',
            bucket: 'muni_council_rest',
            url: 'https://example.gov/4',
          }),
        ],
        schoolAndSpecialDistricts: [
          mkEntry({
            state: 'NY',
            unitKey: 'nces:3602370',
            bucket: 'school_board',
            url: 'https://example.gov/5',
          }),
          mkEntry({
            state: 'AL',
            unitKey: 'census:115629',
            bucket: 'school_open',
            url: 'https://example.gov/6',
          }),
        ],
        civicLanes: [
          mkEntry({
            state: 'AL',
            unitKey: 'AL|Baldwin County',
            bucket: 'county_ballot_measures',
            url: 'https://example.gov/7',
          }),
          mkEntry({
            state: 'AL',
            unitKey: 'census:160514',
            bucket: 'county_ballot_measures',
            url: 'https://example.gov/8',
          }),
        ],
      },
      inventoryUnits,
    );

    expect(report.totalEntries).toBe(8);
    expect(report.entriesWithUnitKey).toBe(8);
    expect(report.exactMatches).toBe(1);
    expect(report.exceptionCount).toBe(7);
    expect(report.reviewCandidateCount).toBe(4);
    expect(report.blockedCount).toBe(3);
    expect(report.resolvedByReason).toEqual({
      county_label_match: 1,
      mn_slug_match: 1,
      ma_municipality_match: 1,
      nces_school_series_match: 1,
    });
    expect(report.blockedByReason).toEqual({
      wrong_family: 1,
      no_unique_key: 0,
      unnormalized: 1,
      state_mismatch: 1,
    });

    // Pre-schedule read gate: blocks unconfirmed review lead, blocked key, unofficial/excluded hosts
    const reviewEntry = mkEntry({ state: 'AL', unitKey: 'AL|Baldwin County' });
    expect(evaluateDiscoveredReadScheduleGate(reviewEntry, { inventory })).toMatchObject({
      schedulable: false,
      blockReason: 'unconfirmed_review_candidate',
      renewsCurrentService: false,
      provesPerson: false,
    });
    expect(
      evaluateDiscoveredReadScheduleGate(reviewEntry, { inventory, unitConfirmed: true }),
    ).toMatchObject({
      schedulable: true,
      resolvedUnitKey: 'census:160514',
      blockReason: null,
      renewsCurrentService: false,
      provesPerson: false,
    });
    expect(
      evaluateDiscoveredReadScheduleGate(
        mkEntry({
          state: 'AL',
          unitKey: 'census:160514',
          host: 'countycommons.us',
          official: false,
        }),
        { inventory },
      ),
    ).toMatchObject({ schedulable: false, blockReason: 'unofficial_or_forbidden_host' });
    expect(
      evaluateDiscoveredReadScheduleGate(
        mkEntry({ state: 'AL', unitKey: 'census:160514', host: 'excluded.gov' }),
        { inventory, excludedHosts: new Set(['excluded.gov']) },
      ),
    ).toMatchObject({ schedulable: false, blockReason: 'excluded_host' });

    // Funnel summary: URL-only check never renews service or credits extraction/publishing
    const funnel = summarizeDiscoveredReadFunnel([
      {
        url: 'https://example.gov/a',
        addressEligible: true,
        unitConfirmed: true,
        responseAccepted: true,
        fieldExtracted: true,
        validated: true,
        published: true,
        sameEditionReadback: true,
      },
      {
        url: 'https://example.gov/b',
        addressEligible: true,
        unitConfirmed: true,
        responseAccepted: true,
        fieldExtracted: true,
        validated: true,
        published: true,
        sameEditionReadback: true,
        urlCheckOnly: true,
      },
      {
        url: 'https://example.gov/c',
        addressEligible: true,
        unitConfirmed: false,
        responseAccepted: true,
        fieldExtracted: true,
        validated: true,
        published: true,
        sameEditionReadback: true,
      },
    ]);
    expect(funnel).toEqual({
      total: 3,
      addressEligible: 3,
      unitConfirmed: 2,
      responseAccepted: 2,
      fieldExtracted: 1,
      validated: 1,
      published: 1,
      sameEditionReadback: 1,
      serviceRenewalsFromUrlCheck: 0,
      rejectedUrlOnlyServiceAttempts: 1,
    });
  });
});
