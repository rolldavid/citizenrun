// California county clerk unopposed / appointed-in-lieu candidate lists (DFM/DIMS CFMR009
// candidate rosters and San Luis Obispo's Elections Code 10515 notice) for San Joaquin,
// San Luis Obispo, and Tehama counties across the November 2024 and November 2026 elections,
// delivered under one directory key so multi-year staggered boards arrive together via the
// directory route (preserving unsized special-district and school boards).
//
// All personal contact lines (residence/mailing/business addresses, phones, faxes, emails,
// websites) are stripped in memory at parse time before any record is constructed.
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';
import {
  parseCaCfmr009Report,
  parseOcAppointmentInLieuCertificate,
  parseSloSufficientCandidatesNotice,
} from './unopposed-winners.ts';
import type { UnopposedWinnerRecord } from './unopposed-winners.ts';

export const SOURCE_IDS = ['ca-cfmr009-unopposed'] as const;

export const CA_CFMR009_UNOPPOSED: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'California County Unopposed Candidate Lists (San Joaquin, San Luis Obispo, Tehama, Orange)',
  publisher: 'San Joaquin, San Luis Obispo, Tehama, and Orange County Election Officials',
  url: 'https://www.sjgov.org/department/rov',
  hosts: ['www.sjgov.org', 'www.slocounty.ca.gov', 'www.tehama.gov', 'ocagendaext.oc.gov'],
  form: 'pdf',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    '2024 and 2026 county clerk CFMR009 reports and Elections Code 10515 appointment-in-lieu notices/certificates for San Joaquin, San Luis Obispo, Tehama, and Orange counties under one directory key. Strips all personal addresses, phones, emails, and websites at read time, excludes ended 2024 short/partial/unexpired terms, and lets 2026 unexpired-term winners supersede 2024 seat holders.',
};

export type CaCfmr009ReportSpec = {
  readonly id: string;
  readonly county: string;
  readonly electionDate: string;
  readonly format: 'cfmr009' | 'slo-notice' | 'oc-certificate';
  readonly url: string;
};

/** 2026 reports appear before 2024 reports so 2026 unexpired-term winners supersede 2024 seats. */
export const CA_CFMR009_REPORTS: readonly CaCfmr009ReportSpec[] = [
  {
    id: 'san-joaquin-2026',
    county: 'San Joaquin',
    electionDate: '2026-11-03',
    format: 'cfmr009',
    url: 'https://www.sjgov.org/docs/default-source/registrar-of-voters-documents/elections/gubernatorial-general-election-2026/candidate-services/candidate-roster-(35).pdf',
  },
  {
    id: 'san-joaquin-2024',
    county: 'San Joaquin',
    electionDate: '2024-11-05',
    format: 'cfmr009',
    url: 'https://www.sjgov.org/docs/default-source/registrar-of-voters-documents/current-election-general-2024/candidate-services-documents/candidate-roster.pdf',
  },
  {
    id: 'tehama-2026',
    county: 'Tehama',
    electionDate: '2026-11-03',
    format: 'cfmr009',
    url: 'https://www.tehama.gov/wp-content/uploads/2026/08/8.10.2026-Qualified-List-of-Candidates.pdf',
  },
  {
    id: 'san-luis-obispo-2026',
    county: 'San Luis Obispo',
    electionDate: '2026-11-03',
    format: 'slo-notice',
    url: 'https://www.slocounty.ca.gov/departments/clerk-recorder/forms-documents/elections-and-voting/current-elections/2026-11-04/list-of-contests-with-and-without-sufficient-candidates-for-the-november-3,-2026,-general-election',
  },
  {
    id: 'san-luis-obispo-2024',
    county: 'San Luis Obispo',
    electionDate: '2024-11-05',
    format: 'cfmr009',
    url: 'https://www.slocounty.ca.gov/departments/clerk-recorder/forms-documents/elections-and-voting/current-elections/2024-11-05-presidential-general/documents/candidate-list-not-on-ballot-appt-in-lieu-of-election',
  },
  {
    id: 'orange-2026-09-29',
    county: 'Orange',
    electionDate: '2026-11-03',
    format: 'oc-certificate',
    url: 'https://ocagendaext.oc.gov/ExtDocViewer/1897bc72-fb1d-4530-91f0-8d3d84be654c',
  },
  {
    id: 'orange-2026-12-01',
    county: 'Orange',
    electionDate: '2026-11-03',
    format: 'oc-certificate',
    url: 'https://ocagendaext.oc.gov/ExtDocViewer/6cbf17e9-8020-4383-8425-f46a0d671f90',
  },
  {
    id: 'orange-2024-10-22',
    county: 'Orange',
    electionDate: '2024-11-05',
    format: 'oc-certificate',
    url: 'https://ocagendaext.oc.gov/Web_Publisher_sam/Agenda10_22_2024_FILES/images/o00324-000798a.pdf',
  },
  {
    id: 'orange-2024-11-19',
    county: 'Orange',
    electionDate: '2024-11-05',
    format: 'oc-certificate',
    url: 'https://ocagendaext.oc.gov/Web_Publisher_sam/Agenda11_19_2024_FILES/images/attachment%20a%20-%20certificate%20of%20nominees%20to%20be%20appointed%20in%20lieu%20of%20election%2011.19.2024%20final_9862211.pdf',
  },
];

