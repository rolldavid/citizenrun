import { describe, expect, it } from 'vitest';
import {
  OH_RC_3511_16_KNOWN_COUNTY_NOTICES,
  OH_RC_3511_16_WATCH_SCHEDULE,
  OhNoCandidatesFileSchema,
  loadOhNoCandidatesFile,
  ohNoCandidateProvenance,
  ohVillageDiscoveryPriorityList,
} from './oh-no-candidates.ts';

describe('Ohio certified no-candidate-filed provenance and R.C. 3511.16 watch', () => {
  it('loads data/results/oh-no-candidates-filed.yaml cleanly, excludes unusable counties, and never marks seats vacant', async () => {
    const file = await loadOhNoCandidatesFile();
    expect(file.schema_version).toBe(1);
    expect(file.state).toBe('OH');
    expect(file.places.length).toBeGreaterThanOrEqual(340);

    // Excluded counties with unusable scan/read counts must have zero entries.
    const excluded = new Set(file.excluded_unusable_counties);
    expect([...excluded].sort()).toEqual([
      'champaign',
      'huron',
      'jackson',
      'miami',
      'paulding',
      'pike',
      'washington',
    ]);
    expect(file.places.some((p) => excluded.has(p.county))).toBe(false);

    // Every single entry records no_candidates_filed and NEVER assumes vacancy.
    for (const place of file.places) {
      expect(place.status).toBe('no_candidates_filed');
      expect(place.vacant_assumed).toBe(false);
      expect(place.ballots.length).toBeGreaterThan(0);
    }

    // Rejects any tampered record claiming vacant_assumed=true or status='vacant'.
    expect(() =>
      OhNoCandidatesFileSchema.parse({
        ...file,
        places: [{ ...file.places[0], vacant_assumed: true }],
      }),
    ).toThrow();
  });

  it('returns certified ballot date and source provenance without asserting vacancy', async () => {
    const file = await loadOhNoCandidatesFile();
    const first = file.places[0];
    expect(first).toBeDefined();
    const firstOffice = first?.ballots[0]?.office_type_id ?? 'city-council';
    const prov = ohNoCandidateProvenance(file, first?.unit_key ?? '', firstOffice);
    expect(prov).not.toBeNull();
    expect(prov?.status).toBe('no_candidates_filed');
    expect(prov?.assertsVacant).toBe(false);
    expect(prov?.message.toLowerCase()).toContain('no candidate ran');
    expect(prov?.latestElectionDate).toMatch(/^202[35]-11-0[47]$/u);
    expect(prov?.ballots.length).toBeGreaterThan(0);
  });

  it('prioritizes small villages under 500 residents with unfiled seats first for website discovery', async () => {
    const file = await loadOhNoCandidatesFile();
    const ranked = ohVillageDiscoveryPriorityList(file);
    expect(ranked).toHaveLength(file.places.length);
    expect(ranked[0]?.priority).toBe('high');
    expect(ranked[0]?.population).toBeLessThan(500);
    expect(ranked[0]?.totalNoCandidateSeats).toBeGreaterThanOrEqual(4);
    // Every high-priority village under 500 comes before normal-priority entries.
    const firstNormalIdx = ranked.findIndex((r) => r.priority === 'normal');
    const lastHighIdx = ranked.findLastIndex((r) => r.priority === 'high');
    if (firstNormalIdx !== -1 && lastHighIdx !== -1) {
      expect(lastHighIdx).toBeLessThan(firstNormalIdx);
    }
  });

  it('schedules R.C. 3511.16 100-day (2027-07-25) and 46-day (2027-09-17) notice watches using official public county hosts only', () => {
    expect(
      OH_RC_3511_16_WATCH_SCHEDULE.map((w) => [w.noticeKind, w.watchDate, w.electionDate]),
    ).toEqual([
      ['100_day', '2027-07-25', '2027-11-02'],
      ['46_day', '2027-09-17', '2027-11-02'],
    ]);
    expect(OH_RC_3511_16_KNOWN_COUNTY_NOTICES.length).toBeGreaterThanOrEqual(3);
    for (const notice of OH_RC_3511_16_KNOWN_COUNTY_NOTICES) {
      expect(notice.sampleUrl).toMatch(/^https:\/\/[^/]+\.gov\//u);
      expect(notice.sampleUrl).not.toContain('lwv');
    }
  });
});
