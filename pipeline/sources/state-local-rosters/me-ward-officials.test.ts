import { describe, expect, it } from 'vitest';
import {
  ME_SOUTH_PORTLAND_WARDS_URL,
  evaluateAlMunicipalServiceEvidence,
  isMaineElectedWardCharterMunicipality,
  parseMeWardOfficialsHtml,
} from './me-ward-officials.ts';

describe('Maine ward officials, temporary pro tempore service, and Alabama service separation', () => {
  it('separates South Portland 6 regular ward roles from 4 pro tempore temporary service records without promoting or extending terms', () => {
    const html = `
      <html><body>
        <table>
          <thead><tr><th>District</th><th>Role</th><th>Name</th></tr></thead>
          <tbody>
            <tr><td>District 1</td><td>Warden</td><td>Alex One</td></tr>
            <tr><td>District 1</td><td>Ward Clerk (Pro Tempore)</td><td>Jordan TempOne</td></tr>
            <tr><td>District 2</td><td>Warden</td><td>Casey Two</td></tr>
            <tr><td>District 2</td><td>Ward Clerk</td><td>Morgan TempTwo, Pro Tempore</td></tr>
            <tr><td>District 3</td><td>Warden Pro Tempore</td><td>Taylor PrevClerk</td></tr>
            <tr><td>District 3</td><td>Ward Clerk Pro Tempore</td><td>Riley TempThree</td></tr>
            <tr><td>District 4</td><td>Warden</td><td>Avery Four</td></tr>
            <tr><td>District 4</td><td>Ward Clerk</td><td>Quinn FourClerk</td></tr>
            <tr><td>District 5</td><td>Warden</td><td>Skyler Five</td></tr>
            <tr><td>District 5</td><td>Ward Clerk</td><td>Jamie FiveClerk</td></tr>
            <tr><td>District 1</td><td>Election Clerk</td><td>Poll Worker Ignored</td></tr>
          </tbody>
        </table>
      </body></html>
    `;

    const parsed = parseMeWardOfficialsHtml(html, {
      municipality: 'South Portland',
      county: 'Cumberland',
      districtCount: 5,
      charterProvidesElectedWardOfficials: true,
      sourceUrl: ME_SOUTH_PORTLAND_WARDS_URL,
      readOn: '2026-12-30',
      printedRegularTermEnd: '2028-11',
    });

    // 6 regular listings emitted as DirectoryRows; generic Election Clerk excluded.
    expect(parsed.regularRows).toHaveLength(6);
    expect(
      parsed.regularRows.map((r) => [r.seat, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['District 1', 'Warden', 'Alex One', '2028-11'],
      ['District 2', 'Warden', 'Casey Two', '2028-11'],
      ['District 4', 'Ward Clerk', 'Quinn FourClerk', '2028-11'],
      ['District 4', 'Warden', 'Avery Four', '2028-11'],
      ['District 5', 'Ward Clerk', 'Jamie FiveClerk', '2028-11'],
      ['District 5', 'Warden', 'Skyler Five', '2028-11'],
    ]);

    // 4 pro tempore listings kept strictly separate: permanentHolderResolved=false,
    // inheritsRegularTermEnd=false, and District 3 keeps Warden vs Ward Clerk distinct.
    expect(parsed.temporaryService).toHaveLength(4);
    expect(
      parsed.temporaryService.map((t) => [
        t.district,
        t.officeTitle,
        t.temporaryHolderName,
        t.permanentHolderResolved,
        t.inheritsRegularTermEnd,
      ]),
    ).toEqual([
      ['District 1', 'Ward Clerk', 'Jordan TempOne', false, false],
      ['District 2', 'Ward Clerk', 'Morgan TempTwo', false, false],
      ['District 3', 'Ward Clerk', 'Riley TempThree', false, false],
      ['District 3', 'Warden', 'Taylor PrevClerk', false, false],
    ]);
  });

  it('enforces Maine §501 city-vs-town charter guard so towns never inherit elected ward offices', () => {
    expect(
      isMaineElectedWardCharterMunicipality({
        municipalityKind: 'city',
        charterProvidesElectedWardOfficials: true,
      }),
    ).toBe(true);
    expect(
      isMaineElectedWardCharterMunicipality({
        municipalityKind: 'town',
        charterProvidesElectedWardOfficials: true,
      }),
    ).toBe(false);
    expect(
      isMaineElectedWardCharterMunicipality({
        municipalityKind: 'city',
        charterProvidesElectedWardOfficials: false,
      }),
    ).toBe(false);
  });

  it('separates Alabama unopposed notices from dated roll-call service confirmations and never infers vacancy from missing results', () => {
    const outcomes = evaluateAlMunicipalServiceEvidence([
      {
        place: 'Berlin',
        seat: 'Place 1',
        unopposedNoticeName: 'Alex Rivera',
        rollCallName: 'Alex Rivera',
        rollCallDate: '2026-10-19',
      },
      {
        place: 'Berlin',
        seat: 'Place 2',
        unopposedNoticeName: 'J. Jordan Chen',
        rollCallName: 'Jordan Chen',
        rollCallDate: '2026-10-19',
      },
      {
        place: 'Berlin',
        seat: 'Place 3',
        unopposedNoticeName: 'Casey Nguyen',
        rollCallName: null,
        rollCallDate: null,
      },
      {
        place: 'Leeds',
        seat: 'District 2',
        unopposedNoticeName: null,
        rollCallName: null,
        rollCallDate: null,
        resultsTableOmitted: true,
      },
    ]);

    expect(outcomes).toEqual([
      {
        place: 'Berlin',
        seat: 'Place 1',
        status: 'service_confirmed_by_roll_call',
        confirmedServiceDate: '2026-10-19',
        infersVacancyFromMissingResults: false,
      },
      {
        place: 'Berlin',
        seat: 'Place 2',
        status: 'spelling_variant_review',
        confirmedServiceDate: '2026-10-19',
        infersVacancyFromMissingResults: false,
      },
      {
        place: 'Berlin',
        seat: 'Place 3',
        status: 'notice_only_awaiting_service_proof',
        confirmedServiceDate: null,
        infersVacancyFromMissingResults: false,
      },
      {
        place: 'Leeds',
        seat: 'District 2',
        status: 'missing_results_not_vacancy',
        confirmedServiceDate: null,
        infersVacancyFromMissingResults: false,
      },
    ]);
  });
});
