// Pennsylvania certified May 19, 2026 General Primary County Committee rosters
// (25 P.S. § 2837) across four county election offices publishing official ES&S
// Summary Results Report PDFs directly on county websites:
// 1-2. Berks County Election Services — Democratic & Republican County Committee
// 3-4. Chester County Voter Services — Democratic & Republican County Committee
// 5-6. Northampton County Elections — Democratic & Republican County Committee
// 7.   Centre County Elections — Democratic County Committee Precinct Persons
// Excludes PA State Committee contests; emits only deterministic ballot winners
// strictly outvoting cutoff ties and all write-in votes; zero personal contact fields.
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  fetchPdfPages,
  finalizePartyRead,
  parseEssSummaryLines,
  partyPersonId,
  pdfPagesToLines,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import type { CandidateTally } from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'pa-berks-democratic-committee',
  'pa-berks-republican-committee',
  'pa-chester-democratic-committee',
  'pa-chester-republican-committee',
  'pa-northampton-democratic-committee',
  'pa-northampton-republican-committee',
  'pa-centre-democratic-committee',
] as const;

const BERKS_PDF =
  'https://www.berkspa.gov/getmedia/3b6ee6f8-7498-47d9-bf3c-ab7203d0517e/Summary-Report-5-19-2026.pdf';
const CHESTER_PDF =
  'https://www.chesco.org/DocumentCenter/View/85012/CHESTER_2026-PRIMARY_OFFICIAL-SUMMARY-RESULTS';
const NORTHAMPTON_PDF =
  'https://www.norcopa.gov/corecode/uploads/document6/uploaded_pdfs/corecode/PE26%20Summary%20Results_2320.pdf';
const CENTRE_PDF = 'https://centrecountypa.gov/DocumentCenter/View/43878/Election-Summary';

const PA_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'asOf',
  'bodyPage',
] as const;

type PaParty = 'democratic' | 'republican';

