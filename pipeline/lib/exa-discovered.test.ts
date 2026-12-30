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
  DISCOVERED_ARCGIS_BOUNDARIES_FILE,
  DISCOVERED_COUNTY_DIRECTORIES_FILE,
  DISCOVERED_ELECTION_NOTICES_FILE,
  DISCOVERED_MEETING_PORTALS_FILE,
  discoveredCountyDirectoryMap,
  discoveredDir,
  discoveredMeetingPortalByHost,
  discoveredMeetingPortalsByPlatform,
  isForbiddenDiscoveredHost,
  loadAllDiscoveredRegistries,
  loadDiscoveredArcGisBoundaries,
  loadDiscoveredArcGisBoundariesSync,
  loadDiscoveredCountyDirectories,
  loadDiscoveredCountyDirectoriesSync,
  loadDiscoveredElectionNotices,
  loadDiscoveredElectionNoticesSync,
  loadDiscoveredMeetingPortals,
  loadDiscoveredMeetingPortalsSync,
} from './exa-discovered.ts';
import { isForbiddenHost } from './fetch/hosts.ts';

function hostMatchesCountyCore(host: string, countyName: string): boolean {
  const labels = host.toLowerCase().split('.');
  const body = labels.slice(0, -1).join('.');
  const flat = body.replace(/[^a-z0-9]+/gu, '');

  let s = countyName.toLowerCase().trim();
  for (const suffix of [
    ' city and borough',
    ' census area',
    ' municipality',
    ' county',
    ' parish',
    ' borough',
    ' city',
  ]) {
    if (s.endsWith(suffix)) {
      s = s.slice(0, -suffix.length).trim();
      break;
    }
  }
  const sNorm = s.replace(/\bsaint\b/gu, 'st').replace(/\bmount\b/gu, 'mt');
  const joined = sNorm.replace(/[^a-z0-9]+/gu, '');
  const joinedFull = s.replace(/[^a-z0-9]+/gu, '');
  if (joined.length >= 3 && flat.includes(joined)) return true;
  if (joinedFull.length >= 3 && flat.includes(joinedFull)) return true;

  const stop = new Set([
    'the',
    'and',
    'of',
    'city',
    'county',
    'parish',
    'borough',
    'st',
    'mt',
    'de',
    'la',
    'le',
    'el',
    'new',
    'north',
    'south',
    'east',
    'west',
    'san',
    'santa',
    'los',
    'las',
  ]);
  const tokens = sNorm
    .replace(/[^a-z0-9\s]+/gu, ' ')
    .trim()
    .split(/\s+/u)
    .filter((t) => t.length >= 3 && !stop.has(t));
  if (tokens.length === 1) {
    return flat.includes(tokens[0] ?? '');
  }
  if (tokens.length > 1) {
    if (tokens.every((t) => flat.includes(t))) return true;
    const longest = [...tokens].sort((a, b) => b.length - a.length)[0] ?? '';
    return longest.length >= 5 && flat.includes(longest);
  }
  return false;
}

