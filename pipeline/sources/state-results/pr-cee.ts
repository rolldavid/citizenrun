// Puerto Rico State Elections Commission (CEE) November 2024 official results parser and
// Municipal Code Law 107-2020 Art. 1.022 proportional / minority-representation seat allocator.
//
// Official 2024 general election results folder:
//   https://elecciones2024.ceepur.org/Escrutinio_General_123/data/
// Official statistical report (11 February 2025):
//   https://ww2.ceepur.org/sites/ComisionEE/es-pr/Secretaria/INFORME-ESTADISTICO-ELECCIONES-GENERALES-2024.pdf
//
// Proof guard: CEE Nov 2024 XML files do not mark winners, and municipal legislature rosters can
// change after inauguration. Every allocated municipal legislator is emitted as elected in Nov 2024
// (`sitting: false`, `status: 'elected_2024_uncorroborated'`) unless corroborated by a second
// official proof (`town_budget_vote_page` or `official_town_page`).
import { load } from 'cheerio';
import { nameKey, parseName, parseSafeUrl } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { decodeText } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['pr-cee-results'] as const;

export const PR_CEE_DATA_BASE_URL = 'https://elecciones2024.ceepur.org/Escrutinio_General_123/data';
export const PR_CEE_GOVERNOR_XML_URL = `${PR_CEE_DATA_BASE_URL}/GOBERNADOR_Resumen.xml`;
export const PR_CEE_MAYORS_XML_URL = `${PR_CEE_DATA_BASE_URL}/ALCALDES_Municipios.xml`;
export const PR_CEE_MUNICIPAL_LEGISLATORS_XML_URL = `${PR_CEE_DATA_BASE_URL}/LEGISLADORES_MUNICIPALES_Municipios.xml`;
export const PR_CEE_OFFICIAL_REPORT_URL =
  'https://ww2.ceepur.org/sites/ComisionEE/es-pr/Secretaria/INFORME-ESTADISTICO-ELECCIONES-GENERALES-2024.pdf';

export const PR_2024_ELECTION_DATE = '2024-11-05';
export const PR_2024_REPORT_DATE = '2025-02-11';
export const PR_GOVERNOR_TERM_START = '2025-01-02';
export const PR_MUNICIPAL_TERM_START = '2025-01-13';

export type PrMunicipalitySpec = {
  readonly town: string;
  readonly seats: number;
  readonly directSeats: number;
};

/**
 * All 78 Puerto Rico municipalities with their legal Municipal Legislature size and directly
 * elected seat count under Municipal Code Law 107-2020 Arts. 1.020 & 1.022 (2020 Census):
 * 1 town of 17 (San Juan), 20 towns of 16, 39 towns of 14, 17 towns of 12, 1 town of 5 (Culebra).
 * Total: 1,092 seats.
 */
