import { describe, expect, it } from 'vitest';
import {
  PayLawRuleEntrySchema,
  isRuleOnlyPayForm,
  loadPayLawRules,
  resolvePayLawAuthorityFallback,
  resolvePayLawRule,
  summarizePayCoverage,
} from './law-rules.ts';

describe('statutory pay law rules (data/pay/law-rules.yaml)', () => {
  it('loads all 204 verified statutory pay rules cleanly, keeps 12 unverified lines non-live, and reaches 85%+ verified coverage', async () => {
    const file = await loadPayLawRules();
    expect(file.schema_version).toBe(1);
    expect(file.entries).toHaveLength(204);
    expect(file.entries.some((e) => e.key === 'me-school')).toBe(false);
    expect(
      file.entries.find((e) => e.key === 'il-special-district-water-supply')?.offices_covered,
    ).toBe(25);

    const liveEntries = file.entries.filter((e) => e.live);
    const heldEntries = file.entries.filter((e) => !e.live);
    expect(liveEntries).toHaveLength(192);
    expect(heldEntries).toHaveLength(12);

    // Every unverified line must stay held (live: false) until its official statute text is opened.
    for (const entry of heldEntries) {
      expect(entry.verification).toBe('needs_statute_open');
    }

    // Coverage against 181,286 non-legislative/non-federal/non-party offices (24% baseline = 43,509).
    const summary = summarizePayCoverage(file.entries, {
      totalOffices: 181_286,
      officesWithAmount: 43_509,
    });
    expect(summary.liveRuleLines).toBe(192);
    expect(summary.heldRuleLines).toBe(12);
    expect(summary.officesWithAmount).toBe(43_509);
    expect(summary.officesWithRuleOnly).toBeGreaterThan(80_000);
    expect(summary.officesHeldUnverified).toBe(7_097);
    // Careful verified share without the 12 unverified lines clears 85% (86.1%), while amounts stay reported apart (24.0%).
    expect(summary.amountPct).toBe(24.0);
    expect(summary.combinedAnsweredPct).toBeGreaterThanOrEqual(85.0);
  });

  it('resolves live state/kind and special-district pay rules while refusing held unverified rules', async () => {
    const { entries } = await loadPayLawRules();

    const ilCity = resolvePayLawRule(entries, { state: 'IL', officeKind: 'city' });
    expect(ilCity).not.toBeNull();
    expect(ilCity?.form).toBe('rule');
    expect(ilCity?.set_by).toBe('council');
    expect(ilCity?.citation).toBe('65 ILCS 5/3.1-50-10');
    if (ilCity !== null) {
      expect(isRuleOnlyPayForm(ilCity.form)).toBe(true);
    }

    // Special district prefix match (Census FUNCTION_NAME -> normalized function token).
    const ilFire = resolvePayLawRule(entries, {
      state: 'IL',
      officeKind: 'special_district',
      districtFunction: '24 - LOCAL FIRE PROTECTION',
    });
    expect(ilFire?.form).toBe('cap');
    expect(ilFire?.citation).toBe('70 ILCS 705/6');

    const nyLib = resolvePayLawRule(entries, {
      state: 'NY',
      officeKind: 'special_district',
      districtFunction: '52 - LIBRARIES',
    });
    expect(nyLib?.form).toBe('none');
    expect(nyLib?.citation).toBe('Education Law 226(7)');

    // An entry marked needs_statute_open (e.g. AR city) stays non-live and is never returned.
    expect(resolvePayLawRule(entries, { state: 'AR', officeKind: 'city' })).toBeNull();

    // Live pay-authority fallback produces valid FieldMetaRow proof and refuses held/unpaid/placeholder entries.
    const fallback = resolvePayLawAuthorityFallback(
      entries,
      {
        state: 'IL',
        jurisdiction_kind: 'city',
        office_type_id: 'city-council',
        special_district_function: null,
        placeholder: false,
      },
      new Date('2026-12-30T12:00:00.000Z'),
    );
    expect(fallback?.set_by).toBe('council');
    expect(fallback?.meta.source_url).toBe(
      'https://ilga.gov/Documents/legislation/ilcs/documents/006500050K3.1-50-10.htm',
    );
    expect(
      resolvePayLawAuthorityFallback(
        entries,
        {
          state: 'AR',
          jurisdiction_kind: 'city',
          office_type_id: 'city-council',
          special_district_function: null,
          placeholder: false,
        },
        new Date('2026-12-30T12:00:00.000Z'),
      ),
    ).toBeNull();
  });

  it('schema refuses promoting a needs_statute_open entry to live', () => {
    const bad = {
      key: 'zz-city',
      state: 'ZZ',
      office_kind: 'city',
      district_function: null,
      form: 'rule',
      set_by: 'council',
      summary: 'the city council, by ordinance',
      citation: 'ZZ Code 1-1',
      source_url: null,
      verification: 'needs_statute_open',
      live: true,
      offices_covered: 100,
    };
    expect(PayLawRuleEntrySchema.safeParse(bad).success).toBe(false);
    expect(PayLawRuleEntrySchema.safeParse({ ...bad, live: false }).success).toBe(true);
  });
});
