import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  OR_MISSING_DISTRICTS_CAP,
  OR_VOTING_DISTRICTS_URL,
  SOURCE_IDS,
  cleanOregonDistrictName,
  findMissingOregonVotingDistricts,
  isOregonZoneOrSubunit,
  loadOrVotingDistricts,
  parseOrVotingDistrictsJson,
} from './or-voting-districts.ts';

describe('Oregon Secretary of State voting districts register reader', () => {
  it('declares its registered source id and cleans county numbers and notes from names', () => {
    expect(SOURCE_IDS).toEqual(['or-voting-districts']);
    expect(cleanOregonDistrictName('12 - Pine Valley Rural Fire District #36 (East)')).toBe(
      'Pine Valley Rural Fire District',
    );
    expect(cleanOregonDistrictName('Riverview Water Control District, 1')).toBe(
      'Riverview Water Control District',
    );
    expect(isOregonZoneOrSubunit('Pine Valley Fire District Zone 3', 'Fire')).toBe(true);
    expect(isOregonZoneOrSubunit('County Part North', 'Road')).toBe(true);
    expect(isOregonZoneOrSubunit('Pine Valley Rural Fire District', 'Fire')).toBe(false);
  });

  it('drops zones, county parts, county service districts, and non-special rows while matching against existing units', () => {
    const raw = [
      { district_name: 'Cedar Creek Road District', district_type: 'Road', county: 'Sample' },
      {
        district_name: 'Cedar Creek Road District Zone 1',
        district_type: 'Road',
        county: 'Sample',
      },
      { district_name: 'Sample Co Road Service District', district_type: 'Road', county: 'Sample' },
      {
        district_name: 'Oak Ridge Cemetery District #40',
        district_type: 'Cemetery',
        county: 'Sample',
      },
      { district_name: 'Existing Valley Fire RFPD', district_type: 'Fire', county: 'Sample' },
      { district_name: 'City of Sampleton', district_type: 'City', county: 'Sample' },
      {
        district_name: 'Sample Regional ESD',
        district_type: 'Education Service',
        county: 'Sample',
      },
    ];

    const parsed = parseOrVotingDistrictsJson(raw);
    expect(parsed.map((r) => r.cleanName)).toEqual([
      'Cedar Creek Road District',
      'Existing Valley Fire RFPD',
      'Oak Ridge Cemetery District',
    ]);

    const missing = findMissingOregonVotingDistricts(parsed, [
      'Existing Valley Rural Fire Protection District',
    ]);
    expect(missing.map((m) => m.name)).toEqual([
      'Cedar Creek Road District',
      'Oak Ridge Cemetery District',
    ]);
    expect(missing[0]).toMatchObject({
      state: 'OR',
      kind: 'special_district',
      selection: 'elected',
      source_url: OR_VOTING_DISTRICTS_URL,
    });
  });

  it('enforces the verified cap on missing Oregon districts and streams JSON in memory', async () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      district_name: `Sample District ${String(i + 1)} Road District`,
      district_type: 'Road',
      county: 'Sample',
    }));
    const parsed = parseOrVotingDistrictsJson(many);
    const missing = findMissingOregonVotingDistricts(parsed, []);
    expect(missing).toHaveLength(OR_MISSING_DISTRICTS_CAP);

    const payload = JSON.stringify([
      {
        district_name: 'Meadowbrook Sanitary District',
        district_type: 'Sanitary',
        county: 'Sample',
      },
    ]);
    const fetcher: Fetcher = {
      ...fakeFetcher(createMemoryBucket(), {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        const bytes = Buffer.from(payload, 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const rows = await loadOrVotingDistricts({ fetcher });
    expect(rows).toHaveLength(1);
    expect(rows?.[0]?.cleanName).toBe('Meadowbrook Sanitary District');
  });
});