function paSource(input: {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly name: string;
  readonly publisher: string;
  readonly url: string;
  readonly host: string;
  readonly termsUrl: string | null;
  readonly notes: string;
}): DirectorySource {
  return {
    key: input.key,
    state: 'PA',
    name: input.name,
    publisher: input.publisher,
    url: input.url,
    hosts: [input.host],
    form: 'pdf',
    cadence: 'weekly',
    terms: input.termsUrl
      ? { decision: 'allow', url: input.termsUrl, sentence: null, readOn: '2026-12-23' }
      : { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
    fields: [...PA_FIELDS],
    notes: input.notes,
  };
}

export const PA_BERKS_DEMOCRATIC_COMMITTEE = paSource({
  key: SOURCE_IDS[0],
  name: 'Berks County Democratic County Committee Elected May 19, 2026',
  publisher: 'Berks County Office of Election Services',
  url: BERKS_PDF,
  host: 'www.berkspa.gov',
  termsUrl: null,
  notes:
    'Official Berks County May 19, 2026 General Primary ES&S Summary Results Report PDF. Emits deterministic ballot-listed Democratic County Committeeperson winners strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
});

export const PA_BERKS_REPUBLICAN_COMMITTEE = paSource({
  key: SOURCE_IDS[1],
  name: 'Berks County Republican County Committee Elected May 19, 2026',
  publisher: 'Berks County Office of Election Services',
  url: BERKS_PDF,
  host: 'www.berkspa.gov',
  termsUrl: null,
  notes:
    'Official Berks County May 19, 2026 General Primary ES&S Summary Results Report PDF. Emits deterministic ballot-listed Republican County Committeeman, Committeewoman, and Committeeperson winners strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
});

export const PA_CHESTER_DEMOCRATIC_COMMITTEE = paSource({
  key: SOURCE_IDS[2],
  name: 'Chester County Democratic County Committee Elected May 19, 2026',
  publisher: 'Chester County Voter Services',
  url: CHESTER_PDF,
  host: 'www.chesco.org',
  termsUrl: 'https://www.chesco.org/copyright',
  notes:
    'Official Chester County May 19, 2026 General Primary ES&S Summary Results Report PDF (230 of 230 precincts reporting). Emits deterministic ballot-listed Democratic County Committee Member winners strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
});

export const PA_CHESTER_REPUBLICAN_COMMITTEE = paSource({
  key: SOURCE_IDS[3],
  name: 'Chester County Republican County Committee Elected May 19, 2026',
  publisher: 'Chester County Voter Services',
  url: CHESTER_PDF,
  host: 'www.chesco.org',
  termsUrl: 'https://www.chesco.org/copyright',
  notes:
    'Official Chester County May 19, 2026 General Primary ES&S Summary Results Report PDF (230 of 230 precincts reporting). Emits deterministic ballot-listed Republican County Committee Member winners strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
});

export const PA_NORTHAMPTON_DEMOCRATIC_COMMITTEE = paSource({
  key: SOURCE_IDS[4],
  name: 'Northampton County Democratic County Committee Elected May 19, 2026',
  publisher: 'Northampton County Elections Office',
  url: NORTHAMPTON_PDF,
  host: 'www.norcopa.gov',
  termsUrl: null,
  notes:
    'Official Northampton County May 19, 2026 General Primary ES&S Summary Results Report PDF (155 of 155 precincts reporting). Emits deterministic ballot-listed Democratic Committee Member (Male and Female division seats) winners strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
});

export const PA_NORTHAMPTON_REPUBLICAN_COMMITTEE = paSource({
  key: SOURCE_IDS[5],
  name: 'Northampton County Republican County Committee Elected May 19, 2026',
  publisher: 'Northampton County Elections Office',
  url: NORTHAMPTON_PDF,
  host: 'www.norcopa.gov',
  termsUrl: null,
  notes:
    'Official Northampton County May 19, 2026 General Primary ES&S Summary Results Report PDF (155 of 155 precincts reporting). Emits deterministic ballot-listed Republican Committee Persons winners strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
});

export const PA_CENTRE_DEMOCRATIC_COMMITTEE = paSource({
  key: SOURCE_IDS[6],
  name: 'Centre County Democratic County Committee Elected May 19, 2026',
  publisher: 'Centre County Office of Elections',
  url: CENTRE_PDF,
  host: 'centrecountypa.gov',
  termsUrl: null,
  notes:
    'Official Centre County May 19, 2026 Gubernatorial Primary ES&S Summary Results Report PDF (87 of 87 precincts reporting). Emits deterministic ballot-listed County Democratic Committee Precinct Person winners strictly outvoting cutoff ties and all write-in totals; excludes State Committee contests and carries zero personal contact fields.',
});

export const PA_PARTY_BATCH17_SOURCES: readonly DirectorySource[] = [
  PA_BERKS_DEMOCRATIC_COMMITTEE,
  PA_BERKS_REPUBLICAN_COMMITTEE,
  PA_CHESTER_DEMOCRATIC_COMMITTEE,
  PA_CHESTER_REPUBLICAN_COMMITTEE,
  PA_NORTHAMPTON_DEMOCRATIC_COMMITTEE,
  PA_NORTHAMPTON_REPUBLICAN_COMMITTEE,
  PA_CENTRE_DEMOCRATIC_COMMITTEE,
] as const;

export function paPartyBatch17Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-06-01' && day < '2030-06-01';
}

type PaCountySpec = {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly publisher: string;
  readonly url: string;
  readonly party: PaParty;
  readonly extractSeat: (contestTitle: string) => string | null;
};

const BERKS_DEM_SPEC: PaCountySpec = {
  key: SOURCE_IDS[0],
  county: 'Berks',
  publisher: 'Berks County Office of Election Services',
  url: BERKS_PDF,
  party: 'democratic',
  extractSeat: (title) => {
    if (/\bSTATE COMMITTEE\b/iu.test(title)) return null;
    const m = /^DEM\s+County\s+Committee(?:person|man|woman)\s+(.+)$/iu.exec(title);
    return m?.[1] ? titleCasePlace(words(m[1])) : null;
  },
};