const PDF_MAX_BYTES = 10_000_000;

const SHORT_TERM_RE = /\b(?:short|unexpired|partial)\s+term\b/iu;
const EXCLUDED_CONTEST_RE =
  /\b(?:united\s+states|u\.?\s*s\.?\s+rep|congress|governor|lieutenant\s+governor|secretary\s+of\s+state|controller|treasurer|attorney\s+general|insurance\s+commissioner|superintendent\s+of\s+public|board\s+of\s+equalization|state\s+senat|assembly|superior\s+court|judge|county\s+supervisor|city\s+council|mayor|city\s+clerk|city\s+treasurer|city\s+attorney|central\s+committee)\b/iu;

const COUNTY_BOE_RE =
  /^(?<county>[A-Za-z][A-Za-z .'-]+?)\s+(?:County\s+)?(?:Board\s+of\s+Education|Office\s+of\s+Education|BOE)\b/iu;

const SCHOOL_CUE_RE =
  /\b(?:school\s+dist(?:rict)?|sch\.?\s+dist\.?|unified|unifed|elementary|union\s+high|high\s+school|community\s+college|usd|esd|hsd|uhsd|ccd|joint\s+sd)\b/iu;

const SPECIAL_DISTRICT_CUE_RE =
  /\b(?:community\s+services?\s+district|service\s+district|csd|fire\s+(?:protection\s+)?district|water\s+(?:conservation\s+)?district|cty\s+water\s+dist|irrigation\s+district|sanitary\s+district|sewer\s+district|drainage\s+district|healthcare\s+district|health\s+care\s+district|hospital\s+district|harbor\s+district|protection\s+district|reclamation\s+district|utility\s+district|recreation\s+.*dist(?:rict)?|library\s+district|cemetery\s+district|airport\s+district|memorial\s+district|levee\s+district|resource\s+conservation)\b/iu;

const SURNAME_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'la',
  'le',
  'van',
  'von',
]);
const ROMAN_SUFFIX_RE = /^(?:II|III|IV|V|VI)$/iu;