export const PR_MUNICIPAL_LEGISLATURES: readonly PrMunicipalitySpec[] = Object.freeze([
  { town: 'Adjuntas', seats: 12, directSeats: 9 },
  { town: 'Aguada', seats: 14, directSeats: 11 },
  { town: 'Aguadilla', seats: 16, directSeats: 13 },
  { town: 'Aguas Buenas', seats: 14, directSeats: 11 },
  { town: 'Aibonito', seats: 14, directSeats: 11 },
  { town: 'Añasco', seats: 14, directSeats: 11 },
  { town: 'Arecibo', seats: 16, directSeats: 13 },
  { town: 'Arroyo', seats: 12, directSeats: 9 },
  { town: 'Barceloneta', seats: 14, directSeats: 11 },
  { town: 'Barranquitas', seats: 14, directSeats: 11 },
  { town: 'Bayamón', seats: 16, directSeats: 13 },
  { town: 'Cabo Rojo', seats: 16, directSeats: 13 },
  { town: 'Caguas', seats: 16, directSeats: 13 },
  { town: 'Camuy', seats: 14, directSeats: 11 },
  { town: 'Canóvanas', seats: 16, directSeats: 13 },
  { town: 'Carolina', seats: 16, directSeats: 13 },
  { town: 'Cataño', seats: 14, directSeats: 11 },
  { town: 'Cayey', seats: 16, directSeats: 13 },
  { town: 'Ceiba', seats: 12, directSeats: 9 },
  { town: 'Ciales', seats: 12, directSeats: 9 },
  { town: 'Cidra', seats: 14, directSeats: 11 },
  { town: 'Coamo', seats: 14, directSeats: 11 },
  { town: 'Comerío', seats: 12, directSeats: 9 },
  { town: 'Corozal', seats: 14, directSeats: 11 },
  { town: 'Culebra', seats: 5, directSeats: 4 },
  { town: 'Dorado', seats: 14, directSeats: 11 },
  { town: 'Fajardo', seats: 14, directSeats: 11 },
  { town: 'Florida', seats: 12, directSeats: 9 },
  { town: 'Guánica', seats: 12, directSeats: 9 },
  { town: 'Guayama', seats: 14, directSeats: 11 },
  { town: 'Guayanilla', seats: 12, directSeats: 9 },
  { town: 'Guaynabo', seats: 16, directSeats: 13 },
  { town: 'Gurabo', seats: 16, directSeats: 13 },
  { town: 'Hatillo', seats: 14, directSeats: 11 },
  { town: 'Hormigueros', seats: 12, directSeats: 9 },
  { town: 'Humacao', seats: 16, directSeats: 13 },
  { town: 'Isabela', seats: 16, directSeats: 13 },
  { town: 'Jayuya', seats: 12, directSeats: 9 },
  { town: 'Juana Díaz', seats: 16, directSeats: 13 },
  { town: 'Juncos', seats: 14, directSeats: 11 },
  { town: 'Lajas', seats: 14, directSeats: 11 },
  { town: 'Lares', seats: 14, directSeats: 11 },
  { town: 'Las Marías', seats: 12, directSeats: 9 },
  { town: 'Las Piedras', seats: 14, directSeats: 11 },
  { town: 'Loíza', seats: 14, directSeats: 11 },
  { town: 'Luquillo', seats: 12, directSeats: 9 },
  { town: 'Manatí', seats: 14, directSeats: 11 },
  { town: 'Maricao', seats: 12, directSeats: 9 },
  { town: 'Maunabo', seats: 12, directSeats: 9 },
  { town: 'Mayagüez', seats: 16, directSeats: 13 },
  { town: 'Moca', seats: 14, directSeats: 11 },
  { town: 'Morovis', seats: 14, directSeats: 11 },
  { town: 'Naguabo', seats: 14, directSeats: 11 },
  { town: 'Naranjito', seats: 14, directSeats: 11 },
  { town: 'Orocovis', seats: 14, directSeats: 11 },
  { town: 'Patillas', seats: 12, directSeats: 9 },
  { town: 'Peñuelas', seats: 14, directSeats: 11 },
  { town: 'Ponce', seats: 16, directSeats: 13 },
  { town: 'Quebradillas', seats: 14, directSeats: 11 },
  { town: 'Rincón', seats: 12, directSeats: 9 },
  { town: 'Río Grande', seats: 16, directSeats: 13 },
  { town: 'Sabana Grande', seats: 14, directSeats: 11 },
  { town: 'Salinas', seats: 14, directSeats: 11 },
  { town: 'San Germán', seats: 14, directSeats: 11 },
  { town: 'San Juan', seats: 17, directSeats: 14 },
  { town: 'San Lorenzo', seats: 14, directSeats: 11 },
  { town: 'San Sebastián', seats: 14, directSeats: 11 },
  { town: 'Santa Isabel', seats: 14, directSeats: 11 },
  { town: 'Toa Alta', seats: 16, directSeats: 13 },
  { town: 'Toa Baja', seats: 16, directSeats: 13 },
  { town: 'Trujillo Alto', seats: 16, directSeats: 13 },
  { town: 'Utuado', seats: 14, directSeats: 11 },
  { town: 'Vega Alta', seats: 14, directSeats: 11 },
  { town: 'Vega Baja', seats: 16, directSeats: 13 },
  { town: 'Vieques', seats: 12, directSeats: 9 },
  { town: 'Villalba', seats: 14, directSeats: 11 },
  { town: 'Yabucoa', seats: 14, directSeats: 11 },
  { town: 'Yauco', seats: 14, directSeats: 11 },
]);