const BERKS_REP_SPEC: PaCountySpec = {
  key: SOURCE_IDS[1],
  county: 'Berks',
  publisher: 'Berks County Office of Election Services',
  url: BERKS_PDF,
  party: 'republican',
  extractSeat: (title) => {
    if (/\bSTATE COMMITTEE\b/iu.test(title)) return null;
    const m = /^REP\s+County\s+Committee(?:person|man|woman)\s+(.+)$/iu.exec(title);
    return m?.[1] ? titleCasePlace(words(m[1])) : null;
  },
};

const CHESTER_DEM_SPEC: PaCountySpec = {
  key: SOURCE_IDS[2],
  county: 'Chester',
  publisher: 'Chester County Voter Services',
  url: CHESTER_PDF,
  party: 'democratic',
  extractSeat: (title) => {
    if (/\bSTATE COMMITTEE\b/iu.test(title)) return null;
    const m = /^DEM\s+Democratic\s+County\s+Committee\s+Member\s+(.+)$/iu.exec(title);
    return m?.[1] ? titleCasePlace(words(m[1])) : null;
  },
};

const CHESTER_REP_SPEC: PaCountySpec = {
  key: SOURCE_IDS[3],
  county: 'Chester',
  publisher: 'Chester County Voter Services',
  url: CHESTER_PDF,
  party: 'republican',
  extractSeat: (title) => {
    if (/\bSTATE COMMITTEE\b/iu.test(title)) return null;
    const m = /^REP\s+Republican\s+County\s+Committee\s+Member\s+(.+)$/iu.exec(title);
    return m?.[1] ? titleCasePlace(words(m[1])) : null;
  },
};

const NORTHAMPTON_DEM_SPEC: PaCountySpec = {
  key: SOURCE_IDS[4],
  county: 'Northampton',
  publisher: 'Northampton County Elections Office',
  url: NORTHAMPTON_PDF,
  party: 'democratic',
  extractSeat: (title) => {
    if (/\bSTATE COMMITTEE\b/iu.test(title)) return null;
    const m = /^DEM\s+DEMOCRATIC\s+COMMITTEE\s+MEMBER\s*-\s*(?:MALE|FEMALE)\s+(.+)$/iu.exec(title);
    if (!m?.[1]) return null;
    const strippedCode = m[1].replace(/^\d{5,8}-\d+\s+/u, '');
    return titleCasePlace(words(strippedCode));
  },
};

const NORTHAMPTON_REP_SPEC: PaCountySpec = {
  key: SOURCE_IDS[5],
  county: 'Northampton',
  publisher: 'Northampton County Elections Office',
  url: NORTHAMPTON_PDF,
  party: 'republican',
  extractSeat: (title) => {
    if (/\bSTATE COMMITTEE\b/iu.test(title)) return null;
    const m = /^REP\s+REPUBLICAN\s+COMMITTEE\s+PERSONS?\s+(.+)$/iu.exec(title);
    if (!m?.[1]) return null;
    const strippedCode = m[1].replace(/^\d{5,8}-\d+\s+/u, '');
    return titleCasePlace(words(strippedCode));
  },
};

const CENTRE_DEM_SPEC: PaCountySpec = {
  key: SOURCE_IDS[6],
  county: 'Centre',
  publisher: 'Centre County Office of Elections',
  url: CENTRE_PDF,
  party: 'democratic',
  extractSeat: (title) => {
    if (/\bSTATE COMMITTEE\b/iu.test(title)) return null;
    const m = /^DEM\s+COUNTY\s+DEMOCRATIC\s+COMMITTEE\s+PRECINCT\s+PERSON\s+(.+)$/iu.exec(title);
    return m?.[1] ? titleCasePlace(words(m[1])) : null;
  },
};

