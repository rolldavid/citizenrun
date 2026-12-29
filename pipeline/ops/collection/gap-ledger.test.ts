import { describe, expect, it } from 'vitest';
import {
  EARLY_JANUARY_TURNOVER_STATES,
  buildGapLedger,
  earlyJanuaryDeferralDate,
  isDeferredForEarlyJanuaryTurnover,
  isOfficeOpen,
  isStaticNonRosterUrl,
  openSeatCountOf,
  type KnownAddressInput,
  type OpenOfficeInput,
} from './gap-ledger.ts';

function makeOffice(
  partial: Partial<OpenOfficeInput> & { officeSlug: string; unitKey: string },
): OpenOfficeInput {
  return {
    unitName: 'Sample Village',
    state: 'MI',
    unitKind: 'village',
    officeFamily: 'municipal_board',
    seats: 5,
    lastEditionHolders: 0,
    hasListedSite: false,
    firstAddress: null,
    ...partial,
  };
}

describe('gap-ledger foundation', () => {
  it('counts an office as open strictly from last-edition holders, never from a missing first address', () => {
    // All 5 seats filled in last edition, even with no firstAddress and no listed site -> NOT open!
    const filledNoAddress = makeOffice({
      officeSlug: 'mi-sample-village-council',
      unitKey: 'census:100001',
      seats: 5,
      lastEditionHolders: 5,
      hasListedSite: false,
      firstAddress: null,
    });
    expect(isOfficeOpen(filledNoAddress)).toBe(false);
    expect(openSeatCountOf(filledNoAddress)).toBe(0);

    // 2 of 5 seats filled even WITH a firstAddress -> 3 open seats!
    const partialWithAddress = makeOffice({
      officeSlug: 'mi-sample-city-council',
      unitKey: 'census:100002',
      seats: 5,
      lastEditionHolders: 2,
      hasListedSite: true,
      firstAddress: 'https://sample-city.example.invalid/council',
    });
    expect(isOfficeOpen(partialWithAddress)).toBe(true);
    expect(openSeatCountOf(partialWithAddress)).toBe(3);
  });

  it('excludes static election-results, law/code, and news URLs', () => {
    expect(
      isStaticNonRosterUrl('https://sample-county.example.invalid/election-results/2026.pdf'),
    ).toBe(true);
    expect(
      isStaticNonRosterUrl('https://library.municode.com/mi/sample/codes/code_of_ordinances'),
    ).toBe(true);
    expect(
      isStaticNonRosterUrl('https://sample-city.example.invalid/news/2026/meeting-recap'),
    ).toBe(true);
    expect(
      isStaticNonRosterUrl('https://sample-city.example.invalid/government/city-council'),
    ).toBe(false);
  });

  it('prioritizes Turn 1 bodies without a listed site first and places county offices & courts last', () => {
    const offices: OpenOfficeInput[] = [
      makeOffice({
        officeSlug: 'mi-sample-county-clerk',
        unitKey: 'census:100010',
        unitName: 'Sample County',
        unitKind: 'county',
        officeFamily: 'county_office',
        seats: 1,
        lastEditionHolders: 0,
        hasListedSite: false,
      }),
      makeOffice({
        officeSlug: 'mi-sample-circuit-court',
        unitKey: 'census:100010',
        unitName: 'Sample County',
        unitKind: 'county',
        officeFamily: 'court',
        seats: 3,
        lastEditionHolders: 0,
        hasListedSite: false,
      }),
      makeOffice({
        officeSlug: 'mi-listed-city-council',
        unitKey: 'census:100011',
        unitName: 'Listed City',
        unitKind: 'city',
        officeFamily: 'municipal_board',
        seats: 7,
        lastEditionHolders: 0,
        hasListedSite: true,
      }),
      makeOffice({
        officeSlug: 'mi-nosite-township-board',
        unitKey: 'census:100012',
        unitName: 'NoSite Township',
        unitKind: 'township',
        officeFamily: 'township_board',
        seats: 5,
        lastEditionHolders: 0,
        hasListedSite: false,
      }),
      makeOffice({
        officeSlug: 'mi-filled-board',
        unitKey: 'census:100013',
        unitName: 'Filled Village',
        seats: 5,
        lastEditionHolders: 5,
        hasListedSite: false,
      }),
    ];

    const addresses: KnownAddressInput[] = [
      {
        url: 'https://nosite-twp.example.invalid/board',
        addressClass: 'own',
        unitKey: 'census:100012',
        state: 'MI',
        turn: 1,
      },
      {
        url: 'https://nosite-twp.example.invalid/ordinances/zoning',
        addressClass: 'own',
        unitKey: 'census:100012',
        state: 'MI',
        turn: 1,
      },
      {
        url: 'https://listed-city.example.invalid/council',
        addressClass: 'own',
        unitKey: 'census:100011',
        state: 'MI',
        turn: 2,
      },
      {
        url: 'https://sample-county.example.invalid/clerk',
        addressClass: 'own',
        unitKey: 'census:100010',
        state: 'MI',
        turn: 1,
      },
    ];

    const ledger = buildGapLedger({ day: '2026-12-29', offices, addresses });
    expect(ledger.totalOpenOffices).toBe(4);
    expect(ledger.excludedStaticUrls).toBe(1);
    expect(ledger.turn1NoSiteOffices).toBe(1);
    expect(ledger.rows.map((r) => r.officeSlug)).toEqual([
      'mi-nosite-township-board',
      'mi-listed-city-council',
      'mi-sample-circuit-court',
      'mi-sample-county-clerk',
    ]);
    expect(ledger.rows[0]?.nextAction).toBe('sweep_turn1_no_site');
    expect(ledger.rows[2]?.countyOrCourtLast).toBe(true);
    expect(ledger.rows[3]?.countyOrCourtLast).toBe(true);
  });

  it('defers early-January turnover states (TX, IN, GA, SD, OK, AR) until after handover', () => {
    expect([...EARLY_JANUARY_TURNOVER_STATES].sort()).toEqual(['AR', 'GA', 'IN', 'OK', 'SD', 'TX']);
    for (const st of ['TX', 'IN', 'GA', 'SD', 'OK', 'AR']) {
      expect(earlyJanuaryDeferralDate(st, '2026-12-29')).toBe('2027-01-08');
      expect(earlyJanuaryDeferralDate(st, '2027-01-03')).toBe('2027-01-08');
      expect(isDeferredForEarlyJanuaryTurnover(st, '2027-01-08')).toBe(false);
    }
    expect(earlyJanuaryDeferralDate('MI', '2026-12-29')).toBeNull();

    const ledger = buildGapLedger({
      day: '2026-12-29',
      offices: [
        makeOffice({
          officeSlug: 'tx-sample-mud-board',
          unitKey: 'census:200001',
          unitName: 'Sample MUD',
          state: 'TX',
          unitKind: 'special_district',
          officeFamily: 'special_district_board',
        }),
      ],
      addresses: [
        {
          url: 'https://sample-mud.example.invalid/board',
          addressClass: 'own',
          unitKey: 'census:200001',
          state: 'TX',
        },
      ],
    });
    expect(ledger.deferredTurnoverOffices).toBe(1);
    expect(ledger.rows[0]?.nextAction).toBe('deferred_turnover');
    expect(ledger.rows[0]?.deferredUntil).toBe('2027-01-08');
  });
});