/** Normalizes a Puerto Rico municipality name (strips accents and Municipio suffix). */
export function normalizePrTownKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\bmunicipio(?:\s+de)?\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const SPEC_BY_KEY: ReadonlyMap<string, PrMunicipalitySpec> = new Map(
  PR_MUNICIPAL_LEGISLATURES.map((spec) => [normalizePrTownKey(spec.town), spec]),
);

/** Looks up the statutory Municipal Legislature size and direct seats for a Puerto Rico town. */
export function prMunicipalitySpec(town: string): PrMunicipalitySpec | null {
  return SPEC_BY_KEY.get(normalizePrTownKey(town)) ?? null;
}

export type PrCandidateVote = {
  readonly name: string;
  readonly party: string;
  readonly votes: number;
  /** 1-indexed ballot order used for statutory tie-breaking (higher on ballot wins). */
  readonly ballotOrder: number;
};

export type PrRuleCase = 'two_thirds' | 'below_two_thirds' | 'two_party_ballot' | 'culebra';

export type PrAllocationBasis =
  'direct' | 'minority_second_party' | 'minority_third_party' | 'minority_next_highest_vote';

export type PrCorroborationKind = 'town_budget_vote_page' | 'official_town_page';

export type PrSecondProof = {
  readonly town: string;
  readonly name: string;
  readonly kind: PrCorroborationKind;
  readonly url: string;
  readonly verifiedOn: string;
};

export type PrMunicipalLegislatorWinner = {
  readonly town: string;
  readonly name: string;
  readonly party: string;
  readonly votes: number;
  readonly ballotOrder: number;
  readonly allocationBasis: PrAllocationBasis;
  readonly electedDate: string;
  readonly termStart: string;
  readonly reportDate: string;
  /** True ONLY when backed by a verified second proof (town budget vote page or official town page). */
  readonly sitting: boolean;
  readonly status: 'elected_2024_uncorroborated' | 'sitting';
  readonly corroboration: Omit<PrSecondProof, 'town' | 'name'> | null;
};

export type PrMunicipalAllocationResult =
  | {
      readonly ok: true;
      readonly town: string;
      readonly legalSeats: number;
      readonly directSeats: number;
      readonly largestParty: string;
      readonly largestPartyDirectSeats: number;
      readonly ruleCase: PrRuleCase;
      readonly winners: readonly PrMunicipalLegislatorWinner[];
    }
  | {
      readonly ok: false;
      readonly town: string;
      readonly reason: 'unknown_municipality' | 'insufficient_candidates' | 'seat_count_mismatch';
      readonly expectedSeats: number | null;
      readonly allocatedCount: number;
    };

export type PrGovernorWinner = {
  readonly name: string;
  readonly party: string;
  readonly votes: number;
  readonly electedDate: string;
  readonly termStart: string;
  readonly reportDate: string;
  readonly sourceUrl: string;
};

function compareCandidates(a: PrCandidateVote, b: PrCandidateVote): number {
  if (b.votes !== a.votes) return b.votes - a.votes;
  return a.ballotOrder - b.ballotOrder;
}

function normalizeParty(raw: string): string {
  return raw.trim().toUpperCase();
}

