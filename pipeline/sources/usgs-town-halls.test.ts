import { describe, expect, it } from 'vitest';
import { buildContactPoint } from '../contacts/schema.ts';
import type { PipelineEnv } from '../env.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { createRunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  USGS_COURTHOUSES_LAYER,
  USGS_STRUCTURES_OUT_FIELDS,
  USGS_TOWN_HALLS_LAYER,
  USGS_TOWN_HALLS_SOURCE_ID,
  fetchUsgsTownHalls,
  matchUsgsTownHalls,
  parseUsgsStructuresPage,
  streetAddressSignature,
  streetAddressesAgree,
  usgsStructuresQueryUrl,
} from './usgs-town-halls.ts';
import type { UsgsCensusUnit, UsgsStructureRow } from './usgs-town-halls.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'usgs-town-halls-test',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

function makeCtx(fetcher: Fetcher, today = '2026-12-29') {
  const bucket = createMemoryBucket();
  const captured = captureLogger();
  const ctx = createRunContext({
    env: ENV,
    now: new Date(`${today}T12:00:00.000Z`),
    bucket,
    fetcher,
    log: captured.log,
  });
  return { ctx, bucket, captured };
}

function mockJsonFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  pages: ReadonlyMap<string, string>,
): Fetcher & { readonly urls: string[] } {
  const urls: string[] = [];
  const fetch = async (req: FetchRequest): Promise<FetchResult> => {
    urls.push(req.url);
    const body = pages.get(req.url);
    if (body === undefined) {
      return { kind: 'error', status: 404, reason: 'http_status' };
    }
    const cacheKey = `cache/usgs/${String(urls.length)}.json`;
    await bucket.putBytes(cacheKey, new TextEncoder().encode(body), 'application/json');
    return {
      kind: 'ok',
      finalUrl: req.url,
      status: 200,
      cacheKey,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      contentType: 'application/json',
      bytes: body.length,
    };
  };
  return {
    urls,
    fetch,
    download: () => Promise.reject(new Error('unexpected download')),
    stream: () => Promise.reject(new Error('unexpected stream')),
  };
}