function parsePaEssLines(spec: PaCountySpec, lines: readonly string[], day: string): DirectoryRead {
  const invalid = { kind: 'format', directory: spec.key, url: spec.url } as const;
  if (!paPartyBatch17Period(day)) return invalid;
  if (!lines.some((l) => /May 19, 2026/iu.test(l))) return invalid;

  const parsed = parseEssSummaryLines(lines);
  if (!parsed.official) return invalid;

  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const contest of parsed.contests) {
    const seat = spec.extractSeat(contest.title);
    if (!seat) continue;
    const tallies: CandidateTally[] = [];
    for (const ch of contest.candidates) {
      const holder = cleanPartyHolder(ch.name);
      if (!holder) continue;
      tallies.push({ holder, votes: ch.totalVotes, rawName: ch.name });
    }
    const picked = pickDeterministicWinners(tallies, contest.voteFor, contest.writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ seat, rawTitle: contest.title, winner: w });
    }
  }

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const item of winners) {
    const pid = partyPersonId(item.winner.holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
  }

  const partyLabel = spec.party === 'democratic' ? 'Democratic' : 'Republican';
  const candidates: DirectoryRow[] = [];
  for (const item of winners) {
    if (duplicatePeople.has(partyPersonId(item.winner.holder))) continue;
    const row = directoryRow({
      directory: spec.key,
      unit: {
        state: 'PA',
        kind: null,
        name: `${spec.county} County ${partyLabel} Party`,
        county: `${spec.county} County`,
      },
      officeTitle: `County Committee Member, Precinct ${item.seat}`,
      bodyName: `${spec.county} County ${partyLabel} Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: spec.party,
      selection: 'elected',
      bodyPage: spec.url,
      sourceUrl: spec.url,
      quote: [spec.publisher, item.rawTitle, item.winner.holder.full].join(PARTY_SEP),
      readOn: day,
      asOf: parsed.asOf ?? '2026-05-19',
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(spec.key, spec.url, candidates, vacant);
}

export const parsePaBerksDemocraticLines = (lines: readonly string[], day: string) =>
  parsePaEssLines(BERKS_DEM_SPEC, lines, day);
export const parsePaBerksRepublicanLines = (lines: readonly string[], day: string) =>
  parsePaEssLines(BERKS_REP_SPEC, lines, day);
export const parsePaChesterDemocraticLines = (lines: readonly string[], day: string) =>
  parsePaEssLines(CHESTER_DEM_SPEC, lines, day);
export const parsePaChesterRepublicanLines = (lines: readonly string[], day: string) =>
  parsePaEssLines(CHESTER_REP_SPEC, lines, day);
export const parsePaNorthamptonDemocraticLines = (lines: readonly string[], day: string) =>
  parsePaEssLines(NORTHAMPTON_DEM_SPEC, lines, day);
export const parsePaNorthamptonRepublicanLines = (lines: readonly string[], day: string) =>
  parsePaEssLines(NORTHAMPTON_REP_SPEC, lines, day);
export const parsePaCentreDemocraticLines = (lines: readonly string[], day: string) =>
  parsePaEssLines(CENTRE_DEM_SPEC, lines, day);

async function readPaSpec(ctx: RunContext, spec: PaCountySpec): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, spec.key, 'PA', spec.url);
  if (!fetched.ok) return fetched.read;
  return parsePaEssLines(spec, pdfPagesToLines(fetched.pages), ctx.today);
}

export const readPaBerksDemocraticCommittee = (ctx: RunContext) => readPaSpec(ctx, BERKS_DEM_SPEC);
export const readPaBerksRepublicanCommittee = (ctx: RunContext) => readPaSpec(ctx, BERKS_REP_SPEC);
export const readPaChesterDemocraticCommittee = (ctx: RunContext) =>
  readPaSpec(ctx, CHESTER_DEM_SPEC);
export const readPaChesterRepublicanCommittee = (ctx: RunContext) =>
  readPaSpec(ctx, CHESTER_REP_SPEC);
export const readPaNorthamptonDemocraticCommittee = (ctx: RunContext) =>
  readPaSpec(ctx, NORTHAMPTON_DEM_SPEC);
export const readPaNorthamptonRepublicanCommittee = (ctx: RunContext) =>
  readPaSpec(ctx, NORTHAMPTON_REP_SPEC);
export const readPaCentreDemocraticCommittee = (ctx: RunContext) =>
  readPaSpec(ctx, CENTRE_DEM_SPEC);