function cleanCandidateName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/**
 * Allocates Municipal Legislature winners for one Puerto Rico municipality under Municipal Code
 * Law 107-2020 Art. 1.022:
 *  1. Select top `directSeats` candidates by vote count (ballot order breaks ties).
 *  2. Identify the largest party among direct winners; rank other parties by their single
 *     highest-vote candidate on the ballot (never by summed party votes).
 *  3. If the largest party holds >= 2/3 of `directSeats`:
 *     - Culebra (1 minority seat): add top 1 unelected candidate of 2nd party.
 *     - Two-party ballot: add all 3 minority seats from 2nd party.
 *     - Three or more parties: add 2 from 2nd party and 1 from 3rd party.
 *  4. If the largest party holds < 2/3 of `directSeats` (e.g. Comerio, Moca):
 *     - Top up 2nd party to at least 2 total seats and 3rd party to at least 1 total seat;
 *       assign any remaining minority seats to the highest-vote unelected candidates overall.
 *  5. Fail closed if final winner count does not match the legal board size.
 *
 * Every winner starts uncorroborated (`sitting: false`, `status: 'elected_2024_uncorroborated'`).
 */
export function allocatePrMunicipalLegislature(
  town: string,
  candidates: readonly PrCandidateVote[],
  opts: {
    readonly electedDate?: string;
    readonly termStart?: string;
    readonly reportDate?: string;
  } = {},
): PrMunicipalAllocationResult {
  const spec = prMunicipalitySpec(town);
  if (spec === null) {
    return {
      ok: false,
      town,
      reason: 'unknown_municipality',
      expectedSeats: null,
      allocatedCount: 0,
    };
  }

  const normalized = candidates
    .filter((c) => cleanCandidateName(c.name) !== '' && Number.isFinite(c.votes) && c.votes >= 0)
    .map((c) => ({
      name: cleanCandidateName(c.name),
      party: normalizeParty(c.party),
      votes: Math.trunc(c.votes),
      ballotOrder: c.ballotOrder,
    }));

  if (normalized.length < spec.seats) {
    return {
      ok: false,
      town: spec.town,
      reason: 'insufficient_candidates',
      expectedSeats: spec.seats,
      allocatedCount: normalized.length,
    };
  }

  const sorted = [...normalized].sort(compareCandidates);
  const direct = sorted.slice(0, spec.directSeats);
  const remaining = sorted.slice(spec.directSeats);

  // Count direct seats by party; break direct-seat ties by best single candidate vote & ballot order.
  const directCountByParty = new Map<string, number>();
  const bestCandidateByParty = new Map<string, PrCandidateVote>();
  for (const c of sorted) {
    const prev = bestCandidateByParty.get(c.party);
    if (prev === undefined || compareCandidates(c, prev) < 0) {
      bestCandidateByParty.set(c.party, c);
    }
  }
  for (const c of direct) {
    directCountByParty.set(c.party, (directCountByParty.get(c.party) ?? 0) + 1);
  }

  const directParties = [...directCountByParty.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    const bestA = bestCandidateByParty.get(a[0]);
    const bestB = bestCandidateByParty.get(b[0]);
    if (bestA && bestB) return compareCandidates(bestA, bestB);
    return a[0].localeCompare(b[0]);
  });

  const largestEntry = directParties[0];
  if (largestEntry === undefined) {
    return {
      ok: false,
      town: spec.town,
      reason: 'seat_count_mismatch',
      expectedSeats: spec.seats,
      allocatedCount: 0,
    };
  }

  const [largestParty, largestPartyDirectSeats] = largestEntry;
  const minorityNeeded = spec.seats - spec.directSeats;

  // Rank non-largest parties strictly by their single best candidate (not party vote sum).
  const otherParties = [...bestCandidateByParty.entries()]
    .filter(([party]) => party !== largestParty && party !== '')
    .sort((a, b) => compareCandidates(a[1], b[1]))
    .map(([party]) => party);

  const secondParty = otherParties[0] ?? null;
  const thirdParty = otherParties[1] ?? null;

  const pickedKeys = new Set<string>(direct.map((c) => `${String(c.ballotOrder)}:${c.name}`));
  const allocated: { candidate: PrCandidateVote; basis: PrAllocationBasis }[] = direct.map((c) => ({
    candidate: c,
    basis: 'direct',
  }));

  const takeFromParty = (party: string | null, maxCount: number, basis: PrAllocationBasis) => {
    if (party === null || maxCount <= 0) return 0;
    let added = 0;
    for (const c of remaining) {
      if (added >= maxCount || allocated.length >= spec.seats) break;
      const key = `${String(c.ballotOrder)}:${c.name}`;
      if (c.party !== party || pickedKeys.has(key)) continue;
      pickedKeys.add(key);
      allocated.push({ candidate: c, basis });
      added += 1;
    }
    return added;
  };

  const isTwoThirds = 3 * largestPartyDirectSeats >= 2 * spec.directSeats;
  let ruleCase: PrRuleCase;

  if (spec.town === 'Culebra' && minorityNeeded === 1) {
    ruleCase = 'culebra';
    takeFromParty(secondParty, 1, 'minority_second_party');
  } else if (otherParties.length <= 1) {
    ruleCase = 'two_party_ballot';
    takeFromParty(secondParty, minorityNeeded, 'minority_second_party');
  } else if (isTwoThirds) {
    ruleCase = 'two_thirds';
    const wantSecond = Math.min(2, minorityNeeded);
    takeFromParty(secondParty, wantSecond, 'minority_second_party');
    const wantThird = Math.min(1, spec.seats - allocated.length);
    takeFromParty(thirdParty, wantThird, 'minority_third_party');
    if (allocated.length < spec.seats) {
      takeFromParty(secondParty, spec.seats - allocated.length, 'minority_second_party');
    }
  } else {
    ruleCase = 'below_two_thirds';
    const secondAlready = secondParty !== null ? (directCountByParty.get(secondParty) ?? 0) : 0;
    const thirdAlready = thirdParty !== null ? (directCountByParty.get(thirdParty) ?? 0) : 0;
    const needSecond = Math.max(0, 2 - secondAlready);
    const needThird = Math.max(0, 1 - thirdAlready);
    takeFromParty(secondParty, needSecond, 'minority_second_party');
    takeFromParty(thirdParty, needThird, 'minority_third_party');
    for (const c of remaining) {
      if (allocated.length >= spec.seats) break;
      const key = `${String(c.ballotOrder)}:${c.name}`;
      if (pickedKeys.has(key)) continue;
      pickedKeys.add(key);
      allocated.push({ candidate: c, basis: 'minority_next_highest_vote' });
    }
  }

  // Fallback for edge cases where minority parties had fewer candidates on ballot than seats owed.
  if (allocated.length < spec.seats) {
    for (const c of remaining) {
      if (allocated.length >= spec.seats) break;
      const key = `${String(c.ballotOrder)}:${c.name}`;
      if (pickedKeys.has(key)) continue;
      pickedKeys.add(key);
      allocated.push({ candidate: c, basis: 'minority_next_highest_vote' });
    }
  }

  if (allocated.length !== spec.seats) {
    return {
      ok: false,
      town: spec.town,
      reason: 'seat_count_mismatch',
      expectedSeats: spec.seats,
      allocatedCount: allocated.length,
    };
  }

  const electedDate = opts.electedDate ?? PR_2024_ELECTION_DATE;
  const termStart = opts.termStart ?? PR_MUNICIPAL_TERM_START;
  const reportDate = opts.reportDate ?? PR_2024_REPORT_DATE;

  const winners: PrMunicipalLegislatorWinner[] = allocated.map(({ candidate, basis }) => ({
    town: spec.town,
    name: candidate.name,
    party: candidate.party,
    votes: candidate.votes,
    ballotOrder: candidate.ballotOrder,
    allocationBasis: basis,
    electedDate,
    termStart,
    reportDate,
    sitting: false,
    status: 'elected_2024_uncorroborated',
    corroboration: null,
  }));

  return {
    ok: true,
    town: spec.town,
    legalSeats: spec.seats,
    directSeats: spec.directSeats,
    largestParty,
    largestPartyDirectSeats,
    ruleCase,
    winners,
  };
}

