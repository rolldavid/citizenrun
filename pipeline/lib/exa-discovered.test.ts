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
  createHeldDiscoveredAddressLookup,
  discoveredCountyDirectoriesByGeoid,
  discoveredDir,
  discoveredMeetingPortalByHost,
  discoveredMeetingPortalsByPlatform,
  isForbiddenDiscoveredHost,
  loadAllDiscoveredRegistries,
  loadDiscoveredArcGisBoundariesSync,
  loadDiscoveredCivicLanesSync,
  loadDiscoveredCountyDirectoriesSync,
  loadDiscoveredElectionNoticesSync,
  loadDiscoveredMeetingPortalsSync,
  loadDiscoveredMunicipalCouncilsSync,
  loadDiscoveredSchoolAndSpecialDistrictsSync,
} from './exa-discovered.ts';
import { isForbiddenHost } from './fetch/hosts.ts';

describe('data/discovered/exa-*.json registries — schema, URL safety, hygiene, and zero PII', () => {
  it('loads and validates all 7 Wave 1–12 registries with >29,800 globally unique official URLs', async () => {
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
  });

  it('ensures raw JSON files contain zero personal contact patterns, builds held-address lookup, and wires into loadBodiesRegisters', async () => {
    const dir = discoveredDir();
    for (const file of ALL_DISCOVERED_FILES) {
      const raw = await readFile(join(dir, file), 'utf8');
      expect(looksPersonal(raw), `personal pattern in ${file}`).toBe(false);
      expect(personalMatch(raw), `personal match in ${file}`).toBeNull();
    }

    const all = await loadAllDiscoveredRegistries();
    const lookup = createHeldDiscoveredAddressLookup(all);
    const firstCountyWithGeoid = all.countyDirectories.find((r) => r.geoid !== undefined);
    expect(firstCountyWithGeoid?.geoid).toBeDefined();
    if (firstCountyWithGeoid?.geoid !== undefined) {
      expect(lookup(firstCountyWithGeoid.geoid)).toContain(firstCountyWithGeoid.url);
    }

    const registers = await loadBodiesRegisters();
    expect(registers.discoveredPortals?.length).toBe(all.meetingPortals.length);
    expect(registers.discoveredCountyDirectories?.length).toBe(all.countyDirectories.length);

    // Helper returns only crawlable portals, never CivicClerk.
    const caCrawlable = discoveredCrawlablePortalsForState('CA', registers.discoveredPortals ?? []);
    expect(caCrawlable.length).toBeGreaterThan(0);
    expect(caCrawlable.every((p) => p.crawlable && p.platform !== 'civicclerk')).toBe(true);
  });
});
