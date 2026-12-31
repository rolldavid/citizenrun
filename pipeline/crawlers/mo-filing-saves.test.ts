import { describe, expect, it } from 'vitest';
import {
  MO_APRIL_2027_CERTIFICATION_DEADLINE,
  MO_APRIL_2027_ELECTION_DATE,
  MO_APRIL_2027_STATUTORY_CLOSE,
  MoFilingSaveEntrySchema,
  activeMoFilingSaves,
  loadMoFilingSaves,
  moClosingSchedule,
  moPrintedCloseDiscrepancies,
  toYearEndSaveEntries,
} from './mo-filing-saves.ts';

describe('Missouri April 2027 live filing saves catalog', () => {
  it('loads and validates all Missouri April 2027 filing entries in data/mo-filing-saves.yaml', async () => {
    const entries = await loadMoFilingSaves();
    expect(entries.length).toBeGreaterThanOrEqual(14);
    expect(entries.every((e) => e.state === 'MO')).toBe(true);
    expect(entries.every((e) => e.election_date === MO_APRIL_2027_ELECTION_DATE)).toBe(true);

    // Every verified URL across all recipes is HTTPS and covers all 36 candidate pages + TDD notice.
    const allUrls = entries.flatMap((e) => e.recipe?.urls ?? []);
    expect(allUrls.length).toBeGreaterThanOrEqual(37);
    for (const url of allUrls) {
      expect(url.startsWith('https://'), url).toBe(true);
    }
  });

  it('tracks Raymore Dec 29 5pm CT, statutory Jan 5 5pm CT, Kansas City Jan 12, and Springfield Jan 19', async () => {
    const entries = await loadMoFilingSaves();
    const schedule = moClosingSchedule(entries);

    // Raymore is the earliest closing deadline (charter, Dec 29 at 17:00 CT, offline clerk request).
    expect(schedule[0]).toMatchObject({
      entry: 'mo-raymore-april-2027-filing',
      filingClosesOn: '2026-12-29',
      filingClosesTime: '17:00',
      basis: 'charter',
      onlineListAvailable: false,
    });

    // Statutory offices close Tuesday Jan 5, 2027 at 17:00 CT under RSMo 115.127.5.
    const laclede = schedule.find((s) => s.entry === 'mo-laclede-filing-list');
    expect(laclede?.filingClosesOn).toBe(MO_APRIL_2027_STATUTORY_CLOSE.date);
    expect(laclede?.filingClosesTime).toBe(MO_APRIL_2027_STATUTORY_CLOSE.time);

    // Kansas City Main Street Rail TDD closes Jan 5 (statutory), distinct from Kansas City municipal Jan 12 (charter).
    const kcebTdd = schedule.find((s) => s.entry === 'mo-kceb-tdd-filing-list');
    const kcebCity = schedule.find((s) => s.entry === 'mo-kceb-city-filing-list');
    expect(kcebTdd?.filingClosesOn).toBe('2027-01-05');
    expect(kcebTdd?.basis).toBe('statutory');
    expect(kcebCity?.filingClosesOn).toBe('2027-01-12');
    expect(kcebCity?.basis).toBe('charter');

    const springfield = schedule.find((s) => s.entry === 'mo-springfield-april-2027-filing');
    expect(springfield?.filingClosesOn).toBe('2027-01-19');
    expect(springfield?.basis).toBe('charter');
  });

  it('enforces statutory Jan 5 17:00 CT even when Daviess County prints Dec 31', async () => {
    const entries = await loadMoFilingSaves();
    const discrepancies = moPrintedCloseDiscrepancies(entries);
    expect(discrepancies.map((d) => d.entry)).toEqual(['mo-daviess-filing-list']);
    expect(discrepancies[0]).toMatchObject({
      filing_closes_on: '2027-01-05',
      filing_closes_time: '17:00',
      filing_close_basis: 'statutory',
      printed_close_date: '2026-12-31',
    });

    // Schema refuses any statutory entry that tries to adopt the wrong Dec 31 closing date.
    const badStatutory = MoFilingSaveEntrySchema.safeParse({
      ...discrepancies[0],
      filing_closes_on: '2026-12-31',
    });
    expect(badStatutory.success).toBe(false);
  });

  it('flags Jefferson County and St. Louis City as holding home addresses and projects cleanly to year-end-saves format', async () => {
    const entries = await loadMoFilingSaves();
    const projected = toYearEndSaveEntries(entries);

    // Offline clerk-only entries (Raymore, Springfield) are excluded from automated HTTP recipes.
    expect(projected.some((p) => p.entry === 'mo-raymore-april-2027-filing')).toBe(false);
    expect(projected.some((p) => p.entry === 'mo-springfield-april-2027-filing')).toBe(false);
    expect(projected).toHaveLength(entries.length - 2);

    const jefferson = projected.find((p) => p.entry === 'mo-jefferson-filing-list');
    const stLouis = projected.find((p) => p.entry === 'mo-stlouis-city-filing-list');
    expect(jefferson?.holds_home_addresses).toBe(true);
    expect(stLouis?.holds_home_addresses).toBe(true);
    expect(stLouis?.recipe.follow).toContain('List-of-Candidates');
  });

  it('activates the right entries on Dec 28, Jan 6 (post-close), and Jan 26 (RSMo 115.125 certification)', async () => {
    const entries = await loadMoFilingSaves();

    const dec28 = activeMoFilingSaves(entries, '2026-12-28').map((e) => e.entry);
    expect(dec28).toContain('mo-raymore-april-2027-filing');
    expect(dec28).toContain('mo-laclede-filing-list');
    expect(dec28).toContain('mo-jefferson-filing-list');
    expect(dec28).toContain('mo-stlouis-city-filing-list');
    expect(dec28).toContain('mo-boone-filing-list');
    expect(dec28).toContain('mo-daviess-filing-list');
    expect(dec28).toContain('mo-kceb-tdd-filing-list');
    expect(dec28).not.toContain('mo-county-candidate-pages-april-2027');

    const jan6 = activeMoFilingSaves(entries, '2027-01-06').map((e) => e.entry);
    expect(jan6).toContain('mo-county-candidate-pages-april-2027');
    expect(jan6).toContain('mo-kceb-city-filing-list');
    expect(jan6).toContain('mo-laclede-filing-list');

    // On Jan 26 (statutory certification deadline), every entry is active for certified capture.
    const jan26 = activeMoFilingSaves(entries, MO_APRIL_2027_CERTIFICATION_DEADLINE.date);
    expect(jan26).toHaveLength(entries.length);
  });

  it('tracks Dec 31 district closures, Phelps #1 15:00 local close, West County quarantined 2026 condition, and Audrain merger hold', async () => {
    const entries = await loadMoFilingSaves();

    const centralFire = entries.find((e) => e.entry === 'mo-central-county-fire-april-2027');
    expect(centralFire?.holiday_closures).toContain('2026-12-31');
    expect(centralFire?.filing_closes_on).toBe('2027-01-05');

    const westFire = entries.find((e) => e.entry === 'mo-west-county-ems-fire-april-2027');
    expect(westFire?.holiday_closures).toContain('2026-12-31');
    expect(westFire?.quarantined_conditions?.[0]).toContain('2026 eligibility year');

    const phelps = entries.find((e) => e.entry === 'mo-phelps-pwsd1-april-2027');
    expect(phelps?.local_close_time).toBe('15:00');
    expect(phelps?.filing_closes_time).toBe('17:00');

    const audrain = entries.find((e) => e.entry === 'mo-audrain-consolidated-pwsd1-april-2027');
    expect(audrain?.quarantined_conditions?.[0]).toContain('census:186278');
  });
});