/**
 * Enforces the corroboration guard: promotes a 2024 municipal legislator winner to `sitting: true`
 * ONLY when corroborated by a valid second proof (town budget vote page or official town page).
 */
export function applyPrMunicipalCorroboration(
  winners: readonly PrMunicipalLegislatorWinner[],
  proofs: readonly PrSecondProof[],
): readonly PrMunicipalLegislatorWinner[] {
  const proofMap = new Map<string, PrSecondProof>();
  for (const proof of proofs) {
    const safeUrl = parseSafeUrl(proof.url);
    if (safeUrl === null) continue;
    const key = `${normalizePrTownKey(proof.town)}|${
      (() => {
        const p = parseName(proof.name, 'auto');
        return nameKey(p.first, p.last);
      })() ?? proof.name.toLowerCase()
    }`;
    if (!proofMap.has(key)) {
      proofMap.set(key, { ...proof, url: safeUrl.url });
    }
  }

  return winners.map((winner) => {
    const key = `${normalizePrTownKey(winner.town)}|${
      (() => {
        const p = parseName(winner.name, 'auto');
        return nameKey(p.first, p.last);
      })() ?? winner.name.toLowerCase()
    }`;
    const proof = proofMap.get(key);
    if (proof === undefined) {
      return {
        ...winner,
        sitting: false,
        status: 'elected_2024_uncorroborated',
        corroboration: null,
      };
    }
    return {
      ...winner,
      sitting: true,
      status: 'sitting',
      corroboration: {
        kind: proof.kind,
        url: proof.url,
        verifiedOn: proof.verifiedOn,
      },
    };
  });
}

