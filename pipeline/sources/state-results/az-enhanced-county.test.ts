import { describe, expect, it } from 'vitest';
import {
  AZ_ENHANCED_COUNTY_CLIENTS,
  azCountyElectionDataUrl,
  azCountyJurisdictionUrl,
  parseAzCountyEnhancedData,
  parseAzCountyJurisdiction,
} from './az-enhanced-county.ts';

describe('az-enhanced-county', () => {
  it('lists the four Enhanced Voting Arizona counties and builds official jurisdiction/election URLs', () => {
    expect(AZ_ENHANCED_COUNTY_CLIENTS.map((c) => c.client)).toEqual([
      'cochise-county-az',
      'coconino-county-az',
      'mohave-county-az',
      'navajo-county-az',
    ]);
    expect(azCountyJurisdictionUrl('navajo-county-az')).toBe(
      'https://app.enhancedvoting.com/results/public/api/jurisdictions/navajo-county-az',
    );
    expect(azCountyElectionDataUrl('navajo-county-az', 'nov2026')).toBe(
      'https://app.enhancedvoting.com/results/public/api/elections/navajo-county-az/nov2026/data',
    );
  });

  it('parses county jurisdiction listings and folds write-in lines out of summaryResults.ballotOptions', () => {
    const listed = parseAzCountyJurisdiction(
      Buffer.from(
        JSON.stringify({
          elections: [{ publicElectionId: '2026General', electionDate: '2026-11-03T00:00:00Z' }],
        }),
      ),
    );
    expect(listed).toEqual([{ date: '2026-11-03', electionId: '2026General' }]);

    const evText = (text: string) => [{ languageId: 'en', text }];
    const dataPayload = Buffer.from(
      JSON.stringify({
        jurisdiction: { name: evText('Navajo County') },
        election: {
          name: evText('2026 General Election'),
          electionDate: '2026-11-03T00:00:00Z',
          isOfficialResults: true,
        },
        ballotItems: [
          {
            name: evText('Justice of the Peace - Holbrook Precinct'),
            voteFor: evText('Vote for 1'),
            contestType: 'Candidate',
            summaryResults: {
              ballotOptions: [
                {
                  name: evText('Ada Example'),
                  voteCount: 4120,
                  party: { abbreviation: 'REP' },
                  isWriteIn: false,
                  isQualifiedWriteIn: false,
                },
                {
                  name: evText('Write-In'),
                  voteCount: 35,
                  party: null,
                  isWriteIn: true,
                  isQualifiedWriteIn: false,
                },
              ],
            },
          },
          {
            name: evText('Judge of the Superior Court, Division II'),
            voteFor: evText('Vote for 1'),
            contestType: 'Candidate',
            summaryResults: {
              ballotOptions: [
                {
                  name: evText('Bo Sample'),
                  voteCount: 15200,
                  party: { abbreviation: 'NP' },
                  isWriteIn: false,
                  isQualifiedWriteIn: false,
                },
                {
                  name: evText('Qualified Write-In'),
                  voteCount: 14,
                  party: null,
                  isWriteIn: false,
                  isQualifiedWriteIn: true,
                },
              ],
            },
          },
          {
            name: evText('Clerk of the Superior Court'),
            voteFor: evText('Vote for 1'),
            contestType: 'Candidate',
            summaryResults: {
              ballotOptions: [
                {
                  name: evText('Casey North'),
                  voteCount: 14900,
                  party: { abbreviation: 'REP' },
                  isWriteIn: false,
                  isQualifiedWriteIn: false,
                },
              ],
            },
          },
        ],
      }),
    );

    const parsed = parseAzCountyEnhancedData(dataPayload, 'Navajo County');
    expect(parsed.certified).toBe(true);
    expect(parsed.tallies.length).toBe(3);
    const jp = parsed.tallies.find((t) => t.contestName.includes('Holbrook'));
    expect(jp?.jurisdictionText).toBe('Navajo County');
    expect(jp?.candidates.map((c) => c.name)).toEqual(['Ada Example']);
    expect(jp?.writeInTotal).toBe(35);
  });
});
