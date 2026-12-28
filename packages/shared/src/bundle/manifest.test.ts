import { describe, expect, it } from 'vitest';
import {
  BundleFileNameSchema,
  BundleManifestSchema,
  filingsReadChecks,
  filingsReadOf,
  partBehindCheck,
  partsBehindOf,
} from './manifest.ts';
import { MANIFEST_FIXTURES } from './rows.fixtures.ts';

const { full } = MANIFEST_FIXTURES;

function without(value: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));
}

function passes(manifest: unknown): boolean {
  return BundleManifestSchema.safeParse(manifest).success;
}

describe('BundleManifestSchema', () => {
  it('the fixture manifests pass', () => {
    for (const [kind, manifest] of Object.entries(MANIFEST_FIXTURES)) {
      expect(passes(manifest), kind).toBe(true);
    }
  });

  it('the manifest is complete', () => {
    expect(passes(without(full, 'version'))).toBe(false);
    expect(passes(without(full, 'schema_version'))).toBe(false);
    const file = full.files[0];
    const dataset = full.datasets['census-gus'];
    if (file === undefined || dataset === undefined) {
      throw new Error('the full fixture has a file and a dataset');
    }
    expect(passes({ ...full, files: [without(file, 'sha256')] })).toBe(false);
    expect(passes({ ...full, files: [without(file, 'rows')] })).toBe(false);
    expect(passes({ ...full, datasets: { 'census-gus': without(dataset, 'edition') } })).toBe(
      false,
    );
    expect(passes({ ...full, datasets: { 'census-gus': without(dataset, 'downloaded_on') } })).toBe(
      false,
    );
    expect(passes({ ...full, schema_version: 2 })).toBe(false);
    expect(passes({ ...full, unknown_key: 'x' })).toBe(false);
  });

  it('sample and real versions never mix', () => {
    expect(passes({ ...full, geometry_version: 'sample-20261116T000000Z-geometry' })).toBe(false);
    expect(passes({ ...full, version: 'sample-20261116T000000Z-full' })).toBe(false);
    expect(
      passes({
        ...full,
        version: 'sample-20261116T000000Z-full',
        geometry_version: 'sample-20261116T000000Z-geometry',
      }),
    ).toBe(true);
  });

  it('a failed check still parses', () => {
    expect(
      passes({
        ...full,
        checks: [{ name: 'personal_data', passed: false, detail: 'Fixture failure.' }],
      }),
    ).toBe(true);
  });

  it('names the thirty-one bundle files', () => {
    expect(BundleFileNameSchema.options).toEqual([
      'jurisdictions',
      'districts',
      'district_fallbacks',
      'offices',
      'office_powers',
      'elections',
      'filing_tracks',
      'results',
      'people',
      'person_aliases',
      'officeholders',
      'given_name_aliases',
      'power_phrases',
      'search_synonyms',
      'forms',
      'filings',
      'field_report_resolutions',
      'parties',
      'elector_contests',
      'district_registrations',
      'finance_report_deadlines',
      'campaign_links',
      'legislative_committees',
      'committee_memberships',
      'office_pay_years',
      'contact_points',
      'person_facts',
      'office_past_terms',
      'person_merges',
      'zip_centroids',
      'geometry',
    ]);
  });
});

describe('what the checks say of the parts of an older edition', () => {
  const part = { since: '2027-01-02', version: '20270101T060000Z-a1b2c3d' };

  it('is read as it was written, and passes in a manifest', () => {
    const checks = [
      partBehindCheck({ ...part, kind: 'state', name: 'LA', days: 3 }),
      partBehindCheck({ ...part, kind: 'map', name: 'NY-city', days: 12 }),
    ];
    expect(partsBehindOf(checks)).toEqual({ LA: 3, 'NY-city': 12 });
    expect(passes({ ...full, checks })).toBe(true);
  });

  it('is nothing for a check that failed, says no days or is of something else', () => {
    const check = partBehindCheck({ ...part, kind: 'state', name: 'LA', days: 3 });
    expect(
      partsBehindOf([
        { ...check, passed: false },
        { ...check, detail: 'for long' },
        { ...check, name: 'state_fallback:LA' },
      ]),
    ).toEqual({});
  });
});

describe('what the checks say of the read of a list', () => {
  const since = '2027-01-04T05:00:00.000Z';
  const nothing = { complete: false, incomplete: null, unstated: [] };
  const hashes = Array.from({ length: 250 }, (_, i) => i.toString(16).padStart(16, '0'));

  it('is read as it was written, and passes in a manifest', () => {
    for (const read of [
      nothing,
      { ...nothing, complete: true },
      { ...nothing, incomplete: { since, bad_rows: 20 } },
      { ...nothing, complete: true, unstated: hashes },
    ]) {
      const checks = filingsReadChecks('zz-list', 'ZZ', read);
      expect(filingsReadOf(checks, 'zz-list', 'ZZ')).toEqual(read);
      expect(filingsReadOf(checks, 'zz-list', 'ZY')).toEqual(nothing);
      expect(checks.every((check) => check.passed)).toBe(true);
      expect(passes({ ...full, checks })).toBe(true);
    }
  });

  it('is nothing for a check that failed or that it cannot read', () => {
    const [check] = filingsReadChecks('zz-list', 'ZZ', { ...nothing, complete: true });
    if (check === undefined) {
      throw new Error('no check');
    }
    const broken = [
      { ...check, passed: false },
      { name: 'filings_incomplete:zz-list:ZZ', passed: true, detail: 'soon' },
      { name: 'filings_unstated:zz-list:ZZ:0', passed: true, detail: 'a name,' },
    ];
    expect(filingsReadOf(broken, 'zz-list', 'ZZ')).toEqual(nothing);
  });
});
