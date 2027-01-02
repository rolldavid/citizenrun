import { describe, expect, it } from 'vitest';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { ParseContext } from '../../filings/types.ts';
import { enrichUnitsWithCountyKey } from '../../stages/s09-local.ts';
import {
  countyLocalDirectories,
  diagnoseCountyDirectoryLines,
} from '../state-local-rosters/county-local-directories.ts';
import { buildGaSuperiorJudgeRows } from '../state-local-rosters/ga-superior-judges.ts';
import { resolveOffice as resolveAz } from './contest-maps/az.ts';
import { resolveMiJudicialContestTitle } from './contest-maps/mi.ts';
import { extractGaStateCourtJudges, parseGaStateCourtTitle } from './ga.ts';

describe('Jan-1 judges, Arizona county courts, and silent county list diagnostics', () => {
  it('extracts Georgia State Court winners from May 2026 ACCG tallies and excludes solicitors', () => {
    expect(parseGaStateCourtTitle('Solicitor-General, State Court of Cobb County')).toBeNull();
    expect(parseGaStateCourtTitle('Clerk of State Court, DeKalb County')).toBeNull();
    expect(
      parseGaStateCourtTitle('Judge of the State Court of Cobb County (Division 2)')?.officeTitle,
    ).toBe('Judge of the State Court of Cobb County');

    const winners = extractGaStateCourtJudges({
      may2026Tallies: [
        {
          contestName: 'State Court Judge - Cobb County (Division 2)',
          districtText: null,
          jurisdictionText: 'Cobb',
          partyText: null,
          electionLabel: 'May 2026 Nonpartisan General',
          magnitude: 1,
          candidates: [
            { name: 'Ada Example', partyText: null, votes: 42100, writeIn: false },
            { name: 'Bo Runner', partyText: null, votes: 18500, writeIn: false },
          ],
          writeInTotal: 0,
        },
        {
          contestName: 'Solicitor-General, State Court of Cobb County',
          districtText: null,
          jurisdictionText: 'Cobb',
          partyText: null,
          electionLabel: 'May 2026 Nonpartisan General',
          magnitude: 1,
          candidates: [{ name: 'Skip Solicitor', partyText: null, votes: 50000, writeIn: false }],
          writeInTotal: 0,
        },
      ],
    });
    expect(winners.length).toBe(1);
    expect(winners[0]?.officeTitle).toBe('Judge of the State Court of Cobb County');
    expect(winners[0]?.termStart).toBe('2027-01-01');

    const built = buildGaSuperiorJudgeRows(
      {
        may2026Tallies: [
          {
            contestName: 'Judge of State Court of Bibb County (Post 1)',
            districtText: null,
            jurisdictionText: 'Bibb',
            partyText: null,
            electionLabel: 'May 2026 Nonpartisan General',
            magnitude: 1,
            candidates: [{ name: 'Casey North', partyText: null, votes: 19200, writeIn: false }],
            writeInTotal: 0,
          },
        ],
      },
      '2026-12-30',
    );
    expect(built.rows.length).toBe(1);
    expect(built.rows[0]?.unit).toEqual({
      state: 'GA',
      name: 'Macon-Bibb County',
      kind: 'city',
      county: null,
    });
    expect(built.rows[0]?.officeTitle).toBe('Judge of the State Court of Bibb County');
  });

  it('resolves Michigan 2022 and 2026 judicial contest title forms', () => {
    expect(
      resolveMiJudicialContestTitle(
        'JUDGE OF CIRCUIT COURT 6TH CIRCUIT NON-INCUMBENT POSITION 6 YEAR TERM (1) POSITION',
      ),
    ).toEqual({ officeTypeId: 'trial-judge', title: 'Circuit Judge, 6th Judicial Circuit' });
    expect(
      resolveMiJudicialContestTitle('52nd District Court Judge 6 Year Term (1) Position'),
    ).toEqual({ officeTypeId: 'trial-judge', title: 'District Judge, 52nd District' });
    expect(resolveMiJudicialContestTitle('Judge of District Court 95th-A District')).toEqual({
      officeTypeId: 'trial-judge',
      title: 'District Judge, 95th-A District',
    });
    expect(
      resolveMiJudicialContestTitle(
        'Judge of Court of Appeals 2nd District 6 Year Term (2) Positions',
      ),
    ).toEqual({
      officeTypeId: 'state-appellate-judge',
      title: 'Judge of the Court of Appeals, District 2',
    });
    expect(
      resolveMiJudicialContestTitle(
        'Judge of Probate Court 6 Year Term (1) Position',
        'Alcona County',
      ),
    ).toEqual({ officeTypeId: 'trial-judge', title: 'Judge of Probate, Alcona County' });
  });

  it('resolves Arizona Justice of the Peace, Superior Court, and Constable contests in the four Enhanced Voting counties', () => {
    const parse: ParseContext = {
      state: 'AZ',
      today: '2026-12-30',
      checkedAt: '2026-12-30T00:00:00Z',
      jurisdictions: [
        { key: 'census:04017', kind: 'county', name: 'Navajo County', parentKey: null },
      ],
      districts: [],
      offices: [
        {
          slug: 'az-navajo-jp-holbrook',
          jurisdictionKey: 'census:04017',
          districtKey: 'tiger:county:04017',
          officeTypeId: 'justice-of-the-peace',
          title: 'Justice of the Peace, Navajo County, Holbrook Precinct',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'az-navajo-superior',
          jurisdictionKey: 'census:04017',
          districtKey: 'tiger:county:04017',
          officeTypeId: 'trial-judge',
          title: 'Judge of the Superior Court, Navajo County',
          seats: 4,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const row = (officeText: string): AllowedFilingRow => ({
      name: 'Ada Example',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: officeText,
      district_text: null,
      jurisdiction_text: 'Navajo County',
      party: null,
      filed_on: null,
      status: 'filed',
      election_date: '2026-11-03',
      source_url:
        'https://app.enhancedvoting.com/results/public/api/elections/navajo-county-az/nov2026/data',
    });
    expect(resolveAz(row('Justice of the Peace - Holbrook Precinct'), parse)).toBe(
      'az-navajo-jp-holbrook',
    );
    expect(resolveAz(row('Judge of the Superior Court, Division II'), parse)).toBe(
      'az-navajo-superior',
    );
  });

  it('enriches units with county parent_key, diagnoses empty directory lines, enables Roseau, and keeps Kittson disabled', () => {
    const roseau = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-roseau-local-directory',
    );
    const kittson = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-kittson-local-directory',
    );
    expect(roseau?.enabled).toBe(true);
    expect(kittson?.enabled).toBe(false);

    const units = [
      {
        source_key: 'census:270150',
        kind: 'township' as const,
        parent_key: null,
      },
    ];
    const enriched = enrichUnitsWithCountyKey(units, [
      {
        jurisdiction_key: 'census:270150',
        county_geoid: '27147',
      },
    ]);
    expect(enriched[0]?.parent_key).toBe('county:27147');

    const diag = diagnoseCountyDirectoryLines(['Aurora Township', 'Clerk: Ada Example'], {
      rows: [],
      unreadLines: [],
      diagnostics: {
        editionDate: null,
        refusedPreElectionEdition: false,
        heldFutureEdition: false,
        turnoverHoldActive: false,
        heldTurnoverRows: 0,
        expiredTermRows: 0,
        refusedPlaceNames: [],
        rejectedFirms: [],
        missingPlacesInText: [],
        overSeatBodies: [],
        countyBoard: null,
        guardFailed: false,
      },
    });
    expect(diag).toEqual({
      lines: 2,
      titleLines: 1,
      rowsFound: 0,
      droppedReasons: { layout_or_unit_unmatched: 2 },
    });
  });
});