function parseIntVotes(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[,\s]/g, '');
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Parses Puerto Rico CEE `GOBERNADOR_Resumen.xml` and returns the certified Governor winner
 * (most votes, ballot-order tie-break).
 */
export function parsePrCeeGovernorXml(
  xml: string,
  sourceUrl = PR_CEE_GOVERNOR_XML_URL,
): PrGovernorWinner | null {
  const $ = load(xml, { xmlMode: true });
  const candidates: PrCandidateVote[] = [];
  let order = 0;

  $('option, candidate, Candidate, Option').each((_, el) => {
    const node = $(el);
    const name = cleanCandidateName(
      node.attr('name') ?? node.attr('label') ?? node.find('name, label, nombre').first().text(),
    );
    const party = normalizeParty(
      node.attr('party') ?? node.attr('partido') ?? node.find('party, partido').first().text(),
    );
    const votes = parseIntVotes(
      node.attr('votes') ?? node.attr('votos') ?? node.find('votes, votos, total').first().text(),
    );
    if (name === '' || votes === null) return;
    if (/^(?:write[- ]?in|nominaci[oó]n directa|otros|blank|en blanco)$/i.test(name)) return;
    order += 1;
    candidates.push({ name, party, votes, ballotOrder: order });
  });

  if (candidates.length === 0) return null;
  const [winner] = [...candidates].sort(compareCandidates);
  if (winner === undefined) return null;

  return {
    name: winner.name,
    party: winner.party,
    votes: winner.votes,
    electedDate: PR_2024_ELECTION_DATE,
    termStart: PR_GOVERNOR_TERM_START,
    reportDate: PR_2024_REPORT_DATE,
    sourceUrl,
  };
}

export type PrTownCandidates = {
  readonly town: string;
  readonly candidates: readonly PrCandidateVote[];
};

/**
 * Parses Puerto Rico CEE `LEGISLADORES_MUNICIPALES_Municipios.xml` into per-municipality
 * candidate lists preserving ballot order, ready for `allocatePrMunicipalLegislature`.
 */
