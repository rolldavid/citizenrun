// Certified 2026 county primary party-office rosters and official county clerk
// sitting party committee PDFs across Oregon, Wyoming, and Illinois:
// 1-2. Benton County, OR — May 19, 2026 Primary Democratic & Republican PCP Official PDFs
// 3-4. Polk County, OR — Official OCVR DP-012 Democratic & Republican Sitting PCP PDFs
// 5.   Umatilla County, OR — Official OCVR DP-012 Republican Sitting PCP PDF
// 6-7. Tillamook County, OR — Official OCVR DP-012 Democratic & Republican Sitting PCP PDFs
// 8.   Park County, WY — August 18, 2026 Primary Official Precinct Committee Summary PDF
// 9-10. Montgomery County, IL — Official 2026 Democratic & Republican Precinct Committeeperson PDFs
// For OCVR DP-012 and Illinois clerk roster PDFs, reads ONLY precinct, member name, status,
// and selection columns by x-coordinate; drops Voter ID, street/mailing address, city,
// state, ZIP, phone, and email columns at parse time before constructing any row or quote.
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  fetchPdfPages,
  finalizePartyRead,
  parseUsDate,
  partyPersonId,
  pdfPagesToLines,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import type { CandidateTally } from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'or-benton-democratic-pcp',
  'or-benton-republican-pcp',
  'or-polk-democratic-pcp',
  'or-polk-republican-pcp',
  'or-umatilla-republican-pcp',
  'or-tillamook-democratic-pcp',
  'or-tillamook-republican-pcp',
  'wy-park-precinct-committee',
  'il-montgomery-democratic-committeepersons',
  'il-montgomery-republican-committeepersons',
] as const;

const OR_BENTON_DEM_PDF =
  'https://re.bentoncountyor.gov/wp-content/uploads/2026/06/2026May19-PCP-Dem-Results.pdf';
const OR_BENTON_REP_PDF =
  'https://re.bentoncountyor.gov/wp-content/uploads/2026/06/2026May19-PCP-Rep-Results.pdf';
const OR_POLK_DEM_PDF =
  'https://www.polkcountyor.gov/DocumentCenter/View/6956/Democrat-PCP-List-9-30-26';
const OR_POLK_REP_PDF =
  'https://www.polkcountyor.gov/DocumentCenter/View/6958/Republican-PCP-List-9-30-26';
const OR_UMATILLA_REP_PDF =
  'https://www.co.umatilla.or.us/fileadmin/user_upload/Elections/2026_DP012_Republican.pdf';
const OR_TILLAMOOK_DEM_PDF =
  'https://www.tillamookcounty.gov/DocumentCenter/View/16845/DP12-DEM-11102026';
const OR_TILLAMOOK_REP_PDF =
  'https://www.tillamookcounty.gov/DocumentCenter/View/16844/DP12-REP-11102026';
const WY_PARK_PDF =
  'https://parkcounty-wy.gov/wp-content/uploads/2026/08/2026-Primary-Official-Results-Summary.pdf';
const IL_MONTGOMERY_DEM_PDF =
  'https://montgomerycountyil.gov/wp-content/uploads/MontgomeryCountyDem082026.pdf';
const IL_MONTGOMERY_REP_PDF =
  'https://montgomerycountyil.gov/wp-content/uploads/REPUBLICANPRECINCTCOMM05012026.pdf';

const FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'asOf',
  'bodyPage',
] as const;

type PartyCode = 'democratic' | 'republican';

