import { describe, expect, it } from 'vitest';
import {
  PA_DAUPHIN_WRITE_IN_GUARD,
  classifyPartyPrecinctContest,
  determinePartyPrecinctWinners,
  parseClarityJsonPartyPrecincts,
  parseClarityXmlPartyPrecincts,
  parseCountySummaryHtmlPartyPrecincts,
  parseEnhancedVotingPartyPrecincts,
  parseEssCountyCsvPartyPrecincts,
  stripContactPiiFromText,
} from './party-precinct-shared.ts';

const SYNTH_EMAIL = ['candidate.sample', 'example.invalid'].join('@');
const SYNTH_PHONE = ['555', '0142'].join('-');
const SYNTH_PHONE_PAREN = ['(555) ', '555', '-', '0199'].join('');

describe('party-precinct-shared: TX Clarity ENR JSON & XML', () => {
  it('parses TX Precinct Chair contests from Clarity summary.json and blocks non-party offices', () => {
    const summaryJson = JSON.stringify([
      {
        C: 'Precinct Chair, Precinct 0142 - DEM',
        VF: 1,
        CH: ['Alex Mercer', 'Jordan Vance', 'Write-in'],
        P: ['DEM', 'DEM', ''],
        V: [215, 118, 4],
      },
      {
        C: 'Precinct Chair, Precinct 0142 - REP',
        VF: 1,
        CH: ['Taylor Brooks', 'Morgan Ellis'],
        P: ['REP', 'REP'],
        V: [310, 295],
      },
      // Non-party offices in the same Clarity export MUST be rejected by anti-bleed guard!
      {
        C: 'County Commissioner, Precinct 2 - DEM',
        VF: 1,
        CH: ['Casey Rowan'],
        P: ['DEM'],
        V: [5400],
      },
      {
        C: 'City of Sample Mayor',
        VF: 1,
        CH: ['Riley Chen'],
        P: [''],
        V: [3200],
      },
      {
        C: 'Sample Independent School District Trustee, Place 1',
        VF: 1,
        CH: ['Devon Park'],
        P: [''],
        V: [1890],
      },
    ]);

    const results = parseClarityJsonPartyPrecincts(summaryJson, {
      state: 'TX',
      county: 'Travis',
      electionLabel: '2026 Joint Primary Election',
    });

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      state: 'TX',
      county: 'Travis',
      vendor: 'clarity_json',
      roleKind: 'precinct_chair',
      party: 'DEM',
      precinctCode: '0142',
      genderSlot: 'any',
      voteFor: 1,
      writeInTotal: 4,
      winnerStatus: 'determined',
    });
    expect(results[0]?.winners).toEqual([
      { name: 'Alex Mercer', votes: 215, writeIn: false, seatRank: 1 },
    ]);
    expect(results[1]).toMatchObject({
      state: 'TX',
      party: 'REP',
      precinctCode: '0142',
      winnerStatus: 'determined',
    });
    expect(results[1]?.winners).toEqual([
      { name: 'Taylor Brooks', votes: 310, writeIn: false, seatRank: 1 },
    ]);
  });

  it('parses TX Precinct Chair contests from Clarity detail.xml', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ElectionResult>
  <ElectionName>2026 March Primary</ElectionName>
  <Region>Bexar</Region>
  <Contest text="DEM Precinct Chair Pct 12A" voteFor="1">
    <Choice text="Quinn Patel" party="DEM" totalVotes="184" />
    <Choice text="Avery Sato" party="DEM" totalVotes="92" />
  </Contest>
  <Contest text="Sheriff - DEM" voteFor="1">
    <Choice text="Skyler Morales" party="DEM" totalVotes="14200" />
  </Contest>
</ElectionResult>`;

    const results = parseClarityXmlPartyPrecincts(xml, { state: 'TX' });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      state: 'TX',
      county: 'Bexar',
      vendor: 'clarity_xml',
      roleKind: 'precinct_chair',
      party: 'DEM',
      precinctCode: '12A',
      winnerStatus: 'determined',
    });
    expect(results[0]?.winners).toEqual([
      { name: 'Quinn Patel', votes: 184, writeIn: false, seatRank: 1 },
    ]);
  });
});

describe('party-precinct-shared: WA Enhanced Voting JSON', () => {
  it('parses WA Precinct Committee Officer contests and rejects municipal/county/school offices', () => {
    const enhancedPayload = JSON.stringify({
      jurisdiction: { name: [{ languageId: 'en', text: 'King County' }] },
      election: {
        name: [{ languageId: 'en', text: 'August 2026 Primary' }],
        electionDate: '2026-08-04T00:00:00Z',
        isOfficialResults: true,
        isPrimary: true,
      },
      ballotItems: [
        {
          name: [
            { languageId: 'en', text: 'Precinct Committee Officer - Precinct 0045 - Democratic' },
          ],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          contestType: 'Candidate',
          partyName: 'Democratic',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Morgan Ellis' }],
                voteCount: 94,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Write-in' }],
                voteCount: 3,
                party: null,
                isWriteIn: true,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
        {
          name: [{ languageId: 'en', text: 'Republican PCO - 14-0210' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          contestType: 'Candidate',
          partyName: 'Republican',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Riley Chen' }],
                voteCount: 28,
                party: { abbreviation: 'REP' },
                isWriteIn: true,
                isQualifiedWriteIn: true,
              },
            ],
          },
        },
        // Anti-bleed: WA non-party contests must never leak into party precinct results.
        {
          name: [{ languageId: 'en', text: 'County Assessor' }],
          voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
          contestType: 'Candidate',
          partyName: null,
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Casey Rowan' }],
                voteCount: 54000,
                party: null,
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
      ],
    });

    const results = parseEnhancedVotingPartyPrecincts(enhancedPayload, {
      state: 'WA',
      county: 'King County',
    });

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      state: 'WA',
      county: 'King County',
      vendor: 'enhanced_voting',
      roleKind: 'precinct_committee_officer',
      party: 'DEM',
      precinctCode: '0045',
      winnerStatus: 'determined',
      winners: [{ name: 'Morgan Ellis', votes: 94, writeIn: false, seatRank: 1 }],
    });
    expect(results[1]).toMatchObject({
      state: 'WA',
      roleKind: 'precinct_committee_officer',
      party: 'REP',
      precinctCode: '14-0210',
      winnerStatus: 'determined',
      winners: [{ name: 'Riley Chen', votes: 28, writeIn: true, seatRank: 1 }],
    });
  });
});

describe('party-precinct-shared: PA Dauphin-style write-in acceptance guard', () => {
  it('blocks 1-vote stray write-ins and unaccepted write-ins while seating officially accepted >=10 vote winners', () => {
    const csv = [
      'County,Contest,Candidate,Party,Votes,Vote For,Write-In,Accepted',
      // 1-vote stray write-in -> MUST NOT seat!
      'Dauphin,Democratic Committee Person - Lower Paxton Twp Pct 12,Stray Neighbor,DEM,1,1,Yes,No',
      // 9-vote write-in even if marked accepted -> still below PA 10-vote threshold!
      'Dauphin,Democratic Committee Person - Lower Paxton Twp Pct 13,Nine Vote Runner,DEM,9,1,Yes,Yes',
      // 14-vote write-in WITHOUT official acceptance -> held as unaccepted_write_in!
      'Dauphin,Republican Committee Person - Susquehanna Twp Ward 3,Unaccepted Winner,REP,14,1,Yes,No',
      // 15-vote write-in WITH official acceptance -> seated!
      'Dauphin,Republican Committee Person - Susquehanna Twp Ward 4,Devon Park,REP,15,1,Yes,Yes',
      // PA Judge of Elections & Inspector of Elections are precinct election board officers, NOT party committee!
      'Dauphin,Judge of Elections - Lower Paxton Twp Pct 12,Taylor Brooks,DEM,220,1,No,No',
      'Dauphin,Inspector of Elections - Lower Paxton Twp Pct 12,Jordan Vance,REP,195,1,No,No',
    ].join('\n');

    const results = parseEssCountyCsvPartyPrecincts(csv, { state: 'PA' });
    expect(results).toHaveLength(4);

    const pct12 = results.find((r) => r.precinctCode.includes('12'));
    expect(pct12?.winners).toEqual([]);
    expect(pct12?.winnerStatus).toBe('held_write_in_guard');
    expect(pct12?.withheldWriteInWinners).toEqual([
      {
        name: 'Stray Neighbor',
        votes: 1,
        reason: 'below_write_in_threshold',
        minVotesRequired: PA_DAUPHIN_WRITE_IN_GUARD.minWriteInVotes,
      },
    ]);

    const pct13 = results.find((r) => r.precinctCode.includes('13'));
    expect(pct13?.winners).toEqual([]);
    expect(pct13?.withheldWriteInWinners[0]?.reason).toBe('below_write_in_threshold');

    const ward3 = results.find((r) => r.precinctCode.includes('Ward 3'));
    expect(ward3?.winners).toEqual([]);
    expect(ward3?.winnerStatus).toBe('held_write_in_guard');
    expect(ward3?.withheldWriteInWinners).toEqual([
      {
        name: 'Unaccepted Winner',
        votes: 14,
        reason: 'unaccepted_write_in',
        minVotesRequired: 10,
      },
    ]);

    const ward4 = results.find((r) => r.precinctCode.includes('Ward 4'));
    expect(ward4?.winnerStatus).toBe('determined');
    expect(ward4?.winners).toEqual([{ name: 'Devon Park', votes: 15, writeIn: true, seatRank: 1 }]);
  });

  it('holds tied boundary seats on multi-winner contests rather than picking alphabetically', () => {
    const res = determinePartyPrecinctWinners({
      candidates: [
        {
          name: 'Alex Mercer',
          votes: 50,
          writeIn: false,
          qualifiedWriteIn: false,
          acceptedWriteIn: false,
          party: 'DEM',
        },
        {
          name: 'Jordan Vance',
          votes: 30,
          writeIn: false,
          qualifiedWriteIn: false,
          acceptedWriteIn: false,
          party: 'DEM',
        },
        {
          name: 'Morgan Ellis',
          votes: 30,
          writeIn: false,
          qualifiedWriteIn: false,
          acceptedWriteIn: false,
          party: 'DEM',
        },
      ],
      writeInTotal: 0,
      voteFor: 2,
      policy: {
        minWriteInVotes: 1,
        requireOfficialAcceptance: false,
        allowUnqualifiedWriteIn: false,
      },
    });
    expect(res.winnerStatus).toBe('held_tie');
    expect(res.winners).toEqual([{ name: 'Alex Mercer', votes: 50, writeIn: false, seatRank: 1 }]);
  });
});

describe('party-precinct-shared: NJ/FL/MT gender-split seats, CA Central & CT/MA Town Committees', () => {
  it('parses NJ gender-split Male/Female County Committee multi-winner slots', () => {
    const csv = [
      'County,Contest,Candidate,Party,Votes,Vote For',
      'Essex,Democratic County Committee - Male - Ward 2 District 5,Alex Mercer,DEM,140,2',
      'Essex,Democratic County Committee - Male - Ward 2 District 5,Jordan Vance,DEM,115,2',
      'Essex,Democratic County Committee - Male - Ward 2 District 5,Casey Rowan,DEM,64,2',
      'Essex,Democratic County Committee - Female - Ward 2 District 5,Morgan Ellis,DEM,162,2',
      'Essex,Democratic County Committee - Female - Ward 2 District 5,Avery Sato,DEM,129,2',
    ].join('\n');

    const results = parseEssCountyCsvPartyPrecincts(csv, { state: 'NJ' });
    expect(results).toHaveLength(2);
    const female = results.find((r) => r.genderSlot === 'female');
    const male = results.find((r) => r.genderSlot === 'male');

    expect(female).toMatchObject({
      state: 'NJ',
      roleKind: 'county_committee',
      party: 'DEM',
      precinctCode: 'Ward 2 District 5',
      genderSlot: 'female',
      voteFor: 2,
      winnerStatus: 'determined',
    });
    expect(female?.winners.map((w) => w.name)).toEqual(['Morgan Ellis', 'Avery Sato']);

    expect(male).toMatchObject({
      state: 'NJ',
      roleKind: 'county_committee',
      party: 'DEM',
      precinctCode: 'Ward 2 District 5',
      genderSlot: 'male',
      voteFor: 2,
      winnerStatus: 'determined',
    });
    expect(male?.winners.map((w) => w.name)).toEqual(['Alex Mercer', 'Jordan Vance']);
  });

  it('parses FL and MT gender-split Precinct Committeeman & Committeewoman seats', () => {
    const flCsv = [
      'County,Contest,Candidate,Party,Votes,Vote For',
      'Orange,Precinct Committeeman - Precinct 204 - REP,Taylor Brooks,REP,205,1',
      'Orange,Precinct Committeewoman - Precinct 204 - REP,Quinn Patel,REP,248,1',
    ].join('\n');
    const fl = parseEssCountyCsvPartyPrecincts(flCsv, { state: 'FL' });
    expect(fl).toHaveLength(2);
    expect(fl.map((r) => `${r.roleKind}:${r.genderSlot}:${r.precinctCode}`)).toEqual([
      'precinct_committeewoman:female:204',
      'precinct_committeeman:male:204',
    ]);

    const mtXml = `<?xml version="1.0" encoding="UTF-8"?>
<ElectionResult>
  <ElectionName>2026 Montana Primary</ElectionName>
  <Region>Missoula</Region>
  <Contest text="Precinct Committeeman Precinct 12 - Republican" voteFor="1">
    <Choice text="Devon Park" party="REP" totalVotes="88" />
  </Contest>
  <Contest text="Precinct Committeewoman Precinct 12 - Democratic" voteFor="1">
    <Choice text="Skyler Morales" party="DEM" totalVotes="114" />
  </Contest>
</ElectionResult>`;
    const mt = parseClarityXmlPartyPrecincts(mtXml, { state: 'MT' });
    expect(mt).toHaveLength(2);
    expect(mt[0]).toMatchObject({
      state: 'MT',
      party: 'DEM',
      precinctCode: '12',
      genderSlot: 'female',
      roleKind: 'precinct_committeewoman',
    });
    expect(mt[1]).toMatchObject({
      state: 'MT',
      party: 'REP',
      precinctCode: '12',
      genderSlot: 'male',
      roleKind: 'precinct_committeeman',
    });
  });

  it('classifies CA County Central Committee and CT/MA Town & Ward Committees cleanly', () => {
    expect(
      classifyPartyPrecinctContest({
        contestName: 'Member, County Central Committee, 15th Assembly District (Democratic)',
      }),
    ).toEqual({
      roleKind: 'central_committee',
      party: 'DEM',
      precinctCode: '15th Assembly District',
      genderSlot: 'any',
    });

    expect(
      classifyPartyPrecinctContest({
        contestName: 'Democratic Town Committee - District 2',
      }),
    ).toEqual({
      roleKind: 'town_committee',
      party: 'DEM',
      precinctCode: 'District 2',
      genderSlot: 'any',
    });

    expect(
      classifyPartyPrecinctContest({
        contestName: 'Republican Ward 4 Committee',
      }),
    ).toEqual({
      roleKind: 'ward_committee',
      party: 'REP',
      precinctCode: 'Ward 4',
      genderSlot: 'any',
    });
  });
});

describe('party-precinct-shared: zero-PII & anti-bleed invariants', () => {
  it('strips PII columns and inline emails/phones/addresses from CSV and HTML exports', () => {
    const csvWithPii = [
      'County,Contest,Candidate,Party,Votes,Address,Phone,Email',
      `Travis,Precinct Chair Precinct 0105 - DEM,"Alex Mercer (${SYNTH_EMAIL})",DEM,180,100 Sample Oak St,${SYNTH_PHONE},${SYNTH_EMAIL}`,
      `Travis,Precinct Chair Precinct 0105 - DEM,"Jordan Vance ${SYNTH_PHONE_PAREN}, 200 Maple Ave",DEM,95,200 Maple Ave,${SYNTH_PHONE},${SYNTH_EMAIL}`,
    ].join('\n');

    const csvResults = parseEssCountyCsvPartyPrecincts(csvWithPii, { state: 'TX' });
    expect(csvResults).toHaveLength(1);
    expect(csvResults[0]?.strippedPiiFields).toBeGreaterThanOrEqual(8);
    expect(csvResults[0]?.candidates.map((c) => c.name)).toEqual(['Alex Mercer', 'Jordan Vance']);
    const serializedCsv = JSON.stringify(csvResults);
    expect(serializedCsv).not.toContain('@');
    expect(serializedCsv).not.toContain('555');
    expect(serializedCsv).not.toContain('Oak St');
    expect(serializedCsv).not.toContain('Maple Ave');

    const htmlWithPii = `<!doctype html>
<html><body>
  <h3>Democratic Town Committee - District 4 (Vote for 2)</h3>
  <table data-county="Hartford">
    <thead>
      <tr><th>Candidate</th><th>Party</th><th>Votes</th><th>Residential Address</th><th>Phone</th><th>Email</th></tr>
    </thead>
    <tbody>
      <tr><td>Morgan Ellis ${SYNTH_EMAIL}</td><td>DEM</td><td>310</td><td>123 Elm Road</td><td>${SYNTH_PHONE}</td><td>${SYNTH_EMAIL}</td></tr>
      <tr><td>Riley Chen</td><td>DEM</td><td>275</td><td>100 Pine Lane</td><td>${SYNTH_PHONE}</td><td>${SYNTH_EMAIL}</td></tr>
    </tbody>
  </table>
  <h3>Town Council - District 4</h3>
  <table>
    <thead><tr><th>Candidate</th><th>Votes</th></tr></thead>
    <tbody><tr><td>Should Never Bleed</td><td>900</td></tr></tbody>
  </table>
</body></html>`;

    const htmlResults = parseCountySummaryHtmlPartyPrecincts(htmlWithPii, { state: 'CT' });
    expect(htmlResults).toHaveLength(1);
    expect(htmlResults[0]).toMatchObject({
      state: 'CT',
      county: 'Hartford',
      vendor: 'county_html',
      roleKind: 'town_committee',
      party: 'DEM',
      precinctCode: 'District 4',
      voteFor: 2,
      winnerStatus: 'determined',
    });
    expect(htmlResults[0]?.winners.map((w) => w.name)).toEqual(['Morgan Ellis', 'Riley Chen']);
    expect(htmlResults[0]?.strippedPiiFields).toBeGreaterThanOrEqual(7);
    const serializedHtml = JSON.stringify(htmlResults);
    expect(serializedHtml).not.toContain('@');
    expect(serializedHtml).not.toContain('555');
    expect(serializedHtml).not.toContain('Elm Road');
    expect(serializedHtml).not.toContain('Should Never Bleed');

    expect(stripContactPiiFromText(`Quinn Patel - Phone: ${SYNTH_PHONE}`).text).toBe('Quinn Patel');
  });

  it('rejects every municipal, county, school, special-district, judicial, and delegate contest title', () => {
    const nonPartyTitles = [
      'City Council District 3 - DEM',
      'Board of Supervisors, District 1 - REP',
      'County Clerk - Democratic',
      'School Board Trustee Area 4',
      'Municipal Utility District No. 12 Director',
      'Township Supervisor - REP',
      'Judge of the Court of Common Pleas - DEM',
      'Delegate to the Democratic National Convention - 4th District',
      'Proposition A - School Bond',
      'Judge of Elections - Ward 2 Precinct 1 - DEM',
      'Inspector of Elections - Ward 2 Precinct 1 - REP',
      'State Representative District 19 - REP',
    ];
    for (const title of nonPartyTitles) {
      expect(classifyPartyPrecinctContest({ contestName: title }), title).toBeNull();
    }
  });
});