export function parsePrCeeMunicipalLegislatorsXml(xml: string): readonly PrTownCandidates[] {
  const $ = load(xml, { xmlMode: true });
  const groups: PrTownCandidates[] = [];

  $('municipality, municipio, group, contest, Municipio, Group, Contest').each((_, groupEl) => {
    const g = $(groupEl);
    const rawTown = cleanCandidateName(
      g.attr('name') ??
        g.attr('municipio') ??
        g.attr('label') ??
        g.children('name, municipio, label').first().text(),
    );
    if (rawTown === '') return;
    const spec = prMunicipalitySpec(rawTown);
    const townName = spec?.town ?? rawTown;

    const candidates: PrCandidateVote[] = [];
    let order = 0;
    g.find('option, candidate, Candidate, Option').each((__, el) => {
      const node = $(el);
      const name = cleanCandidateName(
        node.attr('name') ?? node.attr('label') ?? node.find('name, label, nombre').first().text(),
      );
      const party = normalizeParty(
        node.attr('party') ?? node.attr('partido') ?? node.find('party, partido').first().text(),
      );
      const votes = parseIntVotes(
        node.attr('votes') ?? node.attr('votos') ?? node.find('votes, votos, total').first().text(),
      );
      if (name === '' || votes === null) return;
      if (/^(?:write[- ]?in|nominaci[oó]n directa|otros|blank|en blanco)$/i.test(name)) return;
      order += 1;
      candidates.push({ name, party, votes, ballotOrder: order });
    });

    if (candidates.length > 0) {
      groups.push({ town: townName, candidates });
    }
  });

  return groups;
}

const PR_CEE_DATES = [PR_2024_ELECTION_DATE] as const;
const MAX_PR_XML_BYTES = 10_000_000;

/**
 * Registered Puerto Rico State Elections Commission results source (`pr-cee-results`).
 * Emits the certified November 2024 Governor XML tally directly; municipal legislature allocations
 * require a verified second official proof (`applyPrSecondProofs`) before seating as sitting holders.
 */
export const prCeeResults: StateResultsSource = {
  id: 'pr-cee-results',
  state: 'PR',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(PR_CEE_DATES);
  },

  async fetchDate(ctx: RunContext, date: string): Promise<StoredExport | null> {
    if (date !== PR_2024_ELECTION_DATE) return null;
    return downloadExport(ctx, prCeeResults, {
      date,
      url: PR_CEE_GOVERNOR_XML_URL,
      fileName: 'pr-cee-2024-governor.xml',
      previous: null,
      maxBytes: MAX_PR_XML_BYTES,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const xml = decodeText(raw);
    const winner = parsePrCeeGovernorXml(xml);
    if (winner === null) {
      throw new ResultsFormatError('pr-cee-results', 'PR CEE Governor XML contained no candidates');
    }
    const $ = load(xml, { xmlMode: true });
    const candidates: {
      readonly name: string;
      readonly partyText: string | null;
      readonly votes: number;
      readonly writeIn: boolean;
      readonly isWinner: boolean;
    }[] = [];
    $('option, candidate, Candidate, Option').each((_, el) => {
      const node = $(el);
      const name = cleanCandidateName(
        node.attr('name') ?? node.attr('label') ?? node.find('name, label, nombre').first().text(),
      );
      const party = normalizeParty(
        node.attr('party') ?? node.attr('partido') ?? node.find('party, partido').first().text(),
      );
      const votes = parseIntVotes(
        node.attr('votes') ?? node.attr('votos') ?? node.find('votes, votos, total').first().text(),
      );
      if (name === '' || votes === null) return;
      if (/^(?:write[- ]?in|nominaci[oó]n directa|otros|blank|en blanco)$/i.test(name)) return;
      candidates.push({
        name,
        partyText: party !== '' ? party : null,
        votes,
        writeIn: false,
        isWinner: name === winner.name && votes === winner.votes,
      });
    });
    candidates.sort(
      (a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    return Promise.resolve([
      {
        contestName: 'Governor',
        jurisdictionText: 'Puerto Rico',
        districtText: null,
        partyText: null,
        electionLabel: '2024 General Election',
        magnitude: 1,
        candidates,
        writeInTotal: 0,
      },
    ]);
  },
};