function titleCaseWord(word: string, isFirst: boolean): string {
  const clean = word.replace(/[.,]+$/u, '');
  const punct = word.slice(clean.length);
  if (ROMAN_SUFFIX_RE.test(clean)) return clean.toUpperCase() + punct;
  if (/^(?:JR|SR)$/iu.test(clean)) {
    return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase() + (punct || '.');
  }
  if (/^[A-Z]$/u.test(clean)) return `${clean}${punct || '.'}`;
  if (!isFirst && SURNAME_PARTICLES.has(clean.toLowerCase())) {
    return clean.toLowerCase() + punct;
  }
  if (/^MC[A-Z]{2,}$/u.test(clean)) {
    return `Mc${clean.charAt(2).toUpperCase()}${clean.slice(3).toLowerCase()}${punct}`;
  }
  if (/^O'[A-Z]{2,}$/u.test(clean)) {
    return `O'${clean.charAt(2).toUpperCase()}${clean.slice(3).toLowerCase()}${punct}`;
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase() + punct;
}

/** Formats ALL-CAPS clerk candidate names into clean Title Case while preserving mixed-case input. */
export function formatClerkCandidateName(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s*[“"][^”"]*[”"]\s*/gu, ' ')
    .replace(/,\s*(Jr\.?|Sr\.?|II|III|IV|V)$/iu, ', $1');
  if (cleaned !== cleaned.toUpperCase()) return cleaned;
  return cleaned
    .split(' ')
    .map((token, idx) =>
      token
        .split('-')
        .map((part, partIdx) => titleCaseWord(part, idx === 0 && partIdx === 0))
        .join('-'),
    )
    .join(' ');
}

function titleCaseUnit(raw: string): string {
  const cleaned = words(raw);
  if (cleaned !== cleaned.toUpperCase()) return cleaned;
  const lowerWords = new Set(['of', 'and', 'the', 'in', 'for']);
  return cleaned
    .split(' ')
    .map((token, idx) =>
      token
        .split('-')
        .map((part, partIdx) => {
          const low = part.toLowerCase();
          if (idx > 0 && partIdx === 0 && lowerWords.has(low)) return low;
          return low.charAt(0).toUpperCase() + low.slice(1);
        })
        .join('-'),
    )
    .join(' ');
}

function expandCaliforniaDistrictName(raw: string, county: string): string {
  let name = titleCaseUnit(raw)
    .replace(/\bUnifed\b/giu, 'Unified')
    .replace(/\bBoardd\b/giu, 'Board')
    .replace(/\bTrutee\b/giu, 'Trustee')
    .replace(/\bS\.\s*J\.(?=\s|$)/gu, 'San Joaquin')
    .replace(/\bSJ\b/gu, 'San Joaquin')
    .replace(/\bCty\s+Water\s+Dist\b/giu, 'County Water District')
    .replace(/\bSch\.?\s+Dist\.?\b/giu, 'School District')
    .replace(/\bUHSD\b/gu, 'Union High School District')
    .replace(/\bHSD\b/gu, 'High School District')
    .replace(/\bUSD\b/gu, 'Unified School District')
    .replace(/\bESD\b/gu, 'Elementary School District')
    .replace(/\bCCD\b/gu, 'Community College District')
    .replace(/\bCSD\b/gu, 'Community Services District')
    .replace(/\bJoint\s+SD\b/giu, 'Joint School District');

  if (county === 'Tehama' && /^Community\s+College\s+District$/iu.test(name)) {
    name = 'Shasta-Tehama-Trinity Joint Community College District';
  }
  if (county === 'Orange') {
    const ocAliases: Readonly<Record<string, string>> = {
      'emerald bay service district': 'Emerald Bay Community Service District',
      'mesa water district': 'Mesa Consolidated Water District',
      'municipal water district of orange county': 'Orange County Municipal Water District',
      'surfside colony community services district':
        'Surfside Colony Community Services Tax District',
      'surfside colony storm water protection district':
        'Surfside Colony Storm Water Protection Tax District',
      'rossmoor/los alamitos area sewer district': 'Rossmoor-Los Alamitos Area Sewer District',
    };
    const mapped = ocAliases[name.toLowerCase()];
    if (mapped !== undefined) {
      name = mapped;
    } else if (/\bDist$/iu.test(name)) {
      name = name.replace(/\bDist$/iu, 'District');
    }
  }
  if (/\b(?:Elementary|Unified|Union\s+High)$/iu.test(name)) {
    name = `${name} School District`;
  }
  return words(name);
}

function stripSeatAndRoleFromUnit(rawOffice: string): string {
  return words(
    rawOffice
      .replace(/\((?:short|partial|unexpired)\s+term\)/giu, '')
      .replace(/,?\s*\b(?:short|partial|unexpired)\s+term\b/giu, '')
      .replace(
        /(?:,|\s[-–—]\s|\s)\s*(?:trustee\s+area|trutee\s+area|ta|division|div\.?|area|district|ward|seat)\s*(?:no\.?\s*)?(?:#?\d+[A-Za-z]?|[IVX]{1,4}|[A-Z])$/iu,
        '',
      )
      .replace(/\s+[A-Z][A-Za-z.' -]{1,25}\s+Trustee\s+Area$/iu, '')
      .replace(
        /(?:,|\s[-–—]\s|\s)+\b(?:governing\s+boardd?\s+member|board\s+member|trustee|director|commissioner)\b.*$/iu,
        '',
      )
      .replace(/[,;–—-]+$/u, ''),
  );
}

function normalizeSeatLabel(seat: string | null): string | null {
  if (seat === null) return null;
  const cleaned = words(seat)
    .replace(/^trutee\s+area\b/iu, 'Trustee Area')
    .replace(/^ta\s*(\d+[A-Za-z]?)$/iu, 'Trustee Area $1');
  if (cleaned === '') return null;
  if (cleaned === cleaned.toUpperCase()) {
    return cleaned.replace(/\b([A-Z]+)\b/gu, (word) =>
      ROMAN_SUFFIX_RE.test(word) || word.length === 1
        ? word
        : word.charAt(0) + word.slice(1).toLowerCase(),
    );
  }
  return cleaned;
}

function statutoryTermEnd(
  electionDate: string,
  isShortTerm: boolean,
  isSchoolLike: boolean,
): string | null {
  const year = electionDate.slice(0, 4);
  if (year === '2024') {
    if (isShortTerm) return null;
    return isSchoolLike ? '2028-12-08' : '2028-12-01';
  }
  if (year === '2026') {
    if (isShortTerm) return isSchoolLike ? '2028-12-08' : '2028-12-01';
    return isSchoolLike ? '2030-12-13' : '2030-12-06';
  }
  return null;
}

type ClassifiedContest = {
  readonly unit: DirectoryUnit;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
  readonly isSchoolLike: boolean;
};

function classifyContest(
  officeTitle: string,
  rawSeat: string | null,
  defaultCounty: string,
): ClassifiedContest | null {
  if (EXCLUDED_CONTEST_RE.test(officeTitle)) return null;
  const seat = normalizeSeatLabel(rawSeat);

  const boeMatch = COUNTY_BOE_RE.exec(officeTitle);
  if (boeMatch?.groups?.['county'] !== undefined) {
    const countyName = titleCaseUnit(boeMatch.groups['county']).replace(/\s+County$/iu, '');
    return {
      unit: { state: 'CA', name: countyName, kind: 'county', county: countyName },
      officeTitle: 'County Board of Education Member',
      bodyName: 'County Board of Education',
      seat,
      isSchoolLike: true,
    };
  }

  const strippedUnit = stripSeatAndRoleFromUnit(officeTitle);
  if (strippedUnit === '') return null;

  if (SCHOOL_CUE_RE.test(officeTitle)) {
    const unitName = expandCaliforniaDistrictName(strippedUnit, defaultCounty);
    const isCollege = /\bcommunity\s+college\b/iu.test(unitName);
    return {
      unit: { state: 'CA', name: unitName, kind: 'school_district', county: defaultCounty },
      officeTitle: 'Governing Board Member',
      bodyName: isCollege ? 'Board of Trustees' : 'Board of Education',
      seat,
      isSchoolLike: true,
    };
  }

  if (SPECIAL_DISTRICT_CUE_RE.test(officeTitle)) {
    const unitName = expandCaliforniaDistrictName(strippedUnit, defaultCounty);
    const isCommissioner = /\bcommissioner\b/iu.test(officeTitle);
    return {
      unit: { state: 'CA', name: unitName, kind: 'special_district', county: defaultCounty },
      officeTitle: isCommissioner ? 'Commissioner' : 'Director',
      bodyName: isCommissioner ? 'Board of Commissioners' : 'Board of Directors',
      seat,
      isSchoolLike: false,
    };
  }

  return null;
}

/**
 * Converts parsed unopposed winners from San Joaquin, San Luis Obispo, and Tehama county reports
 * into directory rows under one directory key (`ca-cfmr009-unopposed`).
 *
 * Expects newer election years (2026) before older years (2024) so 2026 unexpired-term winners
 * cleanly supersede 2024 holders on the same numbered seat.
 */
export function cfmr009WinnersToDirectoryRows(
  entries: readonly {
    readonly spec: CaCfmr009ReportSpec;
    readonly winners: readonly UnopposedWinnerRecord[];
  }[],
  readOn: string,
): { readonly rows: DirectoryRow[]; readonly unread: string[] } {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenSeatByYear = new Map<string, string>();
  const shortTermHoldByYear = new Map<string, string>();
  const seenPerson = new Set<string>();

  const ordered = [...entries].sort((a, b) =>
    b.spec.electionDate.localeCompare(a.spec.electionDate),
  );

  for (const { spec, winners } of ordered) {
    for (const winner of winners) {
      const isShortTerm = SHORT_TERM_RE.test(winner.officeTitle);
      const classified = classifyContest(winner.officeTitle, winner.seat, spec.county);
      if (classified === null) continue;
      const termEnd = statutoryTermEnd(spec.electionDate, isShortTerm, classified.isSchoolLike);
      if (termEnd === null) continue;

      const formattedName = formatClerkCandidateName(winner.candidateName);
      const holder = holderName(formattedName);
      if (holder === null) {
        unread.push(`${spec.county} | ${winner.officeTitle}`);
        continue;
      }

      const unitKey = `${classified.unit.kind ?? ''}|${classified.unit.name.toLowerCase()}`;
      if (classified.seat !== null) {
        const seatKey = `${unitKey}|${classified.seat.toLowerCase()}`;
        const existingYear = seenSeatByYear.get(seatKey);
        // A newer election (e.g. 2026 unexpired term) supersedes an older election (2024) on that seat.
        if (existingYear !== undefined && existingYear > spec.electionDate) continue;
        seenSeatByYear.set(seatKey, spec.electionDate);
      } else {
        const classKey = `${unitKey}|${termEnd.slice(0, 4)}`;
        if (isShortTerm) {
          const prev = shortTermHoldByYear.get(classKey);
          if (prev === undefined || spec.electionDate > prev) {
            shortTermHoldByYear.set(classKey, spec.electionDate);
          }
        } else {
          // When a newer short-term seat ends in the same year as an older at-large class,
          // hold the older class until a roster says which prior member departed.
          const holdDate = shortTermHoldByYear.get(classKey);
          if (holdDate !== undefined && holdDate > spec.electionDate) continue;
        }
      }

      const personKey = `${unitKey}|${(classified.seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seenPerson.has(personKey)) continue;
      seenPerson.add(personKey);

      rows.push(
        directoryRow({
          directory: CA_CFMR009_UNOPPOSED.key,
          unit: classified.unit,
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: classified.seat,
          holder,
          termEnd,
          selection: 'elected',
          sourceUrl: spec.url,
          asOf: spec.electionDate,
          quote: words(
            `${spec.county} County (${spec.electionDate}) | ${winner.officeTitle} | Vote For: ${String(winner.magnitude)} | ${holder.full} | ${winner.statusFlag}`,
          ),
          readOn,
        }),
      );
    }
  }

  return { rows, unread };
}

export type Cfmr009PdfTextReader = (bytes: Uint8Array) => Promise<string>;
const defaultPdfText: Cfmr009PdfTextReader = async (bytes) => (await extractPdfText(bytes)).text;

/**
 * Fetches and parses the 2024 and 2026 unopposed candidate reports/notices for San Joaquin,
 * San Luis Obispo, and Tehama counties under one directory key (`ca-cfmr009-unopposed`).
 */
export async function readCaCfmr009Unopposed(
  ctx: RunContext,
  deps: { readonly pdfText?: Cfmr009PdfTextReader } = {},
): Promise<DirectoryRead> {
  const directory = CA_CFMR009_UNOPPOSED.key;
  const readText = deps.pdfText ?? defaultPdfText;
  const parsedEntries: {
    readonly spec: CaCfmr009ReportSpec;
    readonly winners: readonly UnopposedWinnerRecord[];
  }[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const spec of CA_CFMR009_REPORTS) {
    const file = await fetchBody(ctx, spec.url, {
      class: 'adapter',
      maxBytes: PDF_MAX_BYTES,
      state: 'CA',
    });
    if (file.kind === 'deferred') return readFailure(directory, file);
    if (file.kind === 'refused') {
      refused.push(spec.url);
      continue;
    }
    if (file.kind === 'fetch_error') {
      failed.push(spec.url);
      continue;
    }
    documents += 1;
    let text: string;
    try {
      text = await readText(file.bytes);
    } catch {
      failed.push(spec.url);
      continue;
    }
    const parsed =
      spec.format === 'slo-notice'
        ? parseSloSufficientCandidatesNotice(text, {
            state: 'CA',
            jurisdiction: `${spec.county} County`,
            electionDate: spec.electionDate,
            sourceUrl: file.finalUrl,
          })
        : spec.format === 'oc-certificate'
          ? parseOcAppointmentInLieuCertificate(text, {
              state: 'CA',
              jurisdiction: `${spec.county} County`,
              electionDate: spec.electionDate,
              sourceUrl: file.finalUrl,
            })
          : parseCaCfmr009Report(text, {
              state: 'CA',
              jurisdiction: `${spec.county} County`,
              electionDate: spec.electionDate,
              sourceUrl: file.finalUrl,
            });
    parsedEntries.push({ spec, winners: parsed.winners });
  }

  const converted = cfmr009WinnersToDirectoryRows(parsedEntries, ctx.today);
  const clean = cleanRows(converted.rows);

  if (clean.rows.length === 0) {
    if (refused.length === CA_CFMR009_REPORTS.length) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? CA_CFMR009_UNOPPOSED.url,
        status: null,
      };
    }
    if (failed.length > 0) {
      return { kind: 'fetch_error', directory, url: failed[0] ?? CA_CFMR009_UNOPPOSED.url };
    }
    return { kind: 'format', directory, url: CA_CFMR009_UNOPPOSED.url };
  }

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, converted.unread.length),
    refused,
    failed,
    unreadLines: withoutContact(converted.unread),
  };
}