describe('data/discovered/*.json registries — schema, URL safety, hygiene, and zero PII', () => {
  it('validates every row of county-directories.json with HTTPS, hostname-county match, and zero forbidden/SoS hosts', async () => {
    const [asyncRows, hostRules] = await Promise.all([
      loadDiscoveredCountyDirectories(),
      loadSources().then(sourceHostRules),
    ]);
    const syncRows = loadDiscoveredCountyDirectoriesSync();

    expect(asyncRows.length).toBeGreaterThan(600);
    expect(syncRows).toEqual(asyncRows);

    const seenGeoids = new Set<string>();
    for (const row of asyncRows) {
      expect(seenGeoids.has(row.county_geoid)).toBe(false);
      seenGeoids.add(row.county_geoid);

      expect(safeHttpsUrl(row.url)).toBe(row.url);
      expect(new URL(row.url).hostname.toLowerCase()).toBe(row.host);
      expect(isForbiddenDiscoveredHost(row.host)).toBe(false);
      expect(isForbiddenHost(row.host, hostRules)).toBe(false);
      expect(forbiddenPlatformOfUrl(row.url)).toBeNull();
      expect(isSuspiciousDomain(row.host)).toBe(false);
      expect(isKnownParkedHost(row.host)).toBe(false);
      expect(/^(?:www\.)?sos\.|\.sos\./iu.test(row.host)).toBe(false);
      expect(hostMatchesCountyCore(row.host, row.county)).toBe(true);
      expect(looksPersonal(row.url)).toBe(false);
      expect(personalMatch(row.url)).toBeNull();
    }

    const byGeoid = discoveredCountyDirectoryMap(asyncRows);
    expect(byGeoid.size).toBe(asyncRows.length);
  });

  it('validates every row of arcgis-boundaries.json with polygon geometry, HTTPS, and zero duplicates/forbidden hosts', async () => {
    const [asyncRows, hostRules] = await Promise.all([
      loadDiscoveredArcGisBoundaries(),
      loadSources().then(sourceHostRules),
    ]);
    const syncRows = loadDiscoveredArcGisBoundariesSync();

    expect(asyncRows.length).toBeGreaterThan(350);
    expect(syncRows).toEqual(asyncRows);

    const seenUrls = new Set<string>();
    const states = new Set<string>();
    for (const row of asyncRows) {
      expect(seenUrls.has(row.layer_url)).toBe(false);
      seenUrls.add(row.layer_url);
      states.add(row.state);

      expect(row.geometry_type).toBe('esriGeometryPolygon');
      expect(safeHttpsUrl(row.layer_url)).toBe(row.layer_url);
      expect(new URL(row.layer_url).hostname.toLowerCase()).toBe(row.host);
      expect(isForbiddenDiscoveredHost(row.host)).toBe(false);
      expect(isForbiddenHost(row.host, hostRules)).toBe(false);
      expect(forbiddenPlatformOfUrl(row.layer_url)).toBeNull();
      expect(looksPersonal(row.layer_name)).toBe(false);
      if (row.label_field !== null) {
        expect(looksPersonal(row.label_field)).toBe(false);
      }
    }

    expect(states.size).toBeGreaterThanOrEqual(48);
  });

  it('validates every row of meeting-portals.json (CivicClerk metadata-only, PrimeGov & eScribe crawlable)', async () => {
    const [asyncRows, hostRules] = await Promise.all([
      loadDiscoveredMeetingPortals(),
      loadSources().then(sourceHostRules),
    ]);
    const syncRows = loadDiscoveredMeetingPortalsSync();

    expect(asyncRows.length).toBeGreaterThan(900);
    expect(syncRows).toEqual(asyncRows);

    const seenHosts = new Set<string>();
    for (const row of asyncRows) {
      expect(seenHosts.has(row.host)).toBe(false);
      seenHosts.add(row.host);

      expect(safeHttpsUrl(row.portal_url)).toBe(row.portal_url);
      expect(new URL(row.portal_url).hostname.toLowerCase()).toBe(row.host);
      expect(row.host.endsWith('boarddocs.com')).toBe(false);

      if (row.platform === 'civicclerk') {
        expect(row.crawlable).toBe(false);
        expect(row.host.endsWith('.portal.civicclerk.com')).toBe(true);
        expect(isForbiddenHost(row.host, hostRules)).toBe(true);
      } else {
        expect(row.crawlable).toBe(true);
        expect(isForbiddenHost(row.host, hostRules)).toBe(false);
        expect(forbiddenPlatformOfUrl(row.portal_url)).toBeNull();
      }
    }

    const byPlatform = discoveredMeetingPortalsByPlatform(asyncRows);
    expect(byPlatform.civicclerk.length).toBeGreaterThanOrEqual(728);
    expect(byPlatform.primegov.length + byPlatform.escribe.length).toBeGreaterThanOrEqual(191);
    expect(discoveredMeetingPortalByHost(asyncRows).size).toBe(asyncRows.length);
  });

  it('validates every row of election-canvass-and-cancellations.json with HTTPS, official hosts, and zero duplicates', async () => {
    const [asyncRows, hostRules] = await Promise.all([
      loadDiscoveredElectionNotices(),
      loadSources().then(sourceHostRules),
    ]);
    const syncRows = loadDiscoveredElectionNoticesSync();

    expect(asyncRows.length).toBeGreaterThan(250);
    expect(syncRows).toEqual(asyncRows);

    const seenUrls = new Set<string>();
    for (const row of asyncRows) {
      expect(seenUrls.has(row.url)).toBe(false);
      seenUrls.add(row.url);

      expect(safeHttpsUrl(row.url)).toBe(row.url);
      expect(new URL(row.url).hostname.toLowerCase()).toBe(row.host);
      expect(isForbiddenDiscoveredHost(row.host)).toBe(false);
      expect(isForbiddenHost(row.host, hostRules)).toBe(false);
      expect(forbiddenPlatformOfUrl(row.url)).toBeNull();
      expect(looksPersonal(row.url)).toBe(false);
    }
  });

  it('ensures raw JSON files contain zero personal contact patterns and wires cleanly into loadBodiesRegisters', async () => {
    const dir = discoveredDir();
    for (const file of [
      DISCOVERED_COUNTY_DIRECTORIES_FILE,
      DISCOVERED_ARCGIS_BOUNDARIES_FILE,
      DISCOVERED_MEETING_PORTALS_FILE,
      DISCOVERED_ELECTION_NOTICES_FILE,
    ]) {
      const raw = await readFile(join(dir, file), 'utf8');
      expect(looksPersonal(raw)).toBe(false);
      expect(personalMatch(raw)).toBeNull();
    }

    const all = await loadAllDiscoveredRegistries();
    const registers = await loadBodiesRegisters();
    expect(registers.discoveredPortals?.length).toBe(all.meetingPortals.length);
    expect(registers.discoveredCountyDirectories?.length).toBe(all.countyDirectories.length);

    // Helper returns only crawlable (PrimeGov/eScribe) portals, never CivicClerk.
    const caCrawlable = discoveredCrawlablePortalsForState('CA', registers.discoveredPortals ?? []);
    expect(caCrawlable.every((p) => p.crawlable && p.platform !== 'civicclerk')).toBe(true);
  });
});