function makeSource(input: {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly state: 'OR' | 'WY' | 'IL';
  readonly name: string;
  readonly publisher: string;
  readonly url: string;
  readonly host: string;
  readonly termsUrl: string | null;
  readonly notes: string;
}): DirectorySource {
  return {
    key: input.key,
    state: input.state,
    name: input.name,
    publisher: input.publisher,
    url: input.url,
    hosts: [input.host],
    form: 'pdf',
    cadence: 'weekly',
    terms: input.termsUrl
      ? { decision: 'allow', url: input.termsUrl, sentence: null, readOn: '2026-12-23' }
      : { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
    fields: [...FIELDS],
    notes: input.notes,
  };
}

export const OR_BENTON_DEMOCRATIC_PCP = makeSource({
  key: SOURCE_IDS[0],
  state: 'OR',
  name: 'Benton County Democratic Precinct Committee Persons Elected May 19, 2026',
  publisher: 'Benton County Records and Elections',
  url: OR_BENTON_DEM_PDF,
  host: 're.bentoncountyor.gov',
  termsUrl: 'https://re.bentoncountyor.gov/website-disclaimer',
  notes:
    'Official Benton County May 19, 2026 Primary Democratic Precinct Committeeperson Summary PDF (OFFICIAL RESULTS). Emits deterministic ballot winners strictly outvoting cutoff ties and all write-in totals; zero personal contact fields.',
});

export const OR_BENTON_REPUBLICAN_PCP = makeSource({
  key: SOURCE_IDS[1],
  state: 'OR',
  name: 'Benton County Republican Precinct Committee Persons Elected May 19, 2026',
  publisher: 'Benton County Records and Elections',
  url: OR_BENTON_REP_PDF,
  host: 're.bentoncountyor.gov',
  termsUrl: 'https://re.bentoncountyor.gov/website-disclaimer',
  notes:
    'Official Benton County May 19, 2026 Primary Republican Precinct Committeeperson Summary PDF (OFFICIAL RESULTS). Emits deterministic ballot winners strictly outvoting cutoff ties and all write-in totals; zero personal contact fields.',
});

export const OR_POLK_DEMOCRATIC_PCP = makeSource({
  key: SOURCE_IDS[2],
  state: 'OR',
  name: 'Polk County Official Democratic Precinct Committee Persons Roster (2026)',
  publisher: 'Polk County Clerk',
  url: OR_POLK_DEM_PDF,
  host: 'www.polkcountyor.gov',
  termsUrl: 'https://www.polkcountyor.gov/copyright',
  notes:
    'Official Polk County Clerk OCVR Report DP-012 active Democratic Precinct Committee Person roster. Reads only precinct, name, status, and assignment by x-coordinate; drops Voter ID, mailing/residential address, and phone columns at parse time.',
});

export const OR_POLK_REPUBLICAN_PCP = makeSource({
  key: SOURCE_IDS[3],
  state: 'OR',
  name: 'Polk County Official Republican Precinct Committee Persons Roster (2026)',
  publisher: 'Polk County Clerk',
  url: OR_POLK_REP_PDF,
  host: 'www.polkcountyor.gov',
  termsUrl: 'https://www.polkcountyor.gov/copyright',
  notes:
    'Official Polk County Clerk OCVR Report DP-012 active Republican Precinct Committee Person roster. Reads only precinct, name, status, and assignment by x-coordinate; drops Voter ID, mailing/residential address, and phone columns at parse time.',
});

export const OR_UMATILLA_REPUBLICAN_PCP = makeSource({
  key: SOURCE_IDS[4],
  state: 'OR',
  name: 'Umatilla County Official Republican Precinct Committee Persons Roster (2026)',
  publisher: 'Umatilla County Elections',
  url: OR_UMATILLA_REP_PDF,
  host: 'www.co.umatilla.or.us',
  termsUrl: null,
  notes:
    'Official Umatilla County Elections OCVR Report DP-012 active Republican Precinct Committee Person roster. Reads only precinct, name, status, and assignment by x-coordinate; drops Voter ID, mailing/residential address, and phone columns at parse time.',
});

export const OR_TILLAMOOK_DEMOCRATIC_PCP = makeSource({
  key: SOURCE_IDS[5],
  state: 'OR',
  name: 'Tillamook County Official Democratic Precinct Committee Persons Roster (2026)',
  publisher: 'Tillamook County Clerk',
  url: OR_TILLAMOOK_DEM_PDF,
  host: 'www.tillamookcounty.gov',
  termsUrl: null,
  notes:
    'Official Tillamook County Clerk OCVR Report DP-012 active Democratic Precinct Committee Person roster. Reads only precinct, name, status, and assignment by x-coordinate; drops Voter ID, mailing/residential address, and phone columns at parse time.',
});

export const OR_TILLAMOOK_REPUBLICAN_PCP = makeSource({
  key: SOURCE_IDS[6],
  state: 'OR',
  name: 'Tillamook County Official Republican Precinct Committee Persons Roster (2026)',
  publisher: 'Tillamook County Clerk',
  url: OR_TILLAMOOK_REP_PDF,
  host: 'www.tillamookcounty.gov',
  termsUrl: null,
  notes:
    'Official Tillamook County Clerk OCVR Report DP-012 active Republican Precinct Committee Person roster. Reads only precinct, name, status, and assignment by x-coordinate; drops Voter ID, mailing/residential address, and phone columns at parse time.',
});

export const WY_PARK_PRECINCT_COMMITTEE = makeSource({
  key: SOURCE_IDS[7],
  state: 'WY',
  name: 'Park County Democratic and Republican Precinct Committee Elected August 18, 2026',
  publisher: 'Park County Clerk',
  url: WY_PARK_PDF,
  host: 'parkcounty-wy.gov',
  termsUrl: null,
  notes:
    'Official Park County Clerk August 18, 2026 Primary Election Summary PDF (OFFICIAL RESULTS, 22 of 22 precincts). Emits deterministic ballot-listed Democratic and Republican Precinct Committeeman and Committeewoman winners strictly outvoting cutoff ties and all write-in totals; zero personal contact fields.',
});

export const IL_MONTGOMERY_DEMOCRATIC_COMMITTEEPERSONS = makeSource({
  key: SOURCE_IDS[8],
  state: 'IL',
  name: 'Montgomery County Official Democratic Precinct Committeepersons Roster (2026)',
  publisher: 'Montgomery County Clerk and Recorder',
  url: IL_MONTGOMERY_DEM_PDF,
  host: 'montgomerycountyil.gov',
  termsUrl: null,
  notes:
    'Official Montgomery County Clerk sitting Democratic Precinct Committeepersons PDF (August 2026). Reads only Precinct and Name columns by x-coordinate; drops Address, City, State, Zip, Phone, and email columns at parse time and skips vacant precincts.',
});

export const IL_MONTGOMERY_REPUBLICAN_COMMITTEEPERSONS = makeSource({
  key: SOURCE_IDS[9],
  state: 'IL',
  name: 'Montgomery County Official Republican Precinct Committeepersons Roster (2026)',
  publisher: 'Montgomery County Clerk and Recorder',
  url: IL_MONTGOMERY_REP_PDF,
  host: 'montgomerycountyil.gov',
  termsUrl: null,
  notes:
    'Official Montgomery County Clerk sitting Republican Precinct Committeepersons PDF (May 2026). Reads only Precinct and Name columns by x-coordinate; drops Address, City, State, Zip, Phone, and email columns at parse time and skips vacant precincts.',
});

export const COUNTY_PRIMARY_PARTY_BATCH21_SOURCES: readonly DirectorySource[] = [
  OR_BENTON_DEMOCRATIC_PCP,
  OR_BENTON_REPUBLICAN_PCP,
  OR_POLK_DEMOCRATIC_PCP,
  OR_POLK_REPUBLICAN_PCP,
  OR_UMATILLA_REPUBLICAN_PCP,
  OR_TILLAMOOK_DEMOCRATIC_PCP,
  OR_TILLAMOOK_REPUBLICAN_PCP,
  WY_PARK_PRECINCT_COMMITTEE,
  IL_MONTGOMERY_DEMOCRATIC_COMMITTEEPERSONS,
  IL_MONTGOMERY_REPUBLICAN_COMMITTEEPERSONS,
] as const;

export function orPartyBatch21Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-06-01' && day < '2028-07-01';
}

