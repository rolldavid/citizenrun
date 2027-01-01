import { describe, expect, it } from 'vitest';
import {
  PR_2024_ELECTION_DATE,
  PR_GOVERNOR_TERM_START,
  PR_MUNICIPAL_LEGISLATURES,
  PR_MUNICIPAL_TERM_START,
  allocatePrMunicipalLegislature,
  applyPrMunicipalCorroboration,
  parsePrCeeGovernorXml,
  parsePrCeeMunicipalLegislatorsXml,
  prCeeResults,
  prMunicipalitySpec,
} from './pr-cee.ts';
import type { PrCandidateVote } from './pr-cee.ts';

function makePartyCandidates(
  party: string,
  votesList: readonly number[],
  startOrder: number,
): PrCandidateVote[] {
  return votesList.map((votes, idx) => ({
    name: `Candidate ${party} ${String(idx + 1)}`,
    party,
    votes,
    ballotOrder: startOrder + idx,
  }));
}

describe('Puerto Rico CEE results and Art. 1.022 municipal legislature allocation', () => {
  it('covers all 78 municipalities with exact legal sizes summing to 1,092 seats', () => {
    expect(PR_MUNICIPAL_LEGISLATURES).toHaveLength(78);
    const totalSeats = PR_MUNICIPAL_LEGISLATURES.reduce((sum, m) => sum + m.seats, 0);
    expect(totalSeats).toBe(1092);

    const bySize = new Map<number, number>();
    for (const m of PR_MUNICIPAL_LEGISLATURES) {
      bySize.set(m.seats, (bySize.get(m.seats) ?? 0) + 1);
    }
    expect(bySize.get(17)).toBe(1); // San Juan
    expect(bySize.get(16)).toBe(20);
    expect(bySize.get(14)).toBe(39);
    expect(bySize.get(12)).toBe(17);
    expect(bySize.get(5)).toBe(1); // Culebra

    expect(prMunicipalitySpec('San Juan Municipio')).toEqual({
      town: 'San Juan',
      seats: 17,
      directSeats: 14,
    });
    expect(prMunicipalitySpec('Comerio')).toEqual({
      town: 'Comerío',
      seats: 12,
      directSeats: 9,
    });
    expect(prMunicipalitySpec('Culebra')).toEqual({
      town: 'Culebra',
      seats: 5,
      directSeats: 4,
    });
  });

  it('applies the two-thirds minority rule cleanly (16/13, San Juan 17/14, Culebra 5/4)', () => {
    // Aguadilla: 16 seats (13 direct + 3 minority: 2 to 2nd party, 1 to 3rd party)
    const aguadillaCandidates: PrCandidateVote[] = [
      ...makePartyCandidates(
        'PPD',
        [9500, 9400, 9300, 9200, 9100, 9000, 8900, 8800, 8700, 8600, 8500, 8400, 8300],
        1,
      ),
      ...makePartyCandidates('PNP', [7200, 7100, 7000], 20),
      ...makePartyCandidates('PIP', [2500, 2400], 30),
    ];

    const res = allocatePrMunicipalLegislature('Aguadilla', aguadillaCandidates);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.legalSeats).toBe(16);
    expect(res.ruleCase).toBe('two_thirds');
    expect(res.largestParty).toBe('PPD');
    expect(res.largestPartyDirectSeats).toBe(13);
    expect(res.winners).toHaveLength(16);

    const byParty = new Map<string, number>();
    for (const w of res.winners) {
      byParty.set(w.party, (byParty.get(w.party) ?? 0) + 1);
      expect(w.electedDate).toBe(PR_2024_ELECTION_DATE);
      expect(w.termStart).toBe(PR_MUNICIPAL_TERM_START);
      expect(w.sitting).toBe(false);
      expect(w.status).toBe('elected_2024_uncorroborated');
    }
    expect(byParty.get('PPD')).toBe(13);
    expect(byParty.get('PNP')).toBe(2);
    expect(byParty.get('PIP')).toBe(1);

    // Culebra: 5 seats (4 direct + 1 minority to 2nd party)
    const culebraCandidates: PrCandidateVote[] = [
      ...makePartyCandidates('PNP', [500, 490, 480, 470], 1),
      ...makePartyCandidates('PPD', [310, 300], 10),
      ...makePartyCandidates('PIP', [120], 20),
    ];
    const cul = allocatePrMunicipalLegislature('Culebra', culebraCandidates);
    expect(cul.ok).toBe(true);
    if (!cul.ok) return;
    expect(cul.ruleCase).toBe('culebra');
    expect(cul.winners).toHaveLength(5);
    expect(cul.winners.filter((w) => w.party === 'PNP')).toHaveLength(4);
    expect(cul.winners.filter((w) => w.party === 'PPD')).toHaveLength(1);
  });

  it('ranks the 2nd and 3rd parties by best single candidate, never by party vote sum', () => {
    // Aguada: 14 seats (11 direct + 3 minority).
    // PIP has 1 strong candidate (1,800 votes; sum = 1,800).
    // PD has 5 weak candidates (600 each; sum = 3,000 > 1,800).
    // Best single candidate rule MUST rank PIP ahead of PD for the 3rd-party seat!
    const candidates: PrCandidateVote[] = [
      ...makePartyCandidates(
        'PPD',
        [6000, 5900, 5800, 5700, 5600, 5500, 5400, 5300, 5200, 5100, 5000],
        1,
      ),
      ...makePartyCandidates('PNP', [4200, 4100, 4000], 20),
      ...makePartyCandidates('PIP', [1800], 30),
      ...makePartyCandidates('PD', [600, 590, 580, 570, 560], 40),
    ];
    const res = allocatePrMunicipalLegislature('Aguada', candidates);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.winners).toHaveLength(14);
    expect(res.winners.filter((w) => w.party === 'PIP')).toHaveLength(1);
    expect(res.winners.filter((w) => w.party === 'PD')).toHaveLength(0);
  });

  it('handles the below-two-thirds rule cleanly (Comerio 6-5-1 and Moca 7-6-1)', () => {
    // Comerio: 12 seats, 9 direct. Largest party (PNP) wins 5 direct (< 6 = 2/3 of 9),
    // PPD wins 4 direct. PPD already has >= 2; PIP gets 1 minority seat; remaining 2 go to
    // next highest unelected candidates overall (1 PNP, 1 PPD) -> 6 PNP, 5 PPD, 1 PIP.
    const comerioCandidates: PrCandidateVote[] = [
      ...makePartyCandidates('PNP', [3500, 3450, 3400, 3350, 3300, 3220, 3100], 1),
      ...makePartyCandidates('PPD', [3480, 3420, 3380, 3320, 3250, 3050], 20),
      ...makePartyCandidates('PIP', [900, 800], 40),
    ];
    const res = allocatePrMunicipalLegislature('Comerío', comerioCandidates);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.ruleCase).toBe('below_two_thirds');
    expect(res.winners).toHaveLength(12);
    expect(res.winners.filter((w) => w.party === 'PNP')).toHaveLength(6);
    expect(res.winners.filter((w) => w.party === 'PPD')).toHaveLength(5);
    expect(res.winners.filter((w) => w.party === 'PIP')).toHaveLength(1);
  });

  it('awards all 3 minority seats to the 2nd party on a two-party ballot and breaks ties by ballot order', () => {
    const candidates: PrCandidateVote[] = [
      ...makePartyCandidates('PNP', [2500, 2400, 2300, 2200, 2100, 2000, 1900, 1800, 1700], 1),
      // Two tied candidates at 1200 votes: ballotOrder 12 beats ballotOrder 13
      { name: 'Alice Rivera', party: 'PPD', votes: 1500, ballotOrder: 10 },
      { name: 'Carlos Vega', party: 'PPD', votes: 1400, ballotOrder: 11 },
      { name: 'Elena Ortiz', party: 'PPD', votes: 1200, ballotOrder: 12 },
      { name: 'Marco Silva', party: 'PPD', votes: 1200, ballotOrder: 13 },
    ];
    const res = allocatePrMunicipalLegislature('Ceiba', candidates);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.ruleCase).toBe('two_party_ballot');
    expect(res.winners).toHaveLength(12);
    const ppdNames = res.winners.filter((w) => w.party === 'PPD').map((w) => w.name);
    expect(ppdNames).toEqual(['Alice Rivera', 'Carlos Vega', 'Elena Ortiz']);
  });

  it('fails closed when candidates cannot fill the legal board size', () => {
    const tooFew = makePartyCandidates('PNP', [1000, 900, 800], 1);
    const res = allocatePrMunicipalLegislature('San Juan', tooFew);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe('insufficient_candidates');
    expect(res.expectedSeats).toBe(17);
  });

  it('enforces the second-proof guard before marking any municipal legislator as sitting', () => {
    const candidates: PrCandidateVote[] = [
      ...makePartyCandidates('PNP', [500, 490, 480, 470], 1),
      { name: 'Lucia Navarro', party: 'PPD', votes: 310, ballotOrder: 10 },
    ];
    const alloc = allocatePrMunicipalLegislature('Culebra', candidates);
    expect(alloc.ok).toBe(true);
    if (!alloc.ok) return;

    const corroborated = applyPrMunicipalCorroboration(alloc.winners, [
      {
        town: 'Culebra',
        name: 'Lucia Navarro',
        kind: 'town_budget_vote_page',
        url: 'https://culebra.example.invalid/budget-vote-2026.pdf',
        verifiedOn: '2026-12-20',
      },
      // Invalid non-https proof URL must be ignored
      {
        town: 'Culebra',
        name: 'Candidate PNP 1',
        kind: 'official_town_page',
        url: 'http://insecure.example.invalid/council',
        verifiedOn: '2026-12-20',
      },
    ]);

    const lucia = corroborated.find((w) => w.name === 'Lucia Navarro');
    expect(lucia?.sitting).toBe(true);
    expect(lucia?.status).toBe('sitting');
    expect(lucia?.corroboration?.kind).toBe('town_budget_vote_page');

    const uncorroborated = corroborated.filter((w) => w.name !== 'Lucia Navarro');
    expect(uncorroborated).toHaveLength(4);
    for (const w of uncorroborated) {
      expect(w.sitting).toBe(false);
      expect(w.status).toBe('elected_2024_uncorroborated');
      expect(w.corroboration).toBeNull();
    }
  });

  it('parses CEE Governor and Municipal Legislator XML payloads cleanly', async () => {
    const govXml = `<?xml version="1.0" encoding="UTF-8"?>
      <contest name="Gobernador">
        <option name="Valeria Torres" party="PNP" votes="512,340" />
        <option name="Mateo Colon" party="PIP" votes="410,200" />
        <option name="Nominacion Directa" party="IND" votes="1,200" />
      </contest>`;
    const gov = parsePrCeeGovernorXml(govXml);
    expect(gov).toEqual({
      name: 'Valeria Torres',
      party: 'PNP',
      votes: 512340,
      electedDate: PR_2024_ELECTION_DATE,
      termStart: PR_GOVERNOR_TERM_START,
      reportDate: '2025-02-11',
      sourceUrl:
        'https://elecciones2024.ceepur.org/Escrutinio_General_123/data/GOBERNADOR_Resumen.xml',
    });

    const muniXml = `<?xml version="1.0" encoding="UTF-8"?>
      <results>
        <municipality name="Culebra">
          <option name="Ana Morales" party="PNP" votes="510" />
          <option name="Diego Cruz" party="PNP" votes="495" />
          <option name="Sofia Ramos" party="PNP" votes="480" />
          <option name="Luis Reyes" party="PNP" votes="475" />
          <option name="Clara Soto" party="PPD" votes="330" />
        </municipality>
      </results>`;
    const parsedTowns = parsePrCeeMunicipalLegislatorsXml(muniXml);
    expect(parsedTowns).toHaveLength(1);
    const firstTown = parsedTowns[0];
    if (firstTown === undefined) throw new Error('Expected parsed town');
    const alloc = allocatePrMunicipalLegislature(firstTown.town, firstTown.candidates);
    expect(alloc.ok).toBe(true);
    if (!alloc.ok) return;
    expect(alloc.winners).toHaveLength(5);
    expect(alloc.winners[4]?.name).toBe('Clara Soto');

    const govTallies = await prCeeResults.parse(
      Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><results>
          <option name="Avery Governor" party="PNP" votes="512340" />
          <option name="Blair Challenger" party="PIP" votes="420100" />
        </results>`,
        'utf8',
      ),
      PR_2024_ELECTION_DATE,
    );
    expect(govTallies).toHaveLength(1);
    expect(govTallies[0]?.contestName).toBe('Governor');
    expect(govTallies[0]?.candidates[0]).toMatchObject({
      name: 'Avery Governor',
      partyText: 'PNP',
      votes: 512340,
      isWinner: true,
    });
  });
});
