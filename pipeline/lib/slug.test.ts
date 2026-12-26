import { gunzipSync, gzipSync } from 'node:zlib';
import { BundleManifestSchema, BundlePointerSchema, personSlug } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { bucketKeys } from './bucket.ts';
import {
  SlugRegistryError,
  applyOfficeSlugTransfers,
  assignOfficeSlugs,
  assignSlugs,
  keepRegisteredSlugs,
  loadPublishedOffices,
  loadSlugRegistry,
  officeIdentity,
  planOfficeSlugTransfers,
  reconcileClaimedOfficeSlugTransfers,
  saveSlugRegistry,
} from './slug.ts';

describe('officeIdentity', () => {
  it('joins the jurisdiction key, the template key or type and the district key', () => {
    expect(officeIdentity('census:123456', 'sheriff', 'tiger:county:37183')).toBe(
      'census:123456|sheriff|tiger:county:37183',
    );
  });
});

describe('assignSlugs', () => {
  it('the same identity gives the same slug on two runs', () => {
    const wanted = [{ identity: 'census:1|sheriff|d1', base: 'zz-fixture-county-sheriff' }];
    const first = assignSlugs(new Map(), wanted);
    const second = assignSlugs(first.registry, wanted);
    expect(first.assigned.get('census:1|sheriff|d1')).toBe('zz-fixture-county-sheriff');
    expect(second.assigned.get('census:1|sheriff|d1')).toBe('zz-fixture-county-sheriff');
    expect(second.registry).toEqual(first.registry);
  });

  it("a renamed jurisdiction keeps its office's slug", () => {
    const registry = new Map([['census:1|sheriff|d1', 'zz-fixture-county-sheriff']]);
    const result = assignSlugs(registry, [
      { identity: 'census:1|sheriff|d1', base: 'zz-renamed-fixture-county-sheriff' },
    ]);
    expect(result.assigned.get('census:1|sheriff|d1')).toBe('zz-fixture-county-sheriff');
    expect(result.failures).toEqual([]);
  });

  it('two identities with one base get -2 deterministically', () => {
    const a = { identity: 'census:1|x|d1', base: 'zz-x' };
    const b = { identity: 'census:2|x|d2', base: 'zz-x' };
    for (const order of [
      [a, b],
      [b, a],
    ]) {
      const result = assignSlugs(new Map(), order);
      expect(result.assigned.get('census:1|x|d1')).toBe('zz-x');
      expect(result.assigned.get('census:2|x|d2')).toBe('zz-x-2');
    }
  });

  it("a retired identity's slug is never reused", () => {
    const registry = new Map([['old|x|d', 'nc-x']]);
    const result = assignSlugs(registry, [{ identity: 'new|x|d', base: 'nc-x' }]);
    expect(result.assigned.get('new|x|d')).toBe('nc-x-2');
    expect(result.registry.get('old|x|d')).toBe('nc-x');
  });

  it('takes the smallest free suffix', () => {
    const registry = new Map([
      ['a', 'zz-x'],
      ['b', 'zz-x-3'],
    ]);
    const result = assignSlugs(registry, [
      { identity: 'c', base: 'zz-x' },
      { identity: 'd', base: 'zz-x' },
    ]);
    expect(result.assigned.get('c')).toBe('zz-x-2');
    expect(result.assigned.get('d')).toBe('zz-x-4');
  });

  it('a slug longer than 120 characters is a failure', () => {
    const base = `zz-${'a'.repeat(117)}`;
    expect(base.length).toBe(120);
    const result = assignSlugs(new Map([['held', base]]), [{ identity: 'new', base }]);
    expect(result.failures).toEqual(['new']);
    expect(result.assigned.has('new')).toBe(false);
    expect(result.registry.has('new')).toBe(false);
  });

  it('a base that fails SlugSchema is a failure', () => {
    const result = assignSlugs(new Map(), [{ identity: 'bad', base: 'Not A Slug' }]);
    expect(result.failures).toEqual(['bad']);
  });
});