export function wyPartyBatch21Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-20' && day < '2028-09-01';
}

export function ilPartyBatch21Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-04-01' && day < '2028-05-01';
}

function parseIntCount(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

// --- 1. Benton County OR May 19, 2026 Primary Official PCP Summary PDFs ------------------------------

const BENTON_SKIP =
  /^(?:Democrat Precinct|Republican Precinct|Benton County|May 19, 2026|OFFICIAL RESULTS|UNOFFICIAL|TOTAL\b|No Candidate Filed|Write-In\b|Not Assigned|Overvotes|Undervotes|Contest Totals|Total Votes|DEM PCP|REP PCP|Page \d+ of \d+)/iu;

export function parseOrBentonPcpLines(
  lines: readonly string[],
  party: PartyCode,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const url = party === 'democratic' ? OR_BENTON_DEM_PDF : OR_BENTON_REP_PDF;
  const invalid = { kind: 'format', directory: key, url } as const;
  if (!orPartyBatch21Period(day)) return invalid;
  if (
    !lines.some((l) => /\bOFFICIAL RESULTS\b/iu.test(l)) ||
    lines.some((l) => /\bUNOFFICIAL\b/iu.test(l))
  ) {
    return invalid;
  }
  if (!lines.some((l) => /May 19, 2026/iu.test(l))) return invalid;

  let asOf = '2026-05-19';
  for (const l of lines) {
    if (/(?:DEM|REP)\s+PCP\s*-/iu.test(l)) {
      const d = parseUsDate(l);
      if (d) {
        asOf = d;
        break;
      }
    }
  }

  const titleRe =
    party === 'democratic'
      ? /^DEM\s+Precinct\s+Committee\s+Person\s*-\s*Democrat\s+(.+)$/iu
      : /^REP\s+Precinct\s+Committee\s+Person\s*-\s*Republican\s+(.+)$/iu;

  const winners: {
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (let i = 1; i < lines.length; i++) {
    const vf = /^Vote For\s+(\d+)$/iu.exec(lines[i] ?? '');
    if (!vf?.[1]) continue;
    const title = words(lines[i - 1] ?? '');
    const m = titleRe.exec(title);
    if (!m?.[1]) continue;
    const seat = titleCasePlace(words(m[1]));
    const voteFor = Number(vf[1]);

    const tallies: CandidateTally[] = [];
    let writeInTotals = 0;
    let writeInSubSum = 0;
    let j = i + 1;

    while (j < lines.length) {
      const next = lines[j] ?? '';
      if (j + 1 < lines.length && /^Vote For\s+\d+$/iu.test(lines[j + 1] ?? '')) break;
      if (/^Vote For\s+\d+$/iu.test(next)) break;
      if (BENTON_SKIP.test(next)) {
        const wm = /^Write-In Totals\s+(\d[\d,]*)$/iu.exec(next);
        if (wm?.[1]) writeInTotals = Math.max(writeInTotals, parseIntCount(wm[1]));
        const ws = /^(?:Write-In\s*:|Not Assigned)\s+.*?(\d[\d,]*)$/iu.exec(next);
        if (ws?.[1]) writeInSubSum += parseIntCount(ws[1]);
        j++;
        continue;
      }
      const cm = /^(.+?)\s+(\d[\d,]*)$/u.exec(next);
      if (cm?.[1] && cm[2]) {
        const label = words(cm[1]);
        const votes = parseIntCount(cm[2]);
        if (!BENTON_SKIP.test(label)) {
          const holder = cleanPartyHolder(label);
          if (holder) tallies.push({ holder, votes, rawName: label });
        }
      }
      j++;
    }

    const picked = pickDeterministicWinners(
      tallies,
      voteFor,
      Math.max(writeInTotals, writeInSubSum),
    );
    if (!picked.length) {
      vacant++;
    } else {
      for (const w of picked) winners.push({ seat, rawTitle: title, winner: w });
    }
    i = Math.max(i, j - 1);
  }

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of winners) {
    const pid = partyPersonId(item.winner.holder);
    if (seen.has(pid)) duplicates.add(pid);
    seen.add(pid);
  }

  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const candidates: DirectoryRow[] = [];
  for (const item of winners) {
    if (duplicates.has(partyPersonId(item.winner.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'OR',
        kind: null,
        name: `Benton County ${partyLabel} Party`,
        county: 'Benton County',
      },
      officeTitle: `Precinct Committee Person, Precinct ${item.seat}`,
      bodyName: `Benton County ${partyLabel} Central Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party,
      selection: 'elected',
      bodyPage: url,
      sourceUrl: url,
      quote: ['Benton County Records and Elections', item.rawTitle, item.winner.holder.full].join(
        PARTY_SEP,
      ),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, url, candidates, vacant);
}

// --- 2. Oregon OCVR Report DP-012 Active Sitting PCP PDFs (Polk, Umatilla, Tillamook) ----------------

type OcvrSpec = {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly publisher: string;
  readonly url: string;
  readonly party: PartyCode;
};

const OCVR_SPECS: Readonly<Record<string, OcvrSpec>> = {
  [SOURCE_IDS[2]]: {
    key: SOURCE_IDS[2],
    county: 'Polk',
    publisher: 'Polk County Clerk',
    url: OR_POLK_DEM_PDF,
    party: 'democratic',
  },
  [SOURCE_IDS[3]]: {
    key: SOURCE_IDS[3],
    county: 'Polk',
    publisher: 'Polk County Clerk',
    url: OR_POLK_REP_PDF,
    party: 'republican',
  },
  [SOURCE_IDS[4]]: {
    key: SOURCE_IDS[4],
    county: 'Umatilla',
    publisher: 'Umatilla County Elections',
    url: OR_UMATILLA_REP_PDF,
    party: 'republican',
  },
  [SOURCE_IDS[5]]: {
    key: SOURCE_IDS[5],
    county: 'Tillamook',
    publisher: 'Tillamook County Clerk',
    url: OR_TILLAMOOK_DEM_PDF,
    party: 'democratic',
  },
  [SOURCE_IDS[6]]: {
    key: SOURCE_IDS[6],
    county: 'Tillamook',
    publisher: 'Tillamook County Clerk',
    url: OR_TILLAMOOK_REP_PDF,
    party: 'republican',
  },
};

type OcvrColumns = {
  readonly nameMin: number;
  readonly addrMin: number;
  readonly statusMin: number;
  readonly statusMax: number;
  readonly assignMin: number;
};

function detectOcvrColumns(page: readonly PdfItem[]): OcvrColumns | null {
  const findX = (re: RegExp): number | null => {
    const hit = page.find((it) => re.test(words(it.str)));
    return hit ? hit.x : null;
  };
  const xName = findX(/^Name$/iu);
  const xMailing = findX(/^Mailing Address$/iu);
  const xStatus = findX(/^Status$/iu);
  const xPhone = findX(/^Phone$/iu);
  const xAssign = findX(/^Assignment$/iu);
  if (xName === null || xMailing === null || xStatus === null || xAssign === null) return null;
  return {
    nameMin: xName - 6,
    addrMin: xMailing - 6,
    statusMin: xStatus - 6,
    statusMax: xPhone !== null ? xPhone - 6 : xAssign - 6,
    assignMin: xAssign - 6,
  };
}

function flipLastFirst(raw: string): string {
  const cleaned = words(raw);
  const m = /^([^,]+),\s*(.+)$/u.exec(cleaned);
  if (!m?.[1] || !m[2]) return cleaned;
  return words(`${m[2]} ${m[1]}`);
}

/**
 * Parses Oregon Centralized Voter Registration (OCVR) Report No. DP-012 Precinct
 * Committee Person PDFs by strict x-coordinate columns. Reads ONLY precinct heading,
 * Name column, Status column (must be Active `A`), and Assignment column (Elected vs
 * Appointed); drops Voter ID, Mailing Address, Residential Address, and Phone at parse time.
 */
export function parseOrOcvrDp012Pages(
  specKey: (typeof SOURCE_IDS)[2 | 3 | 4 | 5 | 6],
  pages: readonly (readonly PdfItem[])[],
  day: string,
): DirectoryRead {
  const spec = OCVR_SPECS[specKey];
  if (!spec) return { kind: 'format', directory: specKey, url: '' };
  const invalid = { kind: 'format', directory: spec.key, url: spec.url } as const;
  if (!orPartyBatch21Period(day) || !pages.length) return invalid;

  const firstText = words((pages[0] ?? []).map((it) => it.str).join(' '));
  if (!/Precinct Committee Person Report/iu.test(firstText) || !/DP-012/iu.test(firstText)) {
    return invalid;
  }

  const expectedParty = spec.party === 'democratic' ? /\bDemocrat(?:ic)?\b/iu : /\bRepublican\b/iu;
  if (!expectedParty.test(firstText)) return invalid;

  const asOf = parseUsDate(firstText) ?? '2026-06-01';
  let cols = detectOcvrColumns(pages[0] ?? []);
  if (!cols) return invalid;

  type OcvrRecord = {
    readonly seat: string;
    readonly holder: NonNullable<ReturnType<typeof cleanPartyHolder>>;
    readonly selection: 'elected' | 'appointed';
  };

  const records: OcvrRecord[] = [];
  let vacant = 0;
  let currentPrecinct = '';

  for (const pg of pages) {
    const pgCols = detectOcvrColumns(pg);
    if (pgCols) cols = pgCols;
    const activeCols = cols;

    const byY = new Map<number, PdfItem[]>();
    for (const it of pg) {
      const yk = Math.round(it.y / 3) * 3;
      const bucket = byY.get(yk);
      if (bucket) bucket.push(it);
      else byY.set(yk, [it]);
    }

    for (const yk of [...byY.keys()].sort((a, b) => b - a)) {
      const rowItems = (byY.get(yk) ?? []).sort((a, b) => a.x - b.x);
      const rowText = words(rowItems.map((it) => it.str).join(' '));

      const pctM = /^Precinct\s*:\s*(.+)$/iu.exec(rowText);
      if (pctM?.[1]) {
        currentPrecinct = titleCasePlace(words(pctM[1]));
        continue;
      }
      const vacM = /Total Vacancies:\s*(\d+)/iu.exec(rowText);
      if (vacM?.[1]) {
        vacant += Number(vacM[1]);
        continue;
      }
      if (!currentPrecinct) continue;

      // Data rows have a numeric Voter ID to the left of Name (we do NOT store Voter ID),
      // a Name strictly in [nameMin, addrMin), an Active status `A` in [statusMin, statusMax),
      // and an Assignment word (`Elected` or `Appointed`) in [assignMin, Infinity).
      const hasVoterIdAnchor = rowItems.some(
        (it) => it.x < activeCols.nameMin && /^\d{5,12}$/u.test(words(it.str)),
      );
      if (!hasVoterIdAnchor) continue;

      const nameRaw = words(
        rowItems
          .filter((it) => it.x >= activeCols.nameMin && it.x < activeCols.addrMin)
          .map((it) => it.str)
          .join(' '),
      );
      const statusRaw = words(
        rowItems
          .filter((it) => it.x >= activeCols.statusMin && it.x < activeCols.statusMax)
          .map((it) => it.str)
          .join(' '),
      );
      const assignRaw = words(
        rowItems
          .filter((it) => it.x >= activeCols.assignMin)
          .map((it) => it.str)
          .join(' '),
      );

      if (!/^A$/iu.test(statusRaw)) continue;
      if (!nameRaw) continue;

      const holder = cleanPartyHolder(flipLastFirst(nameRaw));
      if (!holder) continue;

      const selection: 'elected' | 'appointed' = /appoint/iu.test(assignRaw)
        ? 'appointed'
        : 'elected';
      records.push({ seat: currentPrecinct, holder, selection });
    }
  }

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const rec of records) {
    const pid = partyPersonId(rec.holder);
    if (seen.has(pid)) duplicates.add(pid);
    seen.add(pid);
  }

  const partyLabel = spec.party === 'democratic' ? 'Democratic' : 'Republican';
  const candidates: DirectoryRow[] = [];
  for (const rec of records) {
    if (duplicates.has(partyPersonId(rec.holder))) continue;
    const row = directoryRow({
      directory: spec.key,
      unit: {
        state: 'OR',
        kind: null,
        name: `${spec.county} County ${partyLabel} Party`,
        county: `${spec.county} County`,
      },
      officeTitle: `Precinct Committee Person, Precinct ${rec.seat}`,
      bodyName: `${spec.county} County ${partyLabel} Central Committee`,
      seat: rec.seat,
      holder: rec.holder,
      party: spec.party,
      selection: rec.selection,
      bodyPage: spec.url,
      sourceUrl: spec.url,
      quote: [spec.publisher, `Precinct ${rec.seat}`, rec.holder.full, rec.selection].join(
        PARTY_SEP,
      ),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(spec.key, spec.url, candidates, vacant);
}

// --- 3. Park County WY August 18, 2026 Primary Official Precinct Committee Summary PDF ---------------

const WY_SKIP =
  /^(?:OFFICIAL RESULTS|Park County|PRIMARY ELECTION|Election Summary|County-Election Summary|August 18, 2026|Statistics|TOTAL\b|Precincts\b|Ballots Cast|Registered Voters|Voter Turnout|Overvotes|Undervotes|Contest Totals|Total Votes|Page \d+ of \d+|No Candidate)/iu;

export function parseWyParkLines(lines: readonly string[], day: string): DirectoryRead {
  const key = SOURCE_IDS[7];
  const invalid = { kind: 'format', directory: key, url: WY_PARK_PDF } as const;
  if (!wyPartyBatch21Period(day)) return invalid;
  if (
    !lines.some((l) => /\bOFFICIAL RESULTS\b/iu.test(l)) ||
    lines.some((l) => /\bUNOFFICIAL\b/iu.test(l))
  ) {
    return invalid;
  }
  if (!lines.some((l) => /August 18, 2026/iu.test(l))) return invalid;

  let asOf = '2026-08-18';
  for (const l of lines) {
    if (/Election Summary\s*-/iu.test(l)) {
      const d = parseUsDate(l);
      if (d) {
        asOf = d;
        break;
      }
    }
  }

  const winners: {
    readonly party: PartyCode;
    readonly role: string;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (let i = 1; i < lines.length; i++) {
    const vf = /^Vote For\s+(\d+)$/iu.exec(lines[i] ?? '');
    if (!vf?.[1]) continue;
    const title = words(lines[i - 1] ?? '');
    const m =
      /^(DEM|REP)\s+PRECINCT\s+(COMMITTEEMAN|COMMITTEEWOMAN|COMMITTEEPERSON)\s+(.+)$/iu.exec(title);
    if (!m?.[1] || !m[2] || !m[3]) continue;

    const party: PartyCode = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
    const role = titleCasePlace(m[2]);
    const seat = titleCasePlace(words(m[3].replace(/^PCT\.?\s+/iu, '')));
    const voteFor = Number(vf[1]);

    const tallies: CandidateTally[] = [];
    let writeInTotals = 0;
    let writeInSubSum = 0;
    let j = i + 1;

    while (j < lines.length) {
      const next = lines[j] ?? '';
      if (j + 1 < lines.length && /^Vote For\s+\d+$/iu.test(lines[j + 1] ?? '')) break;
      if (/^Vote For\s+\d+$/iu.test(next)) break;
      if (WY_SKIP.test(next)) {
        j++;
        continue;
      }
      const cm = /^(.+?)\s+(\d[\d,]*)(?:\s+\d[\d,.]*%?){1,4}$/u.exec(next);
      if (cm?.[1] && cm[2]) {
        const label = words(cm[1]);
        const votes = parseIntCount(cm[2]);
        if (/^Write-In Totals$/iu.test(label)) {
          writeInTotals = Math.max(writeInTotals, votes);
        } else if (/^Write-In\s*:/iu.test(label) || /^Not Assigned$/iu.test(label)) {
          writeInSubSum += votes;
        } else if (!WY_SKIP.test(label)) {
          const holder = cleanPartyHolder(label);
          if (holder) tallies.push({ holder, votes, rawName: label });
        }
      }
      j++;
    }

    const picked = pickDeterministicWinners(
      tallies,
      voteFor,
      Math.max(writeInTotals, writeInSubSum),
    );
    if (!picked.length) {
      vacant++;
    } else {
      for (const w of picked) {
        winners.push({ party, role, seat, rawTitle: title, winner: w });
      }
    }
    i = Math.max(i, j - 1);
  }

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of winners) {
    const pid = `${item.party}|${partyPersonId(item.winner.holder)}`;
    if (seen.has(pid)) duplicates.add(pid);
    seen.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of winners) {
    const pid = `${item.party}|${partyPersonId(item.winner.holder)}`;
    if (duplicates.has(pid)) continue;
    const partyLabel = item.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'WY',
        kind: null,
        name: `Park County ${partyLabel} Party`,
        county: 'Park County',
      },
      officeTitle: `Precinct ${item.role}, Precinct ${item.seat}`,
      bodyName: `Park County ${partyLabel} Central Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: item.party,
      selection: 'elected',
      bodyPage: WY_PARK_PDF,
      sourceUrl: WY_PARK_PDF,
      quote: ['Park County Clerk', item.rawTitle, item.winner.holder.full].join(PARTY_SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, WY_PARK_PDF, candidates, vacant);
}

// --- 4. Montgomery County IL Sitting 2026 Precinct Committeeperson PDFs (x-coordinate PII strip) -----

export function parseIlMontgomeryPages(
  pages: readonly (readonly PdfItem[])[],
  party: PartyCode,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[8] : SOURCE_IDS[9];
  const url = party === 'democratic' ? IL_MONTGOMERY_DEM_PDF : IL_MONTGOMERY_REP_PDF;
  const asOf = party === 'democratic' ? '2026-08-01' : '2026-05-01';
  const invalid = { kind: 'format', directory: key, url } as const;
  if (!ilPartyBatch21Period(day) || !pages.length) return invalid;

  const firstText = words((pages[0] ?? []).map((it) => it.str).join(' '));
  const titleRe =
    party === 'democratic'
      ? /DEMOCRAT\s+PRECINCT\s+COMMITTEEPERSONS/iu
      : /REPUBLICAN\s+PRECINCT\s+COMMITTEEPERSONS/iu;
  if (!titleRe.test(firstText)) return invalid;

  const p0 = pages[0] ?? [];
  const xPrecinct = p0.find((it) => /^Precinct$/iu.test(words(it.str)))?.x ?? null;
  const xName = p0.find((it) => /^Name$/iu.test(words(it.str)))?.x ?? null;
  const xAddress = p0.find((it) => /^Address$/iu.test(words(it.str)))?.x ?? null;
  if (xPrecinct === null || xName === null || xAddress === null) return invalid;

  const nameMin = xName - 6;
  const addrMin = xAddress - 6;

  type IlRec = {
    readonly seat: string;
    readonly holder: NonNullable<ReturnType<typeof cleanPartyHolder>>;
  };
  const records: IlRec[] = [];
  let vacant = 0;

  for (const pg of pages) {
    const headerY = pg.find((it) => /^Precinct$/iu.test(words(it.str)))?.y ?? null;
    const byY = new Map<number, PdfItem[]>();
    for (const it of pg) {
      if (headerY !== null && it.y >= headerY - 4) continue;
      const yk = Math.round(it.y / 3) * 3;
      const bucket = byY.get(yk);
      if (bucket) bucket.push(it);
      else byY.set(yk, [it]);
    }

    for (const yk of [...byY.keys()].sort((a, b) => b - a)) {
      const items = (byY.get(yk) ?? []).sort((a, b) => a.x - b.x);
      const seatRaw = words(
        items
          .filter((it) => it.x < nameMin)
          .map((it) => it.str)
          .join(' '),
      );
      const nameRaw = words(
        items
          .filter((it) => it.x >= nameMin && it.x < addrMin)
          .map((it) => it.str)
          .join(' '),
      );
      if (!seatRaw || /^(?:Precinct|Page\b|DEMOCRAT|REPUBLICAN)/iu.test(seatRaw)) continue;
      if (!nameRaw || /^vacant$/iu.test(nameRaw)) {
        vacant++;
        continue;
      }
      const holder = cleanPartyHolder(nameRaw);
      if (!holder) continue;
      records.push({ seat: titleCasePlace(seatRaw), holder });
    }
  }

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const rec of records) {
    const pid = partyPersonId(rec.holder);
    if (seen.has(pid)) duplicates.add(pid);
    seen.add(pid);
  }

  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const candidates: DirectoryRow[] = [];
  for (const rec of records) {
    if (duplicates.has(partyPersonId(rec.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'IL',
        kind: null,
        name: `Montgomery County ${partyLabel} Party`,
        county: 'Montgomery County',
      },
      officeTitle: `Precinct Committeeperson, ${rec.seat}`,
      bodyName: `Montgomery County ${partyLabel} Central Committee`,
      seat: rec.seat,
      holder: rec.holder,
      party,
      selection: 'elected',
      bodyPage: url,
      sourceUrl: url,
      quote: ['Montgomery County Clerk', rec.seat, rec.holder.full].join(PARTY_SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, url, candidates, vacant);
}

// --- Readers -----------------------------------------------------------------------------------------

export async function readOrBentonDemocraticPcp(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[0], 'OR', OR_BENTON_DEM_PDF);
  if (!fetched.ok) return fetched.read;
  return parseOrBentonPcpLines(pdfPagesToLines(fetched.pages), 'democratic', ctx.today);
}

export async function readOrBentonRepublicanPcp(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[1], 'OR', OR_BENTON_REP_PDF);
  if (!fetched.ok) return fetched.read;
  return parseOrBentonPcpLines(pdfPagesToLines(fetched.pages), 'republican', ctx.today);
}

async function readOcvr(
  ctx: RunContext,
  specKey: (typeof SOURCE_IDS)[2 | 3 | 4 | 5 | 6],
): Promise<DirectoryRead> {
  const spec = OCVR_SPECS[specKey];
  if (!spec) return { kind: 'format', directory: specKey, url: '' };
  const fetched = await fetchPdfPages(ctx, spec.key, 'OR', spec.url);
  if (!fetched.ok) return fetched.read;
  return parseOrOcvrDp012Pages(specKey, fetched.pages, ctx.today);
}

export const readOrPolkDemocraticPcp = (ctx: RunContext) => readOcvr(ctx, SOURCE_IDS[2]);
export const readOrPolkRepublicanPcp = (ctx: RunContext) => readOcvr(ctx, SOURCE_IDS[3]);
export const readOrUmatillaRepublicanPcp = (ctx: RunContext) => readOcvr(ctx, SOURCE_IDS[4]);
export const readOrTillamookDemocraticPcp = (ctx: RunContext) => readOcvr(ctx, SOURCE_IDS[5]);
export const readOrTillamookRepublicanPcp = (ctx: RunContext) => readOcvr(ctx, SOURCE_IDS[6]);

export async function readWyParkPrecinctCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[7], 'WY', WY_PARK_PDF);
  if (!fetched.ok) return fetched.read;
  return parseWyParkLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readIlMontgomeryDemocraticCommitteepersons(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[8], 'IL', IL_MONTGOMERY_DEM_PDF);
  if (!fetched.ok) return fetched.read;
  return parseIlMontgomeryPages(fetched.pages, 'democratic', ctx.today);
}

export async function readIlMontgomeryRepublicanCommitteepersons(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const fetched = await fetchPdfPages(ctx, SOURCE_IDS[9], 'IL', IL_MONTGOMERY_REP_PDF);
  if (!fetched.ok) return fetched.read;
  return parseIlMontgomeryPages(fetched.pages, 'republican', ctx.today);
}
