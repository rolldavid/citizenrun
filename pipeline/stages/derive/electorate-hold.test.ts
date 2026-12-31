import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { loadAddedUnitsSync } from '../../lib/data-files-added-units.ts';
import { dataDir } from '../../lib/paths.ts';
import { cleanRows, directoryRow, holderName } from '../../sources/state-local-rosters/types.ts';
import {
  FROZEN_OWNER_ONLY_HOSTS,
  evaluateElectorateScopeHold,
  isFrozenOwnerOnlyHost,
  isLandownerHoldRecord,
  partitionElectorateHoldRows,
} from './local-term-hold.ts';

describe('owner landowner-only electorate hold', () => {
  it('enforces seat-specific proof, holds landowner/taxpayer/unknown scopes, and excludes delegates', () => {
    // Wisconsin lake district mixed board: separately elected commissioner with renter+owner voting
    // passes electorate review ONLY with seat-specific proof; county/municipal delegates are excluded.
    expect(
      evaluateElectorateScopeHold({ electorate: 'mixed_additive', seatSpecificProof: true }),
    ).toEqual({ status: 'eligible_for_review' });
    expect(
      evaluateElectorateScopeHold({ electorate: 'mixed_additive', seatSpecificProof: false }),
    ).toEqual({
      status: 'held',
      reason: 'electorate_unverified_hold',
      preserveExistingRecords: true,
    });
    expect(
      evaluateElectorateScopeHold({ electorate: 'delegate', seatSpecificProof: true }),
    ).toEqual({ status: 'excluded', reason: 'delegate_or_non_elected' });
    expect(
      evaluateElectorateScopeHold({ electorate: 'ex_officio', seatSpecificProof: true }),
    ).toEqual({ status: 'excluded', reason: 'delegate_or_non_elected' });

    // Nebraska 32-530 townships and Missouri 247.180 PWSDs pass with resident-voter proof;
    // Nebraska 12-912/12-913 cemetery taxpayer meetings and MO landowner exceptions stay held.
    expect(
      evaluateElectorateScopeHold({ electorate: 'resident_voter', seatSpecificProof: true }),
    ).toEqual({ status: 'eligible_for_review' });
    expect(
      evaluateElectorateScopeHold({ electorate: 'taxpaying_only', seatSpecificProof: true }),
    ).toEqual({
      status: 'held',
      reason: 'landowner_only_hold',
      preserveExistingRecords: true,
    });
    expect(
      evaluateElectorateScopeHold({ electorate: 'landowner_only', seatSpecificProof: true }),
    ).toEqual({
      status: 'held',
      reason: 'landowner_only_hold',
      preserveExistingRecords: true,
    });

    // Missing or unresolved scope ALWAYS defaults to hold and preserves prior records.
    expect(evaluateElectorateScopeHold({ electorate: null, seatSpecificProof: false })).toEqual({
      status: 'held',
      reason: 'electorate_unverified_hold',
      preserveExistingRecords: true,
    });
    expect(evaluateElectorateScopeHold({ electorate: 'unknown', seatSpecificProof: true })).toEqual(
      {
        status: 'held',
        reason: 'electorate_unverified_hold',
        preserveExistingRecords: true,
      },
    );

    // Frozen owner-only DWID hosts (bylaws/financial statement explicitly describe owner-only voting)
    // are held even if a caller mislabels the electorate.
    for (const host of FROZEN_OWNER_ONLY_HOSTS) {
      const url = `https://www.${host}/board`;
      expect(isFrozenOwnerOnlyHost(url)).toBe(true);
      expect(
        evaluateElectorateScopeHold({
          electorate: 'resident_voter',
          seatSpecificProof: true,
          sourceUrl: url,
        }),
      ).toEqual({
        status: 'held',
        reason: 'frozen_owner_only_host',
        preserveExistingRecords: true,
      });
    }
  });

  it('withholds landowner-only and frozen-host DirectoryRows in cleanRows across all readers', () => {
    const residentRow = directoryRow({
      directory: 'test-reader',
      unit: {
        state: 'MO',
        name: 'Test Water District 1',
        kind: 'special_district',
        county: 'Boone',
      },
      officeTitle: 'Director',
      holder: holderName('Alex Rivera'),
      sourceUrl: 'https://example.gov/water-board',
      quote: 'Test Water District 1 Director Alex Rivera',
      readOn: '2026-12-30',
      restrictedElectorate: null,
    });
    const parentElectedRow = directoryRow({
      directory: 'nyc-education-councils',
      unit: { state: 'NY', name: 'New York', kind: 'city', county: null },
      officeTitle: 'Community Education Council Member',
      holder: holderName('Jordan Chen'),
      sourceUrl: 'https://www.schools.nyc.gov/get-involved/families/education-councils',
      quote: 'CEC Member Jordan Chen',
      readOn: '2026-12-30',
      restrictedElectorate: 'parent_elected',
    });
    const landownerRow = directoryRow({
      directory: 'test-reader',
      unit: { state: 'AZ', name: 'Fixture Owner DWID', kind: 'special_district', county: 'Mohave' },
      officeTitle: 'Director',
      holder: holderName('Morgan Patel'),
      sourceUrl: 'https://example.gov/owner-dwid',
      quote: 'Fixture Owner DWID Director Morgan Patel',
      readOn: '2026-12-30',
      restrictedElectorate: 'landowner',
    });
    const taxpayerRow = directoryRow({
      directory: 'test-reader',
      unit: {
        state: 'NE',
        name: 'Fixture Cemetery District',
        kind: 'special_district',
        county: 'Knox',
      },
      officeTitle: 'Trustee',
      holder: holderName('Casey Nguyen'),
      sourceUrl: 'https://example.gov/cemetery',
      quote: 'Fixture Cemetery District Trustee Casey Nguyen',
      readOn: '2026-12-30',
      restrictedElectorate: 'taxpaying_elector',
    });
    const frozenHostRow = directoryRow({
      directory: 'test-reader',
      unit: { state: 'AZ', name: 'Fixture Frozen DWID', kind: 'special_district', county: 'Gila' },
      officeTitle: 'Director',
      holder: holderName('Taylor Brooks'),
      sourceUrl: 'https://verdeglendwid.com/board',
      quote: 'Fixture Frozen DWID Director Taylor Brooks',
      readOn: '2026-12-30',
    });

    expect(isLandownerHoldRecord(residentRow)).toBe(false);
    expect(isLandownerHoldRecord(parentElectedRow)).toBe(false);
    expect(isLandownerHoldRecord(landownerRow)).toBe(true);
    expect(isLandownerHoldRecord(taxpayerRow)).toBe(true);
    expect(isLandownerHoldRecord(frozenHostRow)).toBe(true);

    const partitioned = partitionElectorateHoldRows([
      residentRow,
      parentElectedRow,
      landownerRow,
      taxpayerRow,
      frozenHostRow,
    ]);
    expect(partitioned.eligible).toHaveLength(2);
    expect(partitioned.held).toHaveLength(3);

    const cleaned = cleanRows([
      residentRow,
      parentElectedRow,
      landownerRow,
      taxpayerRow,
      frozenHostRow,
    ]);
    expect(cleaned.rows.map((r) => r.holder?.full)).toEqual(['Alex Rivera', 'Jordan Chen']);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.heldLandowner).toBe(3);
  });

  it('guards repo templates, removal rules, and added units against activating or deleting landowner-only offices while on hold', () => {
    const dir = dataDir();

    // 1. Missouri landowner-elected special district blocks must remain `elected: false` with zero offices.
    const moSpecial = parse(
      readFileSync(join(dir, 'templates', 'mo', 'special-districts.yaml'), 'utf8'),
    ) as {
      special_districts: {
        key: string;
        elected: { value: boolean };
        offices: unknown[];
      }[];
    };
    for (const key of [
      'drainage-district',
      'levee-district',
      'watershed-district',
      'soil-and-water-conservation-district',
    ]) {
      const block = moSpecial.special_districts.find((b) => b.key === key);
      expect(block, key).toBeDefined();
      expect(block?.elected.value, key).toBe(false);
      expect(block?.offices, key).toEqual([]);
    }

    // 2. Temporary hold must NEVER delete existing records via landowner/unverified removals.
    const removalsFile = parse(
      readFileSync(join(dir, 'board-size-rules', 'non-elected-special-districts.yaml'), 'utf8'),
    ) as { removals: { reason: string }[] };
    const forbiddenReasons = new Set(['landowners_or_members', 'unverified_electorate']);
    expect(removalsFile.removals.filter((r) => forbiddenReasons.has(r.reason))).toEqual([]);

    // 3. Added units (if present) must contain zero landowner-only MO levee/drainage,
    //    CT homeowner/property-owner associations, or held TX management districts.
    if (existsSync(join(dir, 'added-units.yaml'))) {
      const added = loadAddedUnitsSync(dir);
      const badAdded = added.filter(
        (u) =>
          (u.state === 'MO' &&
            /\b(?:levee|drainage)\s+district\b/iu.test(`${u.name} ${u.district_type}`)) ||
          (u.state === 'CT' &&
            /\b(?:homeowners?\s+association|property\s+owners?\s+assoc)/iu.test(u.name)) ||
          (u.state === 'TX' && /\bmanagement\s+district\b/iu.test(`${u.name} ${u.district_type}`)),
      );
      expect(badAdded).toEqual([]);
    }
  });
});