describe('keepRegisteredSlugs', () => {
  it('a registered person keeps its slug when its name gains a middle initial', () => {
    const key = 'roster:zz-fixture-board:fixture-person';
    const registered = personSlug('Fixture Person', key);
    const renamed = { source_key: key, slug: personSlug('Fixture Q. Person', key) };
    const fresh = { source_key: 'roster:zz-fixture-board:other-person', slug: 'other-person-1' };
    const same = { source_key: 'bioguide:Z000009', slug: 'fixture-same-2' };
    expect(renamed.slug).not.toBe(registered);
    const out = keepRegisteredSlugs(
      [renamed, fresh, same],
      new Map([
        [key, registered],
        ['bioguide:Z000009', 'fixture-same-2'],
      ]),
    );
    expect(out.rows).toEqual([{ source_key: key, slug: registered }, fresh, same]);
    expect(out.kept).toBe(1);
    expect(out.rows[1]).toBe(fresh);
  });

  it('an empty registry changes nothing', () => {
    const rows = [{ source_key: 'k:1', slug: 'a-1', name: 'A' }];
    expect(keepRegisteredSlugs(rows, new Map())).toEqual({ rows, kept: 0 });
  });
});

describe('the registry in the bucket', () => {
  it('reads an absent registry as empty', async () => {
    const bucket = createMemoryBucket();
    expect((await loadSlugRegistry(bucket, 'offices')).size).toBe(0);
  });

  it('writes keys in byte order and reads them back', async () => {
    const bucket = createMemoryBucket();
    const registry = new Map([
      ['b|x|d', 'zz-b'],
      ['B|x|d', 'zz-upper-b'],
      ['a|x|d', 'zz-a'],
    ]);
    await saveSlugRegistry(bucket, 'people', registry);
    const bytes = await bucket.getBytes(bucketKeys.slugs('people'));
    expect(bytes).not.toBeNull();
    const text = gunzipSync(bytes ?? new Uint8Array()).toString('utf8');
    expect(Object.keys(JSON.parse(text) as object)).toEqual(['B|x|d', 'a|x|d', 'b|x|d']);
    expect(await loadSlugRegistry(bucket, 'people')).toEqual(registry);
  });

  it('writes the same bytes for the same registry', async () => {
    const one = createMemoryBucket();
    const two = createMemoryBucket();
    const registry = new Map([['a|x|d', 'zz-a']]);
    await saveSlugRegistry(one, 'offices', registry);
    await saveSlugRegistry(two, 'offices', new Map(registry));
    expect(await one.getBytes(bucketKeys.slugs('offices'))).toEqual(
      await two.getBytes(bucketKeys.slugs('offices')),
    );
  });

  it('refuses a registry object that fails its schema', async () => {
    const bucket = createMemoryBucket();
    await bucket.putBytes(
      bucketKeys.slugs('offices'),
      new TextEncoder().encode('{}'),
      'application/gzip',
    );
    await expect(loadSlugRegistry(bucket, 'offices')).rejects.toThrow(SlugRegistryError);
  });
});

