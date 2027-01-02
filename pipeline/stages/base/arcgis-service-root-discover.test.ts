import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import {
  discoverArcGisRootsBatch,
  discoverStateArcGisRootsForWards,
  extractArcGisServiceRoots,
  extractRestServicesRootUrl,
  isRelevantArcGisDirectoryName,
  loadOfficialArcGisServiceRoots,
  selectRotatingArcGisRoots,
  walkArcGisServiceRoot,
} from './arcgis-service-root-discover.ts';

function mockFetcher(
  routes: Readonly<
    Record<string, { readonly status: number; readonly body: unknown } | StreamResult>
  >,
): { readonly fetcher: Fetcher; readonly requested: string[] } {
  const requested: string[] = [];
  const fetcher: Fetcher = {
    fetch() {
      return Promise.reject(new Error('fetch() not expected in root walker'));
    },
    download() {
      return Promise.reject(new Error('download() not expected in root walker'));
    },
    async stream(
      req: FetchRequest,
      onBody: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      requested.push(req.url);
      const hit = routes[req.url];
      if (hit === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      if ('kind' in hit) {
        return hit;
      }
      const text = typeof hit.body === 'string' ? hit.body : JSON.stringify(hit.body);
      const bytes = Buffer.byteLength(text, 'utf8');
      const outcome = await onBody(Readable.from([Buffer.from(text, 'utf8')]), {
        status: hit.status,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: hit.status,
        bytes,
        aborted: outcome === 'abort',
      };
    },
  };
  return { fetcher, requested };
}

describe('arcgis-service-root-discover', () => {
  it('normalizes canonical /rest/services roots and filters directory names', () => {
    expect(
      extractRestServicesRootUrl(
        'https://GIS.FixtureCounty.Example.Gov/arcgis/rest/services/Boundaries/Wards/MapServer/0?f=pjson',
      ),
    ).toBe('https://gis.fixturecounty.example.gov/arcgis/rest/services');
    expect(
      extractRestServicesRootUrl(
        'https://maps.fixture.example.gov/server/rest/services/Govt_Related',
      ),
    ).toBe('https://maps.fixture.example.gov/server/rest/services');
    expect(extractRestServicesRootUrl('https://portal.hub.arcgis.com/datasets/wards')).toBeNull();

    expect(isRelevantArcGisDirectoryName('Elections')).toBe(true);
    expect(isRelevantArcGisDirectoryName('Political_Boundaries')).toBe(true);
    expect(isRelevantArcGisDirectoryName('Parcels')).toBe(false);
    expect(isRelevantArcGisDirectoryName('Sewer_Utilities')).toBe(false);
    expect(isRelevantArcGisDirectoryName('FEMA_Floodplains')).toBe(false);
  });

  it('extracts official service roots from committed bulk_gis_hub and polygon layer registries', async () => {
    const extracted = await loadOfficialArcGisServiceRoots();
    expect(extracted.serviceRoots.length).toBeGreaterThanOrEqual(500);
    expect(extracted.hubPortals.length).toBeGreaterThanOrEqual(40);
    expect(extracted.skippedForbiddenOrRefused).toBe(0);

    const withRefused = await loadOfficialArcGisServiceRoots({
      refusedHosts: [extracted.serviceRoots[0]?.host ?? ''],
    });
    expect(withRefused.skippedForbiddenOrRefused).toBeGreaterThanOrEqual(1);

    const fromEmpty = extractArcGisServiceRoots({
      portals: [
        {
          state: 'ZZ',
          platform: 'bulk_aggregator',
          bucket: 'bulk_gis_hub',
          url: 'https://gis.fixture.example.gov/arcgis/rest/services/Elections/MapServer?f=pjson',
          host: 'gis.fixture.example.gov',
          isPdf: false,
          crawlable: true,
        },
        {
          state: 'ZZ',
          platform: 'bulk_aggregator',
          bucket: 'bulk_gis_hub',
          url: 'https://fixture-open.hub.arcgis.com/search?tags=boundaries',
          host: 'fixture-open.hub.arcgis.com',
          isPdf: false,
          crawlable: true,
        },
      ],
      polygonLayers: [],
    });
    expect(fromEmpty.serviceRoots).toEqual([
      {
        rootUrl: 'https://gis.fixture.example.gov/arcgis/rest/services',
        host: 'gis.fixture.example.gov',
        state: 'ZZ',
        origins: ['bulk_gis_hub'],
      },
    ]);
    expect(fromEmpty.hubPortals).toEqual([
      {
        url: 'https://fixture-open.hub.arcgis.com/',
        host: 'fixture-open.hub.arcgis.com',
        state: 'ZZ',
      },
    ]);
  });

  it('walks an official ?f=pjson service root, skipping non-electoral/conditioned/known layers', async () => {
    const rootUrl = 'https://gis.fixturecounty.example.gov/arcgis/rest/services';
    const { fetcher, requested } = mockFetcher({
      [`${rootUrl}?f=pjson`]: {
        status: 200,
        body: {
          folders: ['Parcels', 'Utilities', 'Elections'],
          services: [
            { name: 'Council_Districts', type: 'FeatureServer' },
            { name: 'Stormwater_Pipes', type: 'MapServer' },
          ],
        },
      },
      [`${rootUrl}/Elections?f=pjson`]: {
        status: 200,
        body: {
          services: [{ name: 'Elections/Political_Boundaries', type: 'MapServer' }],
        },
      },
      [`${rootUrl}/Council_Districts/FeatureServer?f=pjson`]: {
        status: 200,
        body: {
          layers: [
            { id: 0, name: 'City Council Districts', geometryType: 'esriGeometryPolygon' },
            { id: 1, name: 'Polling Locations', geometryType: 'esriGeometryPoint' },
          ],
        },
      },
      [`${rootUrl}/Council_Districts/FeatureServer/0?f=pjson`]: {
        status: 200,
        body: {
          id: 0,
          name: 'City Council Districts',
          geometryType: 'esriGeometryPolygon',
          fields: [
            { name: 'OBJECTID', type: 'esriFieldTypeOID' },
            { name: 'COUNCIL_DIST', type: 'esriFieldTypeSmallInteger' },
            { name: 'Shape', type: 'esriFieldTypeGeometry' },
          ],
        },
      },
      [`${rootUrl}/Elections/Political_Boundaries/MapServer?f=pjson`]: {
        status: 200,
        body: {
          layers: [
            { id: 0, name: 'Group Layer', subLayerIds: [1, 2] },
            { id: 1, name: 'Known Wards', geometryType: 'esriGeometryPolygon' },
            { id: 2, name: 'Commissioner Districts', geometryType: 'esriGeometryPolygon' },
            { id: 3, name: 'Irrigation Districts', geometryType: 'esriGeometryPolygon' },
            { id: 4, name: 'Voting Precincts', geometryType: 'esriGeometryPolygon' },
          ],
        },
      },
      [`${rootUrl}/Elections/Political_Boundaries/MapServer/2?f=pjson`]: {
        status: 200,
        body: {
          id: 2,
          name: 'Commissioner Districts',
          geometryType: 'esriGeometryPolygon',
          fields: [
            { name: 'OBJECTID', type: 'esriFieldTypeOID' },
            { name: 'COMM_DIST', type: 'esriFieldTypeString' },
          ],
        },
      },
      [`${rootUrl}/Elections/Political_Boundaries/MapServer/3?f=pjson`]: {
        status: 200,
        body: {
          id: 3,
          name: 'Irrigation Districts',
          geometryType: 'esriGeometryPolygon',
          fields: [
            { name: 'OBJECTID', type: 'esriFieldTypeOID' },
            { name: 'DIST_ID', type: 'esriFieldTypeString' },
          ],
        },
      },
      [`${rootUrl}/Elections/Political_Boundaries/MapServer/4?f=pjson`]: {
        status: 200,
        body: {
          id: 4,
          name: 'Voting Precincts',
          geometryType: 'esriGeometryPolygon',
          fields: [
            { name: 'OBJECTID', type: 'esriFieldTypeOID' },
            { name: 'PRECINCT', type: 'esriFieldTypeString' },
          ],
        },
      },
    });

    const result = await walkArcGisServiceRoot(
      { fetcher },
      { rootUrl, host: 'gis.fixturecounty.example.gov', state: 'ZZ' },
      {
        knownLayerUrls: new Set([`${rootUrl}/Elections/Political_Boundaries/MapServer/1`]),
      },
    );

    expect(result.stoppedReason).toBeNull();
    expect(result.foldersWalked).toBe(1);
    expect(result.servicesWalked).toBe(2);
    expect(result.skippedKnown).toBe(1);
    expect(result.discovered).toHaveLength(2);
    expect(result.discovered.map((d) => [d.bucket, d.layerName, d.labelField])).toEqual([
      ['city-council', 'City Council Districts', 'COUNCIL_DIST'],
      ['county-gis', 'Commissioner Districts', 'COMM_DIST'],
    ]);
    // Irrelevant folders/services were never even requested.
    expect(requested.some((url) => url.includes('Parcels') || url.includes('Utilities'))).toBe(
      false,
    );
    expect(requested.some((url) => url.includes('Stormwater'))).toBe(false);
    expect(result.rejectedByReason['non_electoral_or_conditioned_vote']).toBe(2);
  });

  it('stops immediately on daily_cap or HTTP 403/429 and enforces batch deadlines', async () => {
    const rootA = 'https://gis-a.example.gov/arcgis/rest/services';
    const rootB = 'https://gis-b.example.gov/arcgis/rest/services';

    const capped = mockFetcher({
      [`${rootA}?f=pjson`]: { kind: 'disallowed', reason: 'daily_cap' },
    });
    const resCapped = await walkArcGisServiceRoot(
      { fetcher: capped.fetcher },
      { rootUrl: rootA, host: 'gis-a.example.gov', state: 'ZZ' },
    );
    expect(resCapped.stoppedReason).toBe('daily_cap');
    expect(resCapped.discovered).toEqual([]);

    const denied = mockFetcher({
      [`${rootA}?f=pjson`]: { status: 403, body: 'Forbidden' },
    });
    const resDenied = await walkArcGisServiceRoot(
      { fetcher: denied.fetcher },
      { rootUrl: rootA, host: 'gis-a.example.gov', state: 'ZZ' },
    );
    expect(resDenied.stoppedReason).toBe('http_403');

    let now = 1000;
    const batch = await discoverArcGisRootsBatch(
      { fetcher: capped.fetcher },
      [
        { rootUrl: rootA, host: 'gis-a.example.gov', state: 'ZZ', origins: ['bulk_gis_hub'] },
        { rootUrl: rootB, host: 'gis-b.example.gov', state: 'ZZ', origins: ['bulk_gis_hub'] },
      ],
      {
        deadlineMs: 1500,
        clock: () => {
          const current = now;
          now += 600;
          return current;
        },
      },
    );
    expect(batch.rootsAttempted).toBe(1);
    expect(batch.stoppedByDeadline).toBe(true);
  });

  it('selects rotating per-day slices and classifies net-new electoral layers for a state', async () => {
    const roots = [1, 2, 3, 4, 5].map((n) => ({
      rootUrl: `https://gis-${String(n)}.example.gov/arcgis/rest/services`,
      host: `gis-${String(n)}.example.gov`,
      state: 'ZZ',
      origins: ['bulk_gis_hub'] as const,
    }));
    const day1 = selectRotatingArcGisRoots(roots, {
      state: 'ZZ',
      today: '2027-01-01',
      maxRoots: 2,
    });
    const day2 = selectRotatingArcGisRoots(roots, {
      state: 'ZZ',
      today: '2027-01-02',
      maxRoots: 2,
    });
    const day3 = selectRotatingArcGisRoots(roots, {
      state: 'ZZ',
      today: '2027-01-03',
      maxRoots: 2,
    });
    expect(day1).toHaveLength(2);
    expect(day2).toHaveLength(2);
    expect(day3).toHaveLength(2);
    const covered = new Set([...day1, ...day2, ...day3].map((r) => r.rootUrl));
    expect(covered.size).toBe(5);

    const rootA = 'https://gis-1.example.gov/arcgis/rest/services';
    const rootB = 'https://gis-2.example.gov/arcgis/rest/services';
    const { fetcher } = mockFetcher({
      [`${rootA}?f=pjson`]: {
        status: 200,
        body: {
          folders: [],
          services: [{ name: 'CityCouncilDistricts', type: 'FeatureServer' }],
        },
      },
      [`${rootA}/CityCouncilDistricts/FeatureServer?f=pjson`]: {
        status: 200,
        body: {
          layers: [{ id: 0, name: 'City Council Districts', geometryType: 'esriGeometryPolygon' }],
        },
      },
      [`${rootA}/CityCouncilDistricts/FeatureServer/0?f=pjson`]: {
        status: 200,
        body: {
          id: 0,
          name: 'City Council Districts',
          geometryType: 'esriGeometryPolygon',
          fields: [{ name: 'OBJECTID' }, { name: 'DISTRICT' }],
        },
      },
      [`${rootB}?f=pjson`]: {
        status: 200,
        body: { folders: [], services: [] },
      },
    });

    const scan = await discoverStateArcGisRootsForWards(
      { fetcher },
      {
        state: 'ZZ',
        today: '2027-01-01',
        maxRoots: 2,
        extractedRoots: {
          serviceRoots: roots.slice(0, 2),
          hubPortals: [
            { url: 'https://data-zz.hub.arcgis.com/', host: 'data-zz.hub.arcgis.com', state: 'ZZ' },
          ],
          skippedForbiddenOrRefused: 0,
        },
      },
    );
    expect(scan.rootsAvailable).toBe(2);
    expect(scan.rootsAttempted).toBe(2);
    expect(scan.hubPortalsCount).toBe(1);
    expect(scan.stoppedByDeadline).toBe(false);
    expect(scan.candidates).toHaveLength(1);
    expect(scan.candidates[0]?.officeType).toBe('city-council');
    expect(scan.candidates[0]?.labelField).toBe('DISTRICT');
  });
});