describe('usgs-town-halls reader', () => {
  it('builds paginated layer 39 and layer 40 query URLs requesting PERMANENT_IDENTIFIER beside OBJECTID', () => {
    const url39 = new URL(usgsStructuresQueryUrl(USGS_TOWN_HALLS_LAYER, 2000, 2000));
    expect(url39.origin + url39.pathname).toBe(
      'https://carto.nationalmap.gov/arcgis/rest/services/structures/MapServer/39/query',
    );
    expect(url39.searchParams.get('resultOffset')).toBe('2000');
    expect(url39.searchParams.get('resultRecordCount')).toBe('2000');
    expect(url39.searchParams.get('outFields')).toBe(USGS_STRUCTURES_OUT_FIELDS.join(','));
    expect(url39.searchParams.get('outFields')).toContain('PERMANENT_IDENTIFIER');
    expect(url39.searchParams.get('outFields')).toContain('OBJECTID');

    const url40 = new URL(usgsStructuresQueryUrl(USGS_COURTHOUSES_LAYER, 0, 500));
    expect(url40.pathname).toBe('/arcgis/rest/services/structures/MapServer/40/query');
    expect(url40.searchParams.get('resultRecordCount')).toBe('500');
  });

  it('parses pages preserving both PERMANENT_IDENTIFIER and OBJECTID and paginates both layers', async () => {
    const page39a = JSON.stringify({
      exceededTransferLimit: true,
      features: [
        {
          attributes: {
            OBJECTID: 101,
            PERMANENT_IDENTIFIER: '{11111111-2222-3333-4444-555555555555}',
            NAME: 'Mapleton City Hall',
            ADDRESS: '123 Main St',
            CITY: 'Mapleton',
            STATE: 'VT',
            ZIPCODE: '05602-1234',
            FTYPE: 830,
            FCODE: 83006,
            LOADDATE: Date.UTC(2022, 4, 15),
          },
        },
      ],
    });
    const page39b = JSON.stringify({
      exceededTransferLimit: false,
      features: [
        {
          attributes: {
            OBJECTID: 102,
            PERMANENT_IDENTIFIER: '{22222222-3333-4444-5555-666666666666}',
            NAME: 'Oakton Town Hall',
            ADDRESS: '400 Elm Ave',
            CITY: 'Oakton',
            STATE: 'VT',
            ZIPCODE: '05603',
            FTYPE: 830,
            FCODE: 83006,
            LOADDATE: '2021-10-01',
          },
        },
      ],
    });
    const page40a = JSON.stringify({
      exceededTransferLimit: false,
      features: [
        {
          attributes: {
            OBJECTID: 501,
            PERMANENT_IDENTIFIER: '{33333333-4444-5555-6666-777777777777}',
            NAME: 'Cedar County Courthouse',
            ADDRESS: '200 Court Sq',
            CITY: 'Mapleton',
            STATE: 'VT',
            ZIPCODE: '05602',
            FTYPE: 830,
            FCODE: 83004,
            LOADDATE: Date.UTC(2020, 7, 10),
          },
        },
      ],
    });

    const parsed39 = parseUsgsStructuresPage(page39a, USGS_TOWN_HALLS_LAYER);
    expect(parsed39.exceededTransferLimit).toBe(true);
    expect(parsed39.rows).toEqual([
      {
        layer: 39,
        building_kind: 'town_hall',
        permanent_identifier: '{11111111-2222-3333-4444-555555555555}',
        object_id: 101,
        name: 'Mapleton City Hall',
        address: '123 Main St',
        city: 'Mapleton',
        state: 'VT',
        zip: '05602',
        ftype: 830,
        fcode: 83006,
        load_date: '2022-05-15',
      },
    ]);

    const bucket = createMemoryBucket();
    const pages = new Map<string, string>([
      [usgsStructuresQueryUrl(39, 0, 1), page39a],
      [usgsStructuresQueryUrl(39, 1, 1), page39b],
      [usgsStructuresQueryUrl(40, 0, 1), page40a],
    ]);
    const fetcher = mockJsonFetcher(bucket, pages);
    const { ctx } = makeCtx(fetcher, '2026-12-29');
    const ctxWithBucket = createRunContext({
      env: ENV,
      now: ctx.now,
      bucket,
      fetcher,
      log: ctx.log,
    });

    const loaded = await fetchUsgsTownHalls(ctxWithBucket, { pageSize: 1 });
    expect(loaded.status).toBe('updated');
    expect(loaded.rows).toHaveLength(3);
    expect(loaded.rows.map((r) => r.permanent_identifier)).toEqual([
      '{11111111-2222-3333-4444-555555555555}',
      '{22222222-3333-4444-5555-666666666666}',
      '{33333333-4444-5555-6666-777777777777}',
    ]);
    expect(loaded.rows.map((r) => r.object_id)).toEqual([101, 102, 501]);
  });

  it('matches units on name, kind, and ZIP, holds rows conflicting with another authoritative street address, and preserves post-office box coexistence', () => {
    const units: UsgsCensusUnit[] = [
      {
        pid6: '500001',
        unit_name: 'City of Mapleton',
        kind: 'city',
        state: 'VT',
        zip: '05602',
        active: true,
      },
      {
        pid6: '500002',
        unit_name: 'Town of Oakton',
        kind: 'township',
        state: 'VT',
        zip: '05603',
        active: true,
      },
      {
        pid6: '500003',
        unit_name: 'Cedar County',
        kind: 'county',
        state: 'VT',
        zip: '05602',
        active: true,
      },
      {
        pid6: '500004',
        unit_name: 'Town of Pinehaven',
        kind: 'city',
        state: 'VT',
        zip: '05604',
        active: true,
      },
    ];

    const rows: UsgsStructureRow[] = [
      // Agrees with existing street -> kept.
      {
        layer: 39,
        building_kind: 'town_hall',
        permanent_identifier: 'perm-mapleton-1',
        object_id: 11,
        name: 'Mapleton City Hall',
        address: '123 Main Street',
        city: 'Mapleton',
        state: 'VT',
        zip: '05602',
        ftype: 830,
        fcode: 83006,
        load_date: '2022-01-01',
      },
      // Conflicts with another authoritative source's street address -> MUST BE HELD!
      {
        layer: 39,
        building_kind: 'town_hall',
        permanent_identifier: 'perm-oakton-2',
        object_id: 12,
        name: 'Oakton Town Hall',
        address: '900 Old Mill Rd',
        city: 'Oakton',
        state: 'VT',
        zip: '05603',
        ftype: 830,
        fcode: 83006,
        load_date: '2020-01-01',
      },
      // Courthouse matching county on name, kind, and ZIP -> kept.
      {
        layer: 40,
        building_kind: 'courthouse',
        permanent_identifier: 'perm-cedar-3',
        object_id: 13,
        name: 'Cedar County Courthouse',
        address: '200 Court Sq',
        city: 'Mapleton',
        state: 'VT',
        zip: '05602',
        ftype: 830,
        fcode: 83004,
        load_date: '2021-06-01',
      },
      // Unit has only an authoritative PO Box (not a conflicting street) -> kept!
      {
        layer: 39,
        building_kind: 'town_hall',
        permanent_identifier: 'perm-pinehaven-4',
        object_id: 14,
        name: 'Pinehaven Town Hall',
        address: '500 Civic Center Dr',
        city: 'Pinehaven',
        state: 'VT',
        zip: '05604',
        ftype: 830,
        fcode: 83006,
        load_date: '2022-03-01',
      },
    ];

    const existingContacts = [
      // Mapleton authoritative street agrees on house number + street (123 Main St vs 123 Main Street).
      buildContactPoint({
        owner_kind: 'unit',
        owner_key: 'census:500001',
        official_role: null,
        kind: 'postal_address',
        value: '123 Main St, Mapleton, VT 05602',
        label: 'city hall',
        source_id: 'vt-municipal-directory',
        source_url: 'https://sos.vermont.gov/municipal',
        quote: 'Mapleton City Hall, 123 Main St, Mapleton, VT 05602',
        checked_at: '2026-12-28',
        confirmation: 'single_source',
        agreeing_sources: ['vt-municipal-directory'],
        recipient_title: null,
      }),
      // Oakton authoritative street DIFFERS (400 Elm Ave vs USGS 900 Old Mill Rd) -> triggers hold!
      buildContactPoint({
        owner_kind: 'unit',
        owner_key: 'census:500002',
        official_role: null,
        kind: 'postal_address',
        value: '400 Elm Ave, Oakton, VT 05603',
        label: 'town hall',
        source_id: 'vt-municipal-directory',
        source_url: 'https://sos.vermont.gov/municipal',
        quote: 'Oakton Town Hall, 400 Elm Ave, Oakton, VT 05603',
        checked_at: '2026-12-28',
        confirmation: 'single_source',
        agreeing_sources: ['vt-municipal-directory'],
        recipient_title: null,
      }),
      // Pinehaven only has a Census PO Box -> should NOT block USGS street address!
      buildContactPoint({
        owner_kind: 'unit',
        owner_key: 'census:500004',
        official_role: null,
        kind: 'postal_address',
        value: 'PO Box 42, Pinehaven, VT 05604', // Sample synthetic box
        label: 'mailing address',
        source_id: 'census-gus',
        source_url: 'https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip',
        quote: 'PO Box 42, Pinehaven, VT 05604', // Sample synthetic box
        checked_at: '2026-12-28',
        confirmation: 'single_source',
        agreeing_sources: ['census-gus'],
        recipient_title: null,
      }),
    ];

    const matched = matchUsgsTownHalls(rows, units, {
      checkedAt: '2026-12-29',
      existingContacts,
    });

    expect(matched.heldConflicts).toBe(1);
    expect(matched.refusedByReason['street_conflict_held']).toBe(1);
    expect(matched.matchedUnits).toBe(3);
    expect(matched.contacts.map((c) => c.owner_key).sort()).toEqual([
      'census:500001',
      'census:500003',
      'census:500004',
    ]);
    expect(matched.contacts.some((c) => c.owner_key === 'census:500002')).toBe(false);
    expect(matched.contacts.every((c) => c.source_id === USGS_TOWN_HALLS_SOURCE_ID)).toBe(true);
    expect(matched.provenanceByUnit.get('census:500001')).toEqual({
      permanent_identifier: 'perm-mapleton-1',
      object_id: 11,
      layer: 39,
    });
    expect(matched.provenanceByUnit.get('census:500003')).toEqual({
      permanent_identifier: 'perm-cedar-3',
      object_id: 13,
      layer: 40,
    });
  });

  it('compares street signatures accurately and ignores PO Boxes', () => {
    expect(streetAddressSignature('PO Box 100, Sample Town, VT 05602')).toBeNull();
    expect(
      streetAddressesAgree(
        '123 Main St, Mapleton, VT 05602',
        '123 Main Street, Mapleton, VT 05602',
      ),
    ).toBe(true);
    expect(
      streetAddressesAgree('123 Main St, Mapleton, VT 05602', '400 Oak Ave, Mapleton, VT 05602'),
    ).toBe(false);
  });
});