describe('1-to-1 office slug preservation', () => {
  it('preserves the original slug across named template-key renames', () => {
    const registry = new Map([
      [
        'census:160771|second-class-city-council|tiger:place:0201090',
        'ak-akhiok-city-city-council',
      ],
      ['census:162918|township-clerk|tiger:cousub:1706143666', 'il-linder-township-clerk'],
      ['census:162918|township-assessor|tiger:cousub:1706143666', 'il-linder-township-assessor'],
      ['census:200001|ky-muni-mayor|tiger:place:2123456', 'ky-eddyville-city-mayor'],
      [
        'census:200001|ky-muni-legislative-body|tiger:place:2123456',
        'ky-eddyville-city-city-council',
      ],
    ]);
    const result = assignOfficeSlugs(registry, [
      {
        identity: 'census:160771|second-class-city-council-small-a-k|tiger:place:0201090',
        base: 'ak-akhiok-city-city-council',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:160771',
        jurisdictionKind: 'city',
        districtKey: 'tiger:place:0201090',
      },
      {
        identity: 'census:162918|township-clerk|tiger:cousub:1706143666',
        base: 'il-linder-township-clerk',
        officeTypeId: 'township-officer',
        jurisdictionKey: 'census:162918',
        jurisdictionKind: 'township',
        districtKey: 'tiger:cousub:1706143666',
      },
      {
        identity: 'census:162918|township-assessor-single|tiger:cousub:1706143666',
        base: 'il-linder-township-assessor',
        officeTypeId: 'township-officer',
        jurisdictionKey: 'census:162918',
        jurisdictionKind: 'township',
        districtKey: 'tiger:cousub:1706143666',
      },
      {
        identity: 'census:200001|ky-muni-mayor-nonpartisan-june|tiger:place:2123456',
        base: 'ky-eddyville-city-mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'census:200001',
        jurisdictionKind: 'city',
        districtKey: 'tiger:place:2123456',
      },
      {
        identity: 'census:200001|ky-muni-legislative-body-nonpartisan-june|tiger:place:2123456',
        base: 'ky-eddyville-city-city-council',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:200001',
        jurisdictionKind: 'city',
        districtKey: 'tiger:place:2123456',
      },
    ]);
    expect(result.failures).toEqual([]);
    expect(
      result.assigned.get('census:160771|second-class-city-council-small-a-k|tiger:place:0201090'),
    ).toBe('ak-akhiok-city-city-council');
    expect(
      result.assigned.get('census:162918|township-assessor-single|tiger:cousub:1706143666'),
    ).toBe('il-linder-township-assessor');
    expect(
      result.assigned.get('census:200001|ky-muni-mayor-nonpartisan-june|tiger:place:2123456'),
    ).toBe('ky-eddyville-city-mayor');
    expect(
      result.assigned.get(
        'census:200001|ky-muni-legislative-body-nonpartisan-june|tiger:place:2123456',
      ),
    ).toBe('ky-eddyville-city-city-council');
    // Old retired keys are released from the updated registry.
    expect(result.registry.has('census:160771|second-class-city-council|tiger:place:0201090')).toBe(
      false,
    );
    expect(result.registry.has('census:162918|township-assessor|tiger:cousub:1706143666')).toBe(
      false,
    );
    expect(result.registry.has('census:200001|ky-muni-mayor|tiger:place:2123456')).toBe(false);
    expect(result.registry.get('census:162918|township-clerk|tiger:cousub:1706143666')).toBe(
      'il-linder-township-clerk',
    );
  });

  it('preserves collision-suffixed slugs when a named template key changes', () => {
    const registry = new Map([
      ['census:100|township-assessor|tiger:cousub:1700001', 'il-oak-township-assessor'],
      ['census:200|township-assessor|tiger:cousub:1700002', 'il-oak-township-assessor-2'],
    ]);
    const result = assignOfficeSlugs(registry, [
      {
        identity: 'census:100|township-assessor|tiger:cousub:1700001',
        base: 'il-oak-township-assessor',
        officeTypeId: 'township-officer',
        jurisdictionKey: 'census:100',
        jurisdictionKind: 'township',
        districtKey: 'tiger:cousub:1700001',
      },
      {
        identity: 'census:200|township-assessor-new|tiger:cousub:1700002',
        base: 'il-oak-township-assessor',
        officeTypeId: 'township-officer',
        jurisdictionKey: 'census:200',
        jurisdictionKind: 'township',
        districtKey: 'tiger:cousub:1700002',
      },
    ]);
    expect(result.assigned.get('census:200|township-assessor-new|tiger:cousub:1700002')).toBe(
      'il-oak-township-assessor-2',
    );
    expect(result.registry.has('census:200|township-assessor|tiger:cousub:1700002')).toBe(false);
  });

  it('preserves the original slug across blank-to-named board transitions', () => {
    const registry = new Map([
      ['census:184558|placeholder|tiger:elsd:0635610', 'ca-santee-school-district'],
      ['census:204228|placeholder|tiger:place:1375160', 'ga-sylvester-city'],
      ['census:220671|placeholder|county_approx:census:220671', 'az-goldfield-ranch-fire-district'],
      ['census:300001|placeholder|county_approx:census:300001', 'ct-canaan-fire-district-2'],
      ['census:400001|tx-school-placeholder|tiger:unsd:4800001', 'tx-sample-isd'],
    ]);
    const priorOffices = new Map([
      [
        'ca-santee-school-district',
        {
          jurisdiction_key: 'census:184558',
          district_key: 'tiger:elsd:0635610',
          office_type_id: 'school-board',
          placeholder: true,
        },
      ],
      [
        'ga-sylvester-city',
        {
          jurisdiction_key: 'census:204228',
          district_key: 'tiger:place:1375160',
          office_type_id: 'city-council',
          placeholder: true,
        },
      ],
      [
        'az-goldfield-ranch-fire-district',
        {
          jurisdiction_key: 'census:220671',
          district_key: 'county_approx:census:220671',
          office_type_id: 'special-district-other',
          placeholder: true,
        },
      ],
      [
        'ct-canaan-fire-district-2',
        {
          jurisdiction_key: 'census:300001',
          district_key: 'county_approx:census:300001',
          office_type_id: 'special-district-other',
          placeholder: true,
        },
      ],
      [
        'tx-sample-isd',
        {
          jurisdiction_key: 'census:400001',
          district_key: 'tiger:unsd:4800001',
          office_type_id: 'school-board',
          placeholder: true,
        },
      ],
    ]);
    const result = assignOfficeSlugs(
      registry,
      [
        {
          identity: 'census:184558|elementary-school-board|tiger:elsd:0635610',
          base: 'ca-santee-school-district',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:184558',
          jurisdictionKind: 'school_district',
          districtKey: 'tiger:elsd:0635610',
        },
        {
          identity: 'census:204228|city-council|tiger:place:1375160',
          base: 'ga-sylvester-city-city-council',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:204228',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:1375160',
        },
        {
          identity: 'census:220671|fire-district-board|county_approx:census:220671',
          base: 'az-goldfield-ranch-fire-district-board',
          officeTypeId: 'fire-district-board',
          jurisdictionKey: 'census:220671',
          jurisdictionKind: 'special_district',
          districtKey: 'county_approx:census:220671',
        },
        {
          identity: 'census:300001|fire-district-board|county_approx:census:300001',
          base: 'ct-canaan-fire-district-board',
          officeTypeId: 'fire-district-board',
          jurisdictionKey: 'census:300001',
          jurisdictionKind: 'special_district',
          districtKey: 'county_approx:census:300001',
        },
        {
          identity: 'census:400001|school-board-trustees|tiger:unsd:4800001',
          base: 'tx-sample-isd-board-of-trustees',
          officeTypeId: 'school-board',
          jurisdictionKey: 'census:400001',
          jurisdictionKind: 'school_district',
          districtKey: 'tiger:unsd:4800001',
        },
      ],
      { priorOffices },
    );
    expect(result.assigned.get('census:184558|elementary-school-board|tiger:elsd:0635610')).toBe(
      'ca-santee-school-district',
    );
    expect(result.assigned.get('census:204228|city-council|tiger:place:1375160')).toBe(
      'ga-sylvester-city',
    );
    expect(
      result.assigned.get('census:220671|fire-district-board|county_approx:census:220671'),
    ).toBe('az-goldfield-ranch-fire-district');
    expect(
      result.assigned.get('census:300001|fire-district-board|county_approx:census:300001'),
    ).toBe('ct-canaan-fire-district-2');
    expect(result.assigned.get('census:400001|school-board-trustees|tiger:unsd:4800001')).toBe(
      'tx-sample-isd',
    );
    expect(result.transfers).toHaveLength(5);
  });

  it('does not transfer when 2 offices are lost and 1 is gained', () => {
    const registry = new Map([
      ['census:1|council-a|tiger:place:1', 'zz-alpha-city-council'],
      ['census:1|council-b|tiger:place:1', 'zz-alpha-city-council-2'],
    ]);
    const transfers = planOfficeSlugTransfers(registry, [
      {
        identity: 'census:1|council-c|tiger:place:1',
        base: 'zz-alpha-city-council',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:1',
        jurisdictionKind: 'city',
        districtKey: 'tiger:place:1',
      },
    ]);
    expect(transfers).toEqual([]);
  });

  it('does not transfer when 1 office is lost and 2 are gained', () => {
    const registry = new Map([['census:1|placeholder|tiger:place:1', 'zz-alpha-city']]);
    const transfers = planOfficeSlugTransfers(registry, [
      {
        identity: 'census:1|council-a|tiger:place:1',
        base: 'zz-alpha-city-council-a',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:1',
        jurisdictionKind: 'city',
        districtKey: 'tiger:place:1',
      },
      {
        identity: 'census:1|council-b|tiger:place:1',
        base: 'zz-alpha-city-council-b',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:1',
        jurisdictionKind: 'city',
        districtKey: 'tiger:place:1',
      },
    ]);
    expect(transfers).toEqual([]);
  });

  it('does not transfer across different districts or wards', () => {
    const registry = new Map([['census:1|council|ward:100:ward-1', 'zz-alpha-council-ward-1']]);
    const transfers = planOfficeSlugTransfers(registry, [
      {
        identity: 'census:1|council-new|ward:100:ward-2',
        base: 'zz-alpha-council-ward-1',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:1',
        jurisdictionKind: 'city',
        districtKey: 'ward:100:ward-2',
      },
    ]);
    expect(transfers).toEqual([]);
  });

  it('does not transfer across incompatible office types or distinct named offices', () => {
    const registry = new Map([
      ['census:1|mayor|tiger:place:1', 'zz-alpha-mayor'],
      ['census:2|placeholder|tiger:place:2', 'zz-beta-city'],
      ['census:3|township-collector|tiger:cousub:3', 'zz-gamma-township-collector'],
    ]);
    const priorOffices = new Map([
      [
        'zz-alpha-mayor',
        {
          jurisdiction_key: 'census:1',
          district_key: 'tiger:place:1',
          office_type_id: 'mayor',
          placeholder: false,
        },
      ],
      [
        'zz-beta-city',
        {
          jurisdiction_key: 'census:2',
          district_key: 'tiger:place:2',
          office_type_id: 'city-council',
          placeholder: true,
        },
      ],
      [
        'zz-gamma-township-collector',
        {
          jurisdiction_key: 'census:3',
          district_key: 'tiger:cousub:3',
          office_type_id: 'township-officer',
          placeholder: false,
        },
      ],
    ]);
    const transfers = planOfficeSlugTransfers(
      registry,
      [
        {
          identity: 'census:1|sheriff|tiger:place:1',
          base: 'zz-alpha-sheriff',
          officeTypeId: 'sheriff',
          jurisdictionKey: 'census:1',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:1',
        },
        {
          identity: 'census:2|mayor|tiger:place:2',
          base: 'zz-beta-city-mayor',
          officeTypeId: 'mayor',
          jurisdictionKey: 'census:2',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:2',
        },
        {
          identity: 'census:3|township-assessor|tiger:cousub:3',
          base: 'zz-gamma-township-assessor',
          officeTypeId: 'township-officer',
          jurisdictionKey: 'census:3',
          jurisdictionKind: 'township',
          districtKey: 'tiger:cousub:3',
        },
      ],
      { priorOffices },
    );
    expect(transfers).toEqual([]);
  });

  it('never steals a slug still used by an active office or duplicated in the registry', () => {
    const activeRegistry = new Map([['census:1|council-old|tiger:place:1', 'zz-alpha-council']]);
    expect(
      planOfficeSlugTransfers(
        activeRegistry,
        [
          {
            identity: 'census:1|council-new|tiger:place:1',
            base: 'zz-alpha-council',
            officeTypeId: 'city-council',
            jurisdictionKey: 'census:1',
            jurisdictionKind: 'city',
            districtKey: 'tiger:place:1',
          },
        ],
        { activeIdentities: new Set(['census:1|council-old|tiger:place:1']) },
      ),
    ).toEqual([]);
    expect(
      planOfficeSlugTransfers(
        activeRegistry,
        [
          {
            identity: 'census:1|council-new|tiger:place:1',
            base: 'zz-alpha-council',
            officeTypeId: 'city-council',
            jurisdictionKey: 'census:1',
            jurisdictionKind: 'city',
            districtKey: 'tiger:place:1',
          },
        ],
        { activeSlugs: new Set(['zz-alpha-council']) },
      ),
    ).toEqual([]);

    const duplicateRegistry = new Map([
      ['census:1|council-old|tiger:place:1', 'zz-alpha-council'],
      ['census:9|other|tiger:place:9', 'zz-alpha-council'],
    ]);
    expect(
      planOfficeSlugTransfers(duplicateRegistry, [
        {
          identity: 'census:1|council-new|tiger:place:1',
          base: 'zz-alpha-council',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:1',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:1',
        },
      ]),
    ).toEqual([]);
  });

  it('ignores older retired registry entries that were absent from the prior published bundle', () => {
    const registry = new Map([
      ['census:1|council-v1|tiger:place:1', 'zz-alpha-council-old'],
      ['census:1|council-v2|tiger:place:1', 'zz-alpha-council'],
    ]);
    const priorOffices = new Map([
      [
        'zz-alpha-council',
        {
          jurisdiction_key: 'census:1',
          district_key: 'tiger:place:1',
          office_type_id: 'city-council',
          placeholder: false,
        },
      ],
    ]);
    const transfers = planOfficeSlugTransfers(
      registry,
      [
        {
          identity: 'census:1|council-v3|tiger:place:1',
          base: 'zz-alpha-council',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:1',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:1',
        },
      ],
      { priorOffices },
    );
    expect(transfers).toEqual([
      {
        fromIdentity: 'census:1|council-v2|tiger:place:1',
        toIdentity: 'census:1|council-v3|tiger:place:1',
        slug: 'zz-alpha-council',
      },
    ]);
    const updated = applyOfficeSlugTransfers(registry, transfers);
    expect(updated.get('census:1|council-v3|tiger:place:1')).toBe('zz-alpha-council');
    expect(updated.has('census:1|council-v2|tiger:place:1')).toBe(false);
    expect(updated.get('census:1|council-v1|tiger:place:1')).toBe('zz-alpha-council-old');
  });

  it('loads prior published offices from the full bundle pointer', async () => {
    const bucket = createMemoryBucket();
    const version = '20261224T120000Z-full';
    const officesPath = 'offices.ndjson.gz';
    const ndjson = [
      JSON.stringify({
        slug: 'ak-akhiok-city-city-council',
        jurisdiction_key: 'census:160771',
        district_key: 'tiger:place:0201090',
        office_type_id: 'city-council',
        placeholder: false,
      }),
      JSON.stringify({
        slug: 'ga-sylvester-city',
        jurisdiction_key: 'census:204228',
        district_key: 'tiger:place:1375160',
        office_type_id: 'city-council',
        placeholder: true,
      }),
    ].join('\n');
    const compressed = gzipSync(ndjson);
    await bucket.putBytes(
      bucketKeys.bundleFile(version, officesPath),
      new Uint8Array(compressed.buffer, compressed.byteOffset, compressed.byteLength),
      'application/gzip',
    );
    await bucket.putJson(
      bucketKeys.bundleFile(version, 'manifest.json'),
      {
        format: 'citizenrun-bundle',
        kind: 'full',
        version,
        schema_version: 1,
        schema_revision: 1,
        created_at: '2026-12-24T12:00:00.000Z',
        git_sha: 'a'.repeat(40),
        geometry_version: '20261224T120000Z-geometry',
        tiger_vintage: '2024',
        states: ['AK', 'GA'],
        files: [
          {
            name: 'offices',
            state: null,
            path: officesPath,
            sha256: 'b'.repeat(64),
            bytes: compressed.byteLength,
            rows: 2,
          },
        ],
        assets: [],
        datasets: {},
        checks: [],
        filing_sources: [],
        two_source_fields: 0,
        coverage_path: null,
        attribution_path: 'ATTRIBUTION.md',
      },
      BundleManifestSchema,
    );
    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version,
        manifest: bucketKeys.bundleFile(version, 'manifest.json'),
        published_at: '2026-12-24T12:00:00.000Z',
      },
      BundlePointerSchema,
    );

    const akOnly = await loadPublishedOffices(bucket, 'AK');
    expect(akOnly?.size).toBe(1);
    expect(akOnly?.get('ak-akhiok-city-city-council')).toEqual({
      jurisdiction_key: 'census:160771',
      district_key: 'tiger:place:0201090',
      office_type_id: 'city-council',
      placeholder: false,
    });
    const all = await loadPublishedOffices(bucket);
    expect(all?.size).toBe(2);
    expect(all?.get('ga-sylvester-city')?.placeholder).toBe(true);
  });

  it('preserves office slugs when by-district seats move from parent_fallback to ward boundaries', () => {
    const registry = new Map([
      [
        'census:168001|board-of-supervisors|parent_fallback:census:168001:district-1',
        'ms-desoto-county-board-of-supervisors-district-1',
      ],
      [
        'census:168001|board-of-supervisors|parent_fallback:census:168001:district-2',
        'ms-desoto-county-board-of-supervisors-district-2',
      ],
      [
        'census:168001|election-commissioners|parent_fallback:census:168001:district-1',
        'ms-desoto-county-election-commissioner-district-1',
      ],
      [
        'census:105001|quorum-court|parent_fallback:census:105001:district-1',
        'ar-baxter-county-justice-of-the-peace-district-1',
      ],
    ]);
    const priorOffices = new Map([
      [
        'ms-desoto-county-board-of-supervisors-district-1',
        {
          jurisdiction_key: 'census:168001',
          district_key: 'parent_fallback:census:168001:district-1',
          office_type_id: 'county-commission',
          placeholder: false,
        },
      ],
      [
        'ms-desoto-county-board-of-supervisors-district-2',
        {
          jurisdiction_key: 'census:168001',
          district_key: 'parent_fallback:census:168001:district-2',
          office_type_id: 'county-commission',
          placeholder: false,
        },
      ],
      [
        'ms-desoto-county-election-commissioner-district-1',
        {
          jurisdiction_key: 'census:168001',
          district_key: 'parent_fallback:census:168001:district-1',
          office_type_id: 'county-row-other',
          placeholder: false,
        },
      ],
      [
        'ar-baxter-county-justice-of-the-peace-district-1',
        {
          jurisdiction_key: 'census:105001',
          district_key: 'parent_fallback:census:105001:district-1',
          office_type_id: 'county-commission',
          placeholder: false,
        },
      ],
    ]);
    const result = assignOfficeSlugs(
      registry,
      [
        {
          identity: 'census:168001|board-of-supervisors|ward:28033:district-1',
          base: 'ms-desoto-county-board-of-supervisors-district-1',
          officeTypeId: 'county-commission',
          jurisdictionKey: 'census:168001',
          jurisdictionKind: 'county',
          districtKey: 'ward:28033:district-1',
        },
        {
          identity: 'census:168001|board-of-supervisors|ward:28033:district-2',
          base: 'ms-desoto-county-board-of-supervisors-district-2',
          officeTypeId: 'county-commission',
          jurisdictionKey: 'census:168001',
          jurisdictionKind: 'county',
          districtKey: 'ward:28033:district-2',
        },
        {
          identity: 'census:168001|election-commissioners|ward:28033:district-1',
          base: 'ms-desoto-county-election-commissioner-district-1',
          officeTypeId: 'county-row-other',
          jurisdictionKey: 'census:168001',
          jurisdictionKind: 'county',
          districtKey: 'ward:28033:district-1',
        },
        {
          identity: 'census:105001|quorum-court|ward:05005:district-1',
          base: 'ar-baxter-county-justice-of-the-peace-district-1',
          officeTypeId: 'county-commission',
          jurisdictionKey: 'census:105001',
          jurisdictionKind: 'county',
          districtKey: 'ward:05005:district-1',
        },
      ],
      { priorOffices },
    );
    expect(result.failures).toEqual([]);
    expect(result.transfers).toHaveLength(4);
    expect(result.assigned.get('census:168001|board-of-supervisors|ward:28033:district-1')).toBe(
      'ms-desoto-county-board-of-supervisors-district-1',
    );
    expect(result.assigned.get('census:168001|board-of-supervisors|ward:28033:district-2')).toBe(
      'ms-desoto-county-board-of-supervisors-district-2',
    );
    expect(result.assigned.get('census:168001|election-commissioners|ward:28033:district-1')).toBe(
      'ms-desoto-county-election-commissioner-district-1',
    );
    expect(result.assigned.get('census:105001|quorum-court|ward:05005:district-1')).toBe(
      'ar-baxter-county-justice-of-the-peace-district-1',
    );
    expect(
      result.registry.has(
        'census:168001|board-of-supervisors|parent_fallback:census:168001:district-1',
      ),
    ).toBe(false);

    // Reverting from a ward boundary back to parent_fallback keeps the same address too.
    const reverted = assignOfficeSlugs(result.registry, [
      {
        identity: 'census:168001|board-of-supervisors|parent_fallback:census:168001:district-1',
        base: 'ms-desoto-county-board-of-supervisors-district-1',
        officeTypeId: 'county-commission',
        jurisdictionKey: 'census:168001',
        jurisdictionKind: 'county',
        districtKey: 'parent_fallback:census:168001:district-1',
      },
    ]);
    expect(
      reverted.assigned.get(
        'census:168001|board-of-supervisors|parent_fallback:census:168001:district-1',
      ),
    ).toBe('ms-desoto-county-board-of-supervisors-district-1');
  });

  it('preserves office slugs when whole-unit seats upgrade from county_approx to exact boundaries and blocks cross-district transfers', () => {
    const registry = new Map([
      ['census:220001|school-board|county_approx:census:220001', 'zz-sample-school-board'],
      ['census:220002|city-council|parent_fallback:census:220002:all', 'zz-sample-city-council'],
      [
        'census:220003|board-of-supervisors|parent_fallback:census:220003:district-1',
        'zz-county-supervisor-district-1',
      ],
    ]);
    const result = assignOfficeSlugs(registry, [
      {
        identity: 'census:220001|school-board|tiger:unsd:9900001',
        base: 'zz-sample-school-board',
        officeTypeId: 'school-board',
        jurisdictionKey: 'census:220001',
        jurisdictionKind: 'school_district',
        districtKey: 'tiger:unsd:9900001',
      },
      {
        identity: 'census:220002|city-council|tiger:place:9900002',
        base: 'zz-sample-city-council',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:220002',
        jurisdictionKind: 'city',
        districtKey: 'tiger:place:9900002',
      },
      {
        identity: 'census:220003|board-of-supervisors|ward:99003:district-2',
        base: 'zz-county-supervisor-district-2',
        officeTypeId: 'county-commission',
        jurisdictionKey: 'census:220003',
        jurisdictionKind: 'county',
        districtKey: 'ward:99003:district-2',
      },
    ]);
    expect(result.assigned.get('census:220001|school-board|tiger:unsd:9900001')).toBe(
      'zz-sample-school-board',
    );
    expect(result.assigned.get('census:220002|city-council|tiger:place:9900002')).toBe(
      'zz-sample-city-council',
    );
    // Different district label must NOT inherit District 1's slug.
    expect(result.assigned.get('census:220003|board-of-supervisors|ward:99003:district-2')).toBe(
      'zz-county-supervisor-district-2',
    );
    expect(
      result.registry.get(
        'census:220003|board-of-supervisors|parent_fallback:census:220003:district-1',
      ),
    ).toBe('zz-county-supervisor-district-1');
  });

  it('reconciles claimed 1-to-1 same-land transfers when another office was added or base changed, while rejecting invalid claims', () => {
    const registry = new Map([
      ['census:300001|old-council|tiger:place:3000001', 'zz-oak-city-council'],
      ['census:300002|placeholder|tiger:place:3000002', 'zz-pine-council'],
      ['census:300003|mayor|tiger:place:3000003', 'zz-birch-mayor'],
      ['census:300004|active-council|tiger:place:3000004', 'zz-cedar-council'],
    ]);
    const priorOffices = new Map([
      [
        'zz-oak-city-council',
        {
          jurisdiction_key: 'census:300001',
          district_key: 'tiger:place:3000001',
          office_type_id: 'city-council',
        },
      ],
      [
        'zz-pine-council',
        {
          jurisdiction_key: 'census:300002',
          district_key: 'tiger:place:3000002',
          office_type_id: 'city-council',
          placeholder: true,
        },
      ],
      [
        'zz-birch-mayor',
        {
          jurisdiction_key: 'census:300003',
          district_key: 'tiger:place:3000003',
          office_type_id: 'mayor',
        },
      ],
      [
        'zz-cedar-council',
        {
          jurisdiction_key: 'census:300004',
          district_key: 'tiger:place:3000004',
          office_type_id: 'city-council',
        },
      ],
    ]);
    const transfers = reconcileClaimedOfficeSlugTransfers(
      registry,
      [
        // Step 2 transfer whose title/base shifted later + sibling inventory office on same land
        {
          identity: 'census:300001|new-council|tiger:place:3000001',
          slug: 'zz-oak-city-council',
          base: 'zz-oak-city-city-council',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:300001',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:3000001',
        },
        {
          identity: 'contest:census:300001|city-council|all',
          slug: 'zz-oak-city-council-2',
          base: 'zz-oak-city-council',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:300001',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:3000001',
        },
        // Placeholder replaced even when office row was dropped from base lookup (base='')
        {
          identity: 'contest:census:300002|city-council|all',
          slug: 'zz-pine-council',
          base: '',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:300002',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:3000002',
        },
        // Incompatible type (mayor -> sheriff) must be rejected
        {
          identity: 'census:300003|sheriff|tiger:place:3000003',
          slug: 'zz-birch-mayor',
          base: 'zz-birch-sheriff',
          officeTypeId: 'sheriff',
          jurisdictionKey: 'census:300003',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:3000003',
        },
        // Active holder must never lose its slug
        {
          identity: 'census:300004|active-council|tiger:place:3000004',
          slug: 'zz-cedar-council',
          base: 'zz-cedar-council',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:300004',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:3000004',
        },
        {
          identity: 'census:300004|second-council|tiger:place:3000004',
          slug: 'zz-cedar-council',
          base: 'zz-cedar-council',
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:300004',
          jurisdictionKind: 'city',
          districtKey: 'tiger:place:3000004',
        },
      ],
      { priorOffices },
    );
    expect(transfers).toEqual([
      {
        fromIdentity: 'census:300001|old-council|tiger:place:3000001',
        toIdentity: 'census:300001|new-council|tiger:place:3000001',
        slug: 'zz-oak-city-council',
      },
      {
        fromIdentity: 'census:300002|placeholder|tiger:place:3000002',
        toIdentity: 'contest:census:300002|city-council|all',
        slug: 'zz-pine-council',
      },
    ]);
  });
});
