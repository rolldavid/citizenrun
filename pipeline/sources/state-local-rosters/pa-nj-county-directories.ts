// Coordinate-aware, zero-PII county directory parsers for Pennsylvania constables, Erie County
// school boards, Pennsylvania municipal directories, and New Jersey fallback municipal & school
// directories registered in `data/county-local-directories.yaml`.
//
// Every document is streamed strictly in memory (`transientStream: true`), all private contact
// columns (home addresses, phones, emails, ZIP codes) are dropped before name parsing, and every
// emitted row is verified through `cleanRows` / `finalizeDirectoryRead`.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { isTermCurrentForElection } from '../../stages/local/roster-retention.ts';
import {
  cleanHolderWithNameFallback,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  normalizeParty,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  parsePaCentreAuditorsLines,
  parsePaDottedAuditorsLines,
  pdfPagesToTextLines,
} from './pa-county-directories.ts';
import {
  directoryRow,
  officialUrl,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

const LARGE_PDF_MAX_BYTES = 12_000_000;

const INELIGIBLE_HOLDER_RE =
  /\b(?:deputy|dep\.?|never\s+sworn|not\s+sworn|declined|did\s+not\s+(?:qualify|respond|take\s+oath)|resigned|deceased|no\s+winner|vacant|vacancy|unfilled|open|tbd|none|n\/a)\b/iu;

const HIRED_FIRM_RE =
  /(?:^|[\s,;(])(?:llc|l\.l\.c\.?|llp|l\.l\.p\.?|p\.c\.?|p\.a\.?|cpa|c\.p\.a\.?|inc\.?|corp\.?|company|co\.|associates?|assoc\.?|partners?|group|services|solutions|consulting|agency|bureau|collections?|berkheimer|keystone|hab-?eit|jordan\s+tax|maher\s+duessel|herbein|bowman|nisivoccia|lerch|engineering|law\s+office|attorneys?\s+at\s+law|firm|management)(?=$|[\s,;.)])/iu;

const NON_PERSON_RE =
  /\b(?:borough|township|twp\.?|city|town|village|county|district|school|authority|commission|board|council|municipal|office|hall|building|department|courthouse|meeting|monday|tuesday|wednesday|thursday|friday|saturday|sunday|highway|route|street|avenue|road|drive|lane|box|phone|fax|email|website|www\.|http|united\s+states|congress|senator|representative|governor|commonwealth|pennsylvania|treasurer|tax\s+collector|collector|auditor|assessor|solicitor|engineer|roadmaster|road\s+master|coordinator|inspector|enforcement|permit|sewage|tap-?on|emergency|ema|police|fire\s+(?:chief|dept|company|marshall?)|zoning|planning|sewer|water|sanitation|recreation|public\s+works|magisterial|prothonotary|recorder|coroner|sheriff|controller|secretary|manager|administrator|superintendent|director|commissioner|supervisor|councilmember|councilman|councilwoman|mayor|chairman|chairperson|president|officer|official|library|committee)\b/iu;

function cleanPersonName(raw: string, lastFirst = false): HolderName | null {
  if (INELIGIBLE_HOLDER_RE.test(raw)) return null;
  let cleaned = words(
    raw
      .replace(/\.{2,}.*$/u, '')
      .replace(/…+.*$/u, '')
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\b\d{3}[-.]\d{4}.*$/u, '')
      .replace(/\S+@\S+.*$/u, '')
      .replace(/\b(?:P\.?\s*O\.?\s*Box|Box\s+\d+)\b.*$/iu, '')
      .replace(/\b\d{1,5}\s+[A-Za-z].*$/u, '')
      .replace(/\s*\([^)]*\)/gu, ' ')
      .replace(/\s*\[[^\]]*\]/gu, ' ')
      .replace(/\b(?:Dr\.|Mr\.|Mrs\.|Ms\.|Hon\.|Honorable|Esq\.?|Esquire)\b/giu, ' ')
      .replace(/[*†‡]+/gu, ' ')
      .replace(
        /,\s*(?:President|Vice\s*President|Pres\.?|VP|Chair(?:man|person)?|Vice\s*Chair|Pro\s*Tem|Mayor|Supervisor|Council(?:member|man|woman)?|Constable|Tax\s+Collector|Auditor|Treasurer|Clerk|Secretary|Member|Director|Esq\.?)\b.*$/iu,
        '',
      )
      .replace(
        /\s+(?:President|Vice\s*President|Pres\.?|Chairman|Chairperson|Vice\s*Chairman|Supervisor)$/iu,
        '',
      )
      .replace(/^[-–—:,|•*]+\s*/u, '')
      .replace(/\s*[-–—:,|•*]+$/u, ''),
  );
  if (cleaned === '' || INELIGIBLE_HOLDER_RE.test(cleaned)) return null;
  if (HIRED_FIRM_RE.test(cleaned) || NON_PERSON_RE.test(cleaned)) return null;

  if (lastFirst && cleaned.includes(',')) {
    const parts = cleaned.split(',').map((p) => words(p));
    if (
      parts.length === 2 &&
      parts[0] !== undefined &&
      parts[1] !== undefined &&
      parts[0] !== '' &&
      parts[1] !== '' &&
      !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(parts[1])
    ) {
      const suffix = /\b(Jr\.?|Sr\.?|II|III|IV|V)$/iu.exec(parts[0]);
      if (suffix?.[1] !== undefined) {
        const last = words(parts[0].slice(0, suffix.index));
        cleaned = words(`${parts[1]} ${last} ${suffix[1]}`);
      } else {
        cleaned = words(`${parts[1]} ${parts[0]}`);
      }
    }
  }

  // Handle nicknames in quotes cleanly (`Casmir J "Kaz" Kwitowski` -> `Casmir J. Kwitowski`).
  cleaned = words(cleaned.replace(/[“”"][^“”"]+[“”"]/gu, ' '));
  if (cleaned === '' || HIRED_FIRM_RE.test(cleaned) || NON_PERSON_RE.test(cleaned)) return null;

  const holder = cleanHolderWithNameFallback(cleaned);
  if (holder === null) return null;
  if (INELIGIBLE_HOLDER_RE.test(holder.full) || HIRED_FIRM_RE.test(holder.full)) return null;
  return holder;
}

function parseShortTermEnd(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = words(raw);
  if (text === '') return null;

  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (iso?.[0] !== undefined) return iso[0];

  const mdy4 = /\b(0?[1-9]|1[0-2])[/-](0?[1-9]|[12]\d|3[01])[/-](20\d{2})\b/u.exec(text);
  if (mdy4?.[1] !== undefined && mdy4[2] !== undefined && mdy4[3] !== undefined) {
    return `${mdy4[3]}-${mdy4[1].padStart(2, '0')}-${mdy4[2].padStart(2, '0')}`;
  }

  const mdy2 = /\b(0?[1-9]|1[0-2])[/-](0?[1-9]|[12]\d|3[01])[/-]([2-3]\d)\b/u.exec(text);
  if (mdy2?.[1] !== undefined && mdy2[2] !== undefined && mdy2[3] !== undefined) {
    return `20${mdy2[3]}-${mdy2[1].padStart(2, '0')}-${mdy2[2].padStart(2, '0')}`;
  }

  const my2 = /\b(0?[1-9]|1[0-2])\/([2-3]\d)\b/u.exec(text);
  if (my2?.[1] !== undefined && my2[2] !== undefined) {
    return `20${my2[2]}-${my2[1].padStart(2, '0')}`;
  }

  const my4 = /\b(0?[1-9]|1[0-2])\/(20\d{2})\b/u.exec(text);
  if (my4?.[1] !== undefined && my4[2] !== undefined) {
    return `${my4[2]}-${my4[1].padStart(2, '0')}`;
  }

  const range = /\b20\d{2}\s*[-–—]\s*(20[2-3]\d)\b/u.exec(text);
  if (range?.[1] !== undefined) return range[1];

  const bareYear = /\b(20[2-3]\d)\b/u.exec(text);
  return bareYear?.[1] ?? null;
}

function parseElectedPlusLengthTermEnd(raw: string): string | null {
  const m =
    /\b(two|four|six|three|five|2|3|4|5|6)\s+years?\s*\/\s*(?:[A-Za-z]+\.?\s+)?(20\d{2})\b/iu.exec(
      raw,
    );
  if (m?.[1] === undefined || m[2] === undefined) return null;
  const map: Record<string, number> = {
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
  };
  const word = m[1].toLowerCase();
  const len = map[word] ?? Number(word);
  const elected = Number(m[2]);
  if (!Number.isInteger(len) || !Number.isInteger(elected)) return null;
  return `${String(elected + len)}-12-31`;
}

const STANDALONE_MUNI_KIND_RE =
  /^(?:township|twp\.?|borough|boro\.?|city|town|village)(?:\s+(?:[a-z]|[\u2022\u25a0-\u25ff\uf000-\uf8ff]))?$/iu;

const STANDALONE_MUNI_PREFIX_RE = /^(?:city|town|village|borough|township)\s+of$/iu;

function parseMunicipalityHeading(
  raw: string,
): { readonly name: string; readonly kind: DirectoryUnitKind } | null {
  const text = words(raw)
    .replace(/[:\-–—•*]+$/u, '')
    .replace(/\s*-\s*\d{1,2}$/u, '')
    // Drop trailing stray single-letter/dingbat icon glyphs (e.g. Beaver PDF `"Franklin Township u"`).
    .replace(/(?:\s+(?:[a-z]|[\u2022\u25a0-\u25ff\uf000-\uf8ff]))+$/u, '')
    .trim();
  if (text === '' || text.length > 90) return null;
  if (
    /\b(?:school|authority|commission|planning|zoning|committee|county|department|members\s+of|board\s+of|elected\s+officials)\b/iu.test(
      text,
    )
  ) {
    return null;
  }

  const prefix =
    /^(city|town|village|borough|township)\s+of\s+([A-Za-z][A-Za-z .'-]{1,50})$/iu.exec(text);
  if (prefix?.[1] !== undefined && prefix[2] !== undefined) {
    return {
      name: normalizeCase(prefix[2]),
      kind: prefix[1].toLowerCase() as DirectoryUnitKind,
    };
  }

  const suffix =
    /^([A-Za-z][A-Za-z .'-]{1,50}?)\s+(township|twp\.?|borough|boro\.?|city|town|village)(?:\s+council)?$/iu.exec(
      text,
    );
  if (suffix?.[1] !== undefined && suffix[2] !== undefined) {
    const k = suffix[2].toLowerCase();
    const kind: DirectoryUnitKind =
      k.startsWith('t') && k !== 'town'
        ? 'township'
        : k.startsWith('b')
          ? 'borough'
          : k === 'city'
            ? 'city'
            : k === 'village'
              ? 'village'
              : 'town';
    return { name: normalizeCase(suffix[1]), kind };
  }
  return null;
}

function splitRowColumns(
  row: PdfLine,
  splitX: number,
): { readonly left: string; readonly right: string } {
  const left = words(
    row
      .filter((it) => it.x < splitX)
      .map((it) => it.str)
      .join(' '),
  );
  const right = words(
    row
      .filter((it) => it.x >= splitX)
      .map((it) => it.str)
      .join(' '),
  );
  return { left, right };
}

function extractPartyCode(raw: string): string | null {
  const m = /\(\s*([RDIL])\s*\)|\b(REPUBLICAN|DEMOCRATIC|DEMOCRAT)\b/iu.exec(raw);
  return normalizeParty(m?.[1] ?? m?.[2] ?? null);
}

// --- 1. Pennsylvania: Lycoming County Voter Services Constables PDF ---

export function parsePaLycomingConstablesPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: {
    readonly name: string;
    readonly kind: DirectoryUnitKind;
    readonly seat: string | null;
  } | null = null;
  let currentStatus: 'elected' | 'appointed' | 'vacant' | null = null;
  let currentTermEnd: string | null = null;

  for (const page of pages) {
    for (const row of page) {
      const leftText = words(
        row
          .filter((it) => it.x < 170)
          .map((it) => it.str)
          .join(' '),
      );
      const statusText = words(
        row
          .filter((it) => it.x >= 170 && it.x < 245)
          .map((it) => it.str)
          .join(' '),
      );
      const termText = words(
        row
          .filter((it) => it.x >= 245 && it.x < 390)
          .map((it) => it.str)
          .join(' '),
      );

      if (
        leftText !== '' &&
        !/^(?:elected\s+offices|lycoming\s+county|page\s+\d)/iu.test(leftText)
      ) {
        const wardMatch =
          /^([A-Za-z .'-]+?\s+(?:Township|Borough|City))\s*[-–—,]?\s*(Ward\s*\d+[A-Za-z]?|\d+(?:st|nd|rd|th)\s+Ward)$/iu.exec(
            leftText,
          );
        const unitCandidate = wardMatch?.[1] ?? leftText;
        const parsedUnit = parseMunicipalityHeading(unitCandidate);
        if (parsedUnit !== null) {
          const seatRaw = wardMatch?.[2] ?? null;
          const seatNum = seatRaw !== null ? /(\d+[A-Za-z]?)/u.exec(seatRaw)?.[1] : null;
          currentUnit = {
            name: parsedUnit.name,
            kind: parsedUnit.kind,
            seat: seatNum !== null && seatNum !== undefined ? `Ward ${seatNum}` : null,
          };
          currentStatus = null;
          currentTermEnd = null;
        }
      }

      if (/\bvacant\b/iu.test(statusText)) {
        currentStatus = 'vacant';
      } else if (/\bappointed\b/iu.test(statusText)) {
        currentStatus = 'appointed';
      } else if (/\belected\b/iu.test(statusText)) {
        currentStatus = 'elected';
      }

      const termEnd = parseShortTermEnd(termText);
      if (termEnd !== null) currentTermEnd = termEnd;

      if (
        currentUnit !== null &&
        currentStatus !== null &&
        currentStatus !== 'vacant' &&
        leftText !== '' &&
        parseMunicipalityHeading(leftText) === null &&
        !/\b(?:township|borough|city|ward|elected\s+offices|lycoming\s+county)\b/iu.test(leftText)
      ) {
        if (
          currentTermEnd !== null &&
          !isTermCurrentForElection(currentTermEnd, entry.last_election_date, readOn)
        ) {
          continue;
        }
        const holder = cleanPersonName(leftText);
        if (holder === null) continue;
        const key = `${currentUnit.name.toLowerCase()}|${currentUnit.kind}|${currentUnit.seat ?? ''}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push(
          directoryRow({
            directory: entry.directory,
            unit: {
              state: 'PA',
              name: currentUnit.name,
              kind: currentUnit.kind,
              county: 'Lycoming',
            },
            officeTitle: 'Constable',
            seat: currentUnit.seat,
            holder,
            termEnd: currentTermEnd,
            selection: currentStatus,
            sourceUrl,
            quote: words(
              [
                'Lycoming County',
                `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
                currentUnit.seat,
                'Constable',
                holder.full,
                currentTermEnd ? `term ends ${currentTermEnd}` : null,
              ]
                .filter((p): p is string => p !== null)
                .join(' | '),
            ),
            readOn,
          }),
        );
      }
    }
  }

  return rows;
}

// --- 2. Pennsylvania: Adams County Clerk of Court HTML Constable List ---

const ADAMS_MUNICIPALITY_KINDS: Readonly<
  Record<string, { readonly name: string; readonly kind: DirectoryUnitKind }>
> = {
  abbottstown: { name: 'Abbottstown', kind: 'borough' },
  arendtsville: { name: 'Arendtsville', kind: 'borough' },
  bendersville: { name: 'Bendersville', kind: 'borough' },
  berwick: { name: 'Berwick', kind: 'township' },
  biglerville: { name: 'Biglerville', kind: 'borough' },
  bonneauville: { name: 'Bonneauville', kind: 'borough' },
  butler: { name: 'Butler', kind: 'township' },
  'carroll valley': { name: 'Carroll Valley', kind: 'borough' },
  conewago: { name: 'Conewago', kind: 'township' },
  cumberland: { name: 'Cumberland', kind: 'township' },
  'east berlin': { name: 'East Berlin', kind: 'borough' },
  fairfield: { name: 'Fairfield', kind: 'borough' },
  franklin: { name: 'Franklin', kind: 'township' },
  freedom: { name: 'Freedom', kind: 'township' },
  germany: { name: 'Germany', kind: 'township' },
  gettysburg: { name: 'Gettysburg', kind: 'borough' },
  hamilton: { name: 'Hamilton', kind: 'township' },
  hamiltonban: { name: 'Hamiltonban', kind: 'township' },
  highland: { name: 'Highland', kind: 'township' },
  huntington: { name: 'Huntington', kind: 'township' },
  latimore: { name: 'Latimore', kind: 'township' },
  liberty: { name: 'Liberty', kind: 'township' },
  littlestown: { name: 'Littlestown', kind: 'borough' },
  mcsherrystown: { name: 'McSherrystown', kind: 'borough' },
  menallen: { name: 'Menallen', kind: 'township' },
  'mt. joy': { name: 'Mount Joy', kind: 'township' },
  'mount joy': { name: 'Mount Joy', kind: 'township' },
  'mt. pleasant': { name: 'Mount Pleasant', kind: 'township' },
  'mount pleasant': { name: 'Mount Pleasant', kind: 'township' },
  'new oxford': { name: 'New Oxford', kind: 'borough' },
  oxford: { name: 'Oxford', kind: 'township' },
  reading: { name: 'Reading', kind: 'township' },
  straban: { name: 'Straban', kind: 'township' },
  tyrone: { name: 'Tyrone', kind: 'township' },
  union: { name: 'Union', kind: 'township' },
  'york springs': { name: 'York Springs', kind: 'borough' },
};

export function parsePaAdamsConstablesHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  $('script, style, noscript, nav, header, footer').remove();
  const lines = $('body')
    .text()
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const muniMatch = /^Municipality:\s*(.+)$/iu.exec(line);
    if (muniMatch?.[1] === undefined) continue;

    const rawMuni = words(muniMatch[1])
      .replace(/\s+(?:Borough|Township)$/iu, '')
      .trim();
    const wardMatch = /^(.+?)\s+(\d+)$/u.exec(rawMuni);
    const placeKey = (wardMatch?.[1] ?? rawMuni).toLowerCase();
    const wardNum = wardMatch?.[2] ?? null;
    const mapped = ADAMS_MUNICIPALITY_KINDS[placeKey];
    if (mapped === undefined) continue;

    const seat = wardNum !== null ? `Ward ${wardNum}` : null;
    let holder: HolderName | null = null;
    let termEnd: string | null = null;
    let isDeputy = false;

    for (let j = i + 1; j < Math.min(lines.length, i + 12); j++) {
      const sub = lines[j] ?? '';
      if (/^Municipality:/iu.test(sub)) break;
      if (/\bdeputy\b/iu.test(sub)) {
        isDeputy = true;
        break;
      }
      const termMatch = /^Term\s+Expires:\s*(.+)$/iu.exec(sub);
      if (termMatch?.[1] !== undefined) {
        termEnd = parseShortTermEnd(termMatch[1]);
        continue;
      }
      if (
        /^(?:Case#|Bond\s+Expires|Oath\s+Filed|Cert#|Proof\s+of\s+Insurance|Authorized\s+By)/iu.test(
          sub,
        )
      ) {
        continue;
      }
      if (holder === null) {
        holder = cleanPersonName(sub, true);
      }
    }

    if (isDeputy || holder === null) continue;
    if (termEnd !== null && !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) {
      continue;
    }

    const dedupeKey = `${mapped.name.toLowerCase()}|${mapped.kind}|${seat ?? ''}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: entry.directory,
        unit: {
          state: 'PA',
          name: mapped.name,
          kind: mapped.kind,
          county: 'Adams',
        },
        officeTitle: 'Constable',
        seat,
        holder,
        termEnd,
        selection: 'elected',
        sourceUrl,
        quote: words(
          [
            'Adams County',
            `${mapped.name} ${normalizeCase(mapped.kind)}`,
            seat,
            'Constable',
            holder.full,
            termEnd ? `term ends ${termEnd}` : null,
          ]
            .filter((p): p is string => p !== null)
            .join(' | '),
        ),
        readOn,
      }),
    );
  }

  return rows;
}

// --- 3. Pennsylvania: Cumberland County Municipal Elected Officials (index + 33 pages) ---

export function extractPaCumberlandMuniLinks(
  html: string,
  baseUrl: string,
): readonly { readonly name: string; readonly kind: DirectoryUnitKind; readonly url: string }[] {
  const $ = load(html);
  const links: { readonly name: string; readonly kind: DirectoryUnitKind; readonly url: string }[] =
    [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const text = words($(el).text());
    const href = $(el).attr('href')?.trim();
    if (!href || href.startsWith('#')) return;
    const unit = parseMunicipalityHeading(text);
    if (unit === null) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null || !/^https:\/\/(?:www\.)?cumberlandcountypa\.gov\/\d+\//iu.test(safe))
      return;
    if (seen.has(safe)) return;
    seen.add(safe);
    links.push({ name: unit.name, kind: unit.kind, url: safe });
  });

  return links;
}

export function parsePaCumberlandMuniHtml(
  html: string,
  unit: { readonly name: string; readonly kind: DirectoryUnitKind },
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;

  $('table tr').each((_idx, tr) => {
    const cells = $(tr)
      .children('th, td')
      .toArray()
      .map((c) => words($(c).text()))
      .filter((c) => c !== '');
    if (cells.length === 0) return;

    const first = cells[0] ?? '';
    if (/^official$/iu.test(first)) return;

    if (cells.length === 1) {
      if (/^mayor$/iu.test(first)) {
        currentOffice = { officeTitle: 'Mayor', bodyName: null };
      } else if (/council/iu.test(first)) {
        currentOffice = {
          officeTitle: 'Councilmember',
          bodyName: unit.kind === 'borough' ? 'Borough Council' : 'Township Council',
        };
      } else if (/supervisors?/iu.test(first)) {
        currentOffice = { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' };
      } else if (/commissioners?/iu.test(first)) {
        currentOffice = { officeTitle: 'Commissioner', bodyName: 'Board of Commissioners' };
      } else if (/tax\s+collector/iu.test(first)) {
        currentOffice = { officeTitle: 'Tax Collector', bodyName: null };
      } else if (/auditors?/iu.test(first)) {
        currentOffice = { officeTitle: 'Auditor', bodyName: null };
      } else if (/constables?/iu.test(first) && !/deputy/iu.test(first)) {
        currentOffice = { officeTitle: 'Constable', bodyName: null };
      } else {
        currentOffice = null;
      }
      return;
    }

    if (currentOffice === null) return;
    const termCell = cells[1] ?? '';
    const isAppointedConstable =
      currentOffice.officeTitle === 'Constable' && /\bappointed\b/iu.test(termCell);
    const termEnd = isAppointedConstable
      ? null
      : (parseElectedPlusLengthTermEnd(termCell) ?? parseShortTermEnd(termCell));
    if (termEnd !== null && !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) {
      return;
    }

    let nameRaw = first;
    let seat: string | null = null;
    const wardPrefix =
      /^(First|Second|Third|Fourth|Fifth|Sixth|\d+(?:st|nd|rd|th)?)\s+Ward\s*[-–—:]\s*(.+)$/iu.exec(
        first,
      );
    if (wardPrefix?.[1] !== undefined && wardPrefix[2] !== undefined) {
      const ordMap: Record<string, string> = {
        first: '1',
        second: '2',
        third: '3',
        fourth: '4',
        fifth: '5',
        sixth: '6',
      };
      const num = ordMap[wardPrefix[1].toLowerCase()] ?? wardPrefix[1].replace(/\D+/gu, '');
      seat = `Ward ${num}`;
      nameRaw = wardPrefix[2];
    }

    const holder = cleanPersonName(nameRaw);
    if (holder === null) return;

    const key = `${unit.name.toLowerCase()}|${currentOffice.officeTitle}|${seat ?? ''}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: entry.directory,
        unit: { state: 'PA', name: unit.name, kind: unit.kind, county: 'Cumberland' },
        officeTitle: currentOffice.officeTitle,
        bodyName: currentOffice.bodyName,
        seat,
        holder,
        termEnd,
        selection: isAppointedConstable ? 'appointed' : 'elected',
        sourceUrl,
        quote: words(
          [
            'Cumberland County',
            `${unit.name} ${normalizeCase(unit.kind)}`,
            currentOffice.officeTitle,
            seat,
            holder.full,
            termEnd ? `term ends ${termEnd}` : null,
          ]
            .filter((p): p is string => p !== null)
            .join(' | '),
        ),
        readOn,
      }),
    );
  });

  return rows;
}

// --- 4. Pennsylvania: Erie County Elected Officials 2025 PDF (School Boards + Constables + Munis) ---

const ERIE_SCHOOL_NAME_FIX: Readonly<Record<string, string>> = {
  'ERIE SCHOOL DISTRICT': 'Erie City School District',
  'MILLCREEK SCHOOL DISTRICT': 'Millcreek Township School District',
};

export function parsePaErieDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  // Edition is Jan 2025 (before Nov 2025 municipal election): ONLY keep rows whose term ends in 2027+.
  const minYear = 2027;

  let mode: 'skip' | 'municipality' | 'school' | 'constables' = 'skip';
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;
  let constableKind: DirectoryUnitKind = 'city';

  const record = (
    unit: { readonly name: string; readonly kind: DirectoryUnitKind },
    officeTitle: string,
    bodyName: string | null,
    seat: string | null,
    holder: HolderName,
    party: string | null,
    termEnd: string,
  ) => {
    const key = `${unit.name.toLowerCase()}|${unit.kind}|${officeTitle}|${seat ?? ''}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(
      directoryRow({
        directory: entry.directory,
        unit: { state: 'PA', name: unit.name, kind: unit.kind, county: 'Erie' },
        officeTitle,
        bodyName,
        seat,
        holder,
        party,
        termEnd,
        selection: 'elected',
        sourceUrl,
        quote: words(
          ['Erie County', unit.name, officeTitle, seat, holder.full, party, `term ends ${termEnd}`]
            .filter((p): p is string => p !== null)
            .join(' | '),
        ),
        readOn,
        asOf: entry.edition_date,
      }),
    );
  };

  for (const page of pages) {
    for (const row of page) {
      const fullLine = words(row.map((it) => it.str).join(' '));
      if (fullLine === '') continue;

      if (/^CONSTABLES\s+Election\s+Year/iu.test(fullLine)) {
        mode = 'constables';
        constableKind = 'city';
        currentUnit = null;
        currentOffice = null;
        continue;
      }

      if (/^SCHOOL\s+DIRECTORS$/iu.test(fullLine)) {
        mode = 'school';
        currentUnit = null;
        currentOffice = { officeTitle: 'School Director', bodyName: 'Board of School Directors' };
        continue;
      }

      // School district headings (all-caps centered headings on pages 29-33).
      if (/^[A-Z][A-Z ]+SCHOOL DISTRICT$/u.test(fullLine)) {
        mode = 'school';
        const canonical = ERIE_SCHOOL_NAME_FIX[fullLine] ?? normalizeCase(fullLine);
        currentUnit = { name: canonical, kind: 'school_district' };
        currentOffice = { officeTitle: 'School Director', bodyName: 'Board of School Directors' };
        continue;
      }

      if (mode === 'constables') {
        if (/^CITIES$/iu.test(fullLine)) {
          constableKind = 'city';
          continue;
        }
        if (/^BOROUGHS$/iu.test(fullLine)) {
          constableKind = 'borough';
          continue;
        }
        if (/^TOWNSHIPS$/iu.test(fullLine)) {
          constableKind = 'township';
          continue;
        }
        const left = words(
          row
            .filter((it) => it.x < 118)
            .map((it) => it.str)
            .join(' '),
        );
        const right = words(
          row
            .filter((it) => it.x >= 118 && it.x < 420)
            .map((it) => it.str)
            .join(' '),
        );
        if (left === '' || right === '' || INELIGIBLE_HOLDER_RE.test(right)) continue;
        const party = extractPartyCode(right);
        const holder = cleanPersonName(right);
        if (holder === null) continue;

        let placeName = left.replace(/\s+(?:Borough|Township|City)$/iu, '').trim();
        let seat: string | null = null;
        const ward = /^(.+?)\s+(\d+)\s+(?:Ward|Dist\.?)$/iu.exec(placeName);
        if (ward?.[1] !== undefined && ward[2] !== undefined) {
          placeName = ward[1].trim();
          seat = `Ward ${ward[2]}`;
        }
        const canonicalName = normalizeCase(placeName).replace(/\bLeboeuf\b/u, 'LeBoeuf');
        if (
          canonicalName === '' ||
          /^(?:cities|boroughs|townships|constables)$/iu.test(canonicalName)
        ) {
          continue;
        }
        record(
          { name: canonicalName, kind: constableKind },
          'Constable',
          null,
          seat,
          holder,
          party,
          '2027-12-31',
        );
        continue;
      }

      // Municipal headings (`CITY OF ERIE`, `BOROUGH OF ...`, `... TOWNSHIP`) — NEVER trigger inside School Directors section!
      if (
        mode !== 'school' &&
        (/^(?:CITY|BOROUGH|TOWNSHIP)\s+OF\s+[A-Z]/u.test(fullLine) ||
          /^[A-Z][A-Z .'-]+\s+(?:BOROUGH|TOWNSHIP|CITY)$/u.test(fullLine))
      ) {
        const parsed = parseMunicipalityHeading(fullLine);
        if (parsed !== null) {
          mode = 'municipality';
          currentUnit = parsed;
          currentOffice = null;
          continue;
        }
      }

      if (mode === 'school' && currentUnit !== null && currentOffice !== null) {
        const namePart = words(
          row
            .filter((it) => it.x < 460)
            .map((it) => it.str)
            .join(' '),
        );
        const yearPart = words(
          row
            .filter((it) => it.x >= 460)
            .map((it) => it.str)
            .join(' '),
        );
        const yearMatch = /\b(20\d{2})\b/u.exec(yearPart);
        if (yearMatch?.[1] === undefined) continue;
        const endYear = Number(yearMatch[1]);
        if (endYear < minYear) continue;
        const party = extractPartyCode(namePart);
        const holder = cleanPersonName(namePart);
        if (holder === null) continue;
        record(
          currentUnit,
          currentOffice.officeTitle,
          currentOffice.bodyName,
          null,
          holder,
          party,
          `${String(endYear)}-12-31`,
        );
        continue;
      }

      if (mode === 'municipality' && currentUnit !== null) {
        const left = words(
          row
            .filter((it) => it.x < 225)
            .map((it) => it.str)
            .join(' '),
        );
        const yearPart = words(
          row
            .filter((it) => it.x >= 460)
            .map((it) => it.str)
            .join(' '),
        );
        if (/^MAYOR$/iu.test(left)) {
          currentOffice = { officeTitle: 'Mayor', bodyName: null };
          continue;
        }
        if (/^(?:CITY|BOROUGH)\s+COUNCIL$/iu.test(left) || /^COUNCIL$/iu.test(left)) {
          currentOffice = {
            officeTitle: 'Councilmember',
            bodyName: currentUnit.kind === 'borough' ? 'Borough Council' : 'City Council',
          };
          continue;
        }
        if (/^SUPERVISORS?$/iu.test(left)) {
          currentOffice = { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' };
          continue;
        }
        if (/^COMMISSIONERS?$/iu.test(left)) {
          currentOffice = { officeTitle: 'Commissioner', bodyName: 'Board of Commissioners' };
          continue;
        }
        if (/^(?:CITY\s+)?CONTROLLER$/iu.test(left)) {
          currentOffice = { officeTitle: 'Controller', bodyName: null };
          continue;
        }
        if (/^(?:CITY\s+)?TREASURER$/iu.test(left)) {
          currentOffice = { officeTitle: 'Treasurer', bodyName: null };
          continue;
        }
        if (/^TAX\s+COLLECTOR$/iu.test(left)) {
          currentOffice = { officeTitle: 'Tax Collector', bodyName: null };
          continue;
        }
        if (/^AUDITORS?$/iu.test(left)) {
          currentOffice = { officeTitle: 'Auditor', bodyName: null };
          continue;
        }
        if (
          /^(?:SOLICITOR|SECRETARY|ENGINEER|MANAGER|ZONING|PLANNING|POLICE|AUTHORITY|JUDGE)/iu.test(
            left,
          )
        ) {
          currentOffice = null;
          continue;
        }

        if (currentOffice === null) continue;
        const yearMatch = /\b(20\d{2})\b/u.exec(yearPart);
        if (yearMatch?.[1] === undefined) continue;
        const endYear = Number(yearMatch[1]);
        if (endYear < minYear) continue;
        const party = extractPartyCode(left);
        const holder = cleanPersonName(left);
        if (holder === null) continue;
        record(
          currentUnit,
          currentOffice.officeTitle,
          currentOffice.bodyName,
          null,
          holder,
          party,
          `${String(endYear)}-12-31`,
        );
      }
    }
  }

  return rows;
}

function mergeSupplementalTownshipAuditors(
  primary: readonly DirectoryRow[],
  supplemental: readonly DirectoryRow[],
): readonly DirectoryRow[] {
  if (supplemental.length === 0) return primary;
  const seenHolders = new Set<string>();
  const seenVacants = new Set<string>();
  for (const row of primary) {
    if (row.officeTitle?.toLowerCase() !== 'auditor') continue;
    const unitKey = `${row.unit.name.toLowerCase()}|${row.unit.kind ?? ''}`;
    if (row.vacant === true) {
      seenVacants.add(`${unitKey}|${row.termEnd ?? ''}`);
    } else if (row.holder !== null) {
      const person = nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase();
      seenHolders.add(`${unitKey}|${person}`);
    }
  }
  const out = [...primary];
  for (const row of supplemental) {
    const unitKey = `${row.unit.name.toLowerCase()}|${row.unit.kind ?? ''}`;
    if (row.vacant === true) {
      const key = `${unitKey}|${row.termEnd ?? ''}`;
      if (seenVacants.has(key)) continue;
      out.push(row);
      continue;
    }
    if (row.holder === null) continue;
    const person = nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase();
    const key = `${unitKey}|${person}`;
    if (seenHolders.has(key)) continue;
    seenHolders.add(key);
    out.push(row);
  }
  return out;
}

// --- 5. Pennsylvania: Beaver County 2026 Government Directory PDF ---

export function parsePaBeaverDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;

  for (const page of pages) {
    // Close active municipality at each new page so a missed heading never bleeds into the prior unit.
    currentUnit = null;
    currentOffice = null;

    for (let idx = 0; idx < page.length; idx += 1) {
      const row = page[idx];
      if (row === undefined) continue;
      const fullLine = words(row.map((it) => it.str).join(' '));
      if (fullLine === '') continue;

      // Close section immediately when major non-municipal sections start (but NOT on `School District: Aliquippa` metadata line!).
      if (
        /^(?:SCHOOL\s+DISTRICTS|Beaver\s+County\s+School\s+Districts?|County\s+Officials|Magisterial\s+District)/u.test(
          fullLine,
        )
      ) {
        currentUnit = null;
        currentOffice = null;
        continue;
      }

      let unitHeading = parseMunicipalityHeading(fullLine);
      if (unitHeading === null && row[0] !== undefined && row[0].x >= 60 && idx + 1 < page.length) {
        const nextRow = page[idx + 1];
        const nextLine = nextRow ? words(nextRow.map((it) => it.str).join(' ')) : '';
        if (
          nextLine !== '' &&
          (STANDALONE_MUNI_KIND_RE.test(nextLine) || STANDALONE_MUNI_PREFIX_RE.test(fullLine))
        ) {
          const joinedHeading = parseMunicipalityHeading(`${fullLine} ${nextLine}`);
          if (joinedHeading !== null) {
            unitHeading = joinedHeading;
            idx += 1;
          }
        }
      }
      if (unitHeading !== null && row[0] !== undefined && row[0].x >= 60) {
        currentUnit = unitHeading;
        currentOffice = null;
        continue;
      }

      if (currentUnit === null) continue;

      // Read ONLY column 1 (x < 140: Name/Heading) and columns 4-5 (x >= 290: Party & Term Expires).
      // Columns 2-3 (Address & Telephone, x 140..290) are NEVER read!
      const col1 = words(
        row
          .filter((it) => it.x < 140)
          .map((it) => it.str)
          .join(' '),
      );
      const rightMeta = words(
        row
          .filter((it) => it.x >= 290)
          .map((it) => it.str)
          .join(' '),
      );

      if (col1 === '') continue;
      if (
        /^(?:Name|All\s+addresses|All\s+phone|General\s+Meeting|Work\s+Session|Elected\s*&)/iu.test(
          col1,
        )
      ) {
        continue;
      }

      // Check office heading lines (ending with `:` or matching exact headings).
      if (col1.endsWith(':') && rightMeta === '') {
        const heading = col1.slice(0, -1).trim();
        if (/^Mayor(?:\/Council\s+(?:President|Chair(?:man|person)?))?$/iu.test(heading)) {
          currentOffice =
            currentUnit.kind === 'borough' || currentUnit.kind === 'city'
              ? { officeTitle: 'Mayor', bodyName: null }
              : null;
        } else if (
          /^Council(?:\s*(?:[-–—]\s*)?(?:President|Vice[- ]?President|Chair(?:man|person)?|Members?))?$/iu.test(
            heading,
          )
        ) {
          currentOffice =
            currentUnit.kind === 'borough' || currentUnit.kind === 'city'
              ? {
                  officeTitle: 'Councilmember',
                  bodyName: currentUnit.kind === 'borough' ? 'Borough Council' : 'City Council',
                }
              : null;
        } else if (/^Supervisors?$/iu.test(heading)) {
          // Pennsylvania boroughs and cities never have a Board of Supervisors.
          currentOffice =
            currentUnit.kind === 'township'
              ? { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' }
              : null;
        } else if (/^Commissioners?$/iu.test(heading)) {
          currentOffice =
            currentUnit.kind === 'township'
              ? { officeTitle: 'Commissioner', bodyName: 'Board of Commissioners' }
              : null;
        } else if (/^Treasurer$/iu.test(heading)) {
          currentOffice = { officeTitle: 'Treasurer', bodyName: null };
        } else if (/^Controller$/iu.test(heading)) {
          currentOffice = { officeTitle: 'Controller', bodyName: null };
        } else if (/^Tax\s+Collector$/iu.test(heading)) {
          currentOffice = { officeTitle: 'Tax Collector', bodyName: null };
        } else if (/^(?:Elected\s+|Board\s+of\s+|Township\s+)?Auditors?$/iu.test(heading)) {
          currentOffice = { officeTitle: 'Auditor', bodyName: null };
        } else if (/^Constables?$/iu.test(heading)) {
          currentOffice = { officeTitle: 'Constable', bodyName: null };
        } else {
          // Immediately close on Solicitor:, Engineer:, Secretary:, Wage-Tax Collector:, Manager:, etc.!
          currentOffice = null;
        }
        continue;
      }

      if (currentOffice === null) continue;
      if (/\bAppt\.?\b/iu.test(rightMeta)) continue;

      const termEnd = parseShortTermEnd(rightMeta);
      if (termEnd === null) continue;
      if (!isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) continue;

      let seat: string | null = null;
      let nameRaw = col1;
      const wardPrefix =
        /^(?:(First|Second|Third|Fourth|Fifth|Sixth|\d+(?:st|nd|rd|th)?)\s+Ward)\s*:\s*(.+)$/iu.exec(
          col1,
        );
      if (wardPrefix?.[1] !== undefined && wardPrefix[2] !== undefined) {
        const ordMap: Record<string, string> = {
          first: '1',
          second: '2',
          third: '3',
          fourth: '4',
          fifth: '5',
          sixth: '6',
        };
        const num = ordMap[wardPrefix[1].toLowerCase()] ?? wardPrefix[1].replace(/\D+/gu, '');
        seat = `Ward ${num}`;
        nameRaw = wardPrefix[2];
      }

      const holder = cleanPersonName(nameRaw);
      if (holder === null) continue;

      const party = normalizeParty(/\b([RDIL])\b/u.exec(rightMeta)?.[1] ?? null);
      const dedupeKey = `${currentUnit.name.toLowerCase()}|${currentUnit.kind}|${currentOffice.officeTitle}|${seat ?? ''}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: { state: 'PA', name: currentUnit.name, kind: currentUnit.kind, county: 'Beaver' },
          officeTitle: currentOffice.officeTitle,
          bodyName: currentOffice.bodyName,
          seat,
          holder,
          party,
          termEnd: `${termEnd}-12-31`.slice(0, 10),
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Beaver County',
              `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
              currentOffice.officeTitle,
              seat,
              holder.full,
              party,
              `term ends ${termEnd}`,
            ]
              .filter((p): p is string => p !== null)
              .join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }

  const auditorLines: string[] = [];
  for (const page of pages) {
    for (const row of page) {
      // Keep municipality headings (x >= 60 on heading-only lines) and col1/col4-5 while dropping
      // address & telephone columns (140 <= x < 290) before running the township auditor reader.
      const fullLine = words(row.map((it) => it.str).join(' '));
      if (fullLine === '') continue;
      if (parseMunicipalityHeading(fullLine) !== null) {
        auditorLines.push(fullLine);
        continue;
      }
      const left = words(
        row
          .filter((it) => it.x < 140)
          .map((it) => it.str)
          .join(' '),
      );
      const right = words(
        row
          .filter((it) => it.x >= 290)
          .map((it) => it.str)
          .join(' '),
      );
      const year = /\b(20\d{2})\b/u.exec(right)?.[1] ?? '';
      const safe = words(`${left} ${year}`);
      if (safe !== '') auditorLines.push(safe);
    }
  }
  const supplemental = parsePaDottedAuditorsLines(
    auditorLines,
    {
      directory: entry.directory,
      county: entry.county,
      sourceUrl,
      readOn,
      asOf: entry.edition_date,
    },
    { emitVacancies: true },
  );
  return mergeSupplementalTownshipAuditors(rows, supplemental);
}

// --- 6. Pennsylvania: Centre County 2026 Municipal Directory PDF ---

export function parsePaCentreDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;

  for (const page of pages) {
    for (const row of page) {
      const fullLine = words(row.map((it) => it.str).join(' '));
      if (fullLine === '') continue;

      // Centre prints municipal headings like `BELLEFONTE BOROUGH COUNCIL` or `BENNER TOWNSHIP`.
      if (
        /^[A-Z][A-Z .'-]+\s+(?:BOROUGH|TOWNSHIP)(?:\s+(?:COUNCIL|SUPERVISORS?))?$/u.test(fullLine)
      ) {
        const parsed = parseMunicipalityHeading(
          fullLine.replace(/\s+(?:COUNCIL|SUPERVISORS?)$/iu, ''),
        );
        if (parsed !== null) {
          currentUnit = parsed;
          continue;
        }
      }

      if (currentUnit === null) continue;

      // Drop address/phone columns (`x >= 215`).
      const left = words(
        row
          .filter((it) => it.x < 215)
          .map((it) => it.str)
          .join(' '),
      );
      if (left === '') continue;

      // Centre prints `Name, Constable`, `Name, Mayor`, `Name, Tax Collector`.
      const nameRole = /^(.+?),\s+(Constable|Mayor|Tax\s+Collector)$/iu.exec(left);
      if (nameRole?.[1] !== undefined && nameRole[2] !== undefined) {
        const roleRaw = nameRole[2].toLowerCase();
        const officeTitle =
          roleRaw === 'constable' ? 'Constable' : roleRaw === 'mayor' ? 'Mayor' : 'Tax Collector';
        const holder = cleanPersonName(nameRole[1]);
        if (holder === null) continue;
        const key = `${currentUnit.name.toLowerCase()}|${currentUnit.kind}|${officeTitle}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push(
          directoryRow({
            directory: entry.directory,
            unit: { state: 'PA', name: currentUnit.name, kind: currentUnit.kind, county: 'Centre' },
            officeTitle,
            holder,
            selection: 'elected',
            sourceUrl,
            quote: words(
              [
                'Centre County',
                `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
                officeTitle,
                holder.full,
              ].join(' | '),
            ),
            readOn,
            asOf: entry.edition_date,
          }),
        );
      }
    }
  }

  const supplemental = parsePaCentreAuditorsLines(pdfPagesToTextLines(pages), {
    directory: entry.directory,
    county: entry.county,
    sourceUrl,
    readOn,
    asOf: entry.edition_date,
  });
  return mergeSupplementalTownshipAuditors(rows, supplemental);
}

// --- 7. Pennsylvania: Pike County 2026 Officials Directory PDF ---

export function parsePaPikeDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;

  for (const page of pages) {
    for (const row of page) {
      const fullLine = words(row.map((it) => it.str).join(' '));
      if (fullLine === '') continue;

      if (/^[A-Z][A-Z .'-]+\s+(?:TOWNSHIP|BOROUGH)$/u.test(fullLine)) {
        const parsed = parseMunicipalityHeading(fullLine);
        if (parsed !== null) {
          currentUnit = parsed;
          currentOffice = null;
          continue;
        }
      }

      if (currentUnit === null) continue;

      if (/^(?:TOWNSHIP\s+)?SUPERVISORS?$/iu.test(fullLine)) {
        currentOffice = { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' };
        continue;
      }
      if (/^(?:BOROUGH\s+)?COUNCIL$/iu.test(fullLine)) {
        currentOffice = { officeTitle: 'Councilmember', bodyName: 'Borough Council' };
        continue;
      }
      if (/^MAYOR$/iu.test(fullLine)) {
        currentOffice = { officeTitle: 'Mayor', bodyName: null };
        continue;
      }
      if (/^TAX\s+COLLECTOR$/iu.test(fullLine)) {
        currentOffice = { officeTitle: 'Tax Collector', bodyName: null };
        continue;
      }
      if (/^AUDITORS?$/iu.test(fullLine)) {
        currentOffice = { officeTitle: 'Auditor', bodyName: null };
        continue;
      }
      if (/^CONSTABLES?$/iu.test(fullLine)) {
        currentOffice = { officeTitle: 'Constable', bodyName: null };
        continue;
      }
      if (
        /^(?:HISTORIAN|MAGISTERIAL\s+DISTRICT|MUNICIPAL\s+POLLING|SOLICITOR|SECRETARY|ENGINEER|ZONING|PLANNING|SEWAGE|EMERGENCY|TAX\s+ASSESSOR|ASSESSOR|NAME\s+CONTACT)/iu.test(
          fullLine,
        )
      ) {
        currentOffice = null;
        continue;
      }

      if (currentOffice === null) continue;

      // Read ONLY col 1 (x < 215: Name) and col 4 (x >= 420: Term Expires). Drop Contact Info (215..330)!
      const nameCol = words(
        row
          .filter((it) => it.x < 215)
          .map((it) => it.str)
          .join(' '),
      );
      const termCol = words(
        row
          .filter((it) => it.x >= 420)
          .map((it) => it.str)
          .join(' '),
      );
      if (nameCol === '' || termCol === '') continue;
      const termEnd = parseShortTermEnd(termCol);
      if (termEnd === null) continue;
      if (!isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) continue;

      const holder = cleanPersonName(nameCol);
      if (holder === null) continue;

      const key = `${currentUnit.name.toLowerCase()}|${currentUnit.kind}|${currentOffice.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: { state: 'PA', name: currentUnit.name, kind: currentUnit.kind, county: 'Pike' },
          officeTitle: currentOffice.officeTitle,
          bodyName: currentOffice.bodyName,
          holder,
          termEnd,
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Pike County',
              `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
              currentOffice.officeTitle,
              holder.full,
              `term ends ${termEnd}`,
            ].join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }

  return rows;
}

// --- 8. Pennsylvania: Lebanon County 2026 Public Officials Directory PDF ---

export function parsePaLebanonDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;

  for (const page of pages) {
    for (const row of page) {
      const fullLine = words(row.map((it) => it.str).join(' '));
      if (fullLine === '') continue;

      if (/^[A-Z][A-Z .'-]+\s+(?:TOWNSHIP|BOROUGH|CITY)$/u.test(fullLine)) {
        const parsed = parseMunicipalityHeading(fullLine);
        if (parsed !== null) {
          currentUnit = parsed;
          currentOffice = null;
          continue;
        }
      }

      if (currentUnit === null) continue;

      if (/^Constable:?$/iu.test(fullLine)) {
        currentOffice = { officeTitle: 'Constable', bodyName: null };
        continue;
      }
      if (/^Mayor:(?:\s*\(|$)|^Mayor$/iu.test(fullLine)) {
        currentOffice =
          currentUnit.kind === 'borough' || currentUnit.kind === 'city'
            ? { officeTitle: 'Mayor', bodyName: null }
            : null;
        continue;
      }
      if (/^Supervisors?:(?:\s*\(|$)/iu.test(fullLine)) {
        currentOffice =
          currentUnit.kind === 'township'
            ? { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' }
            : null;
        continue;
      }
      if (/^(?:Borough\s+|City\s+)?Council:(?:\s*\(|$)/iu.test(fullLine)) {
        currentOffice =
          currentUnit.kind === 'borough' || currentUnit.kind === 'city'
            ? {
                officeTitle: 'Councilmember',
                bodyName: currentUnit.kind === 'borough' ? 'Borough Council' : 'City Council',
              }
            : null;
        continue;
      }
      if (/^Tax\s+Collector:?$/iu.test(fullLine)) {
        currentOffice = { officeTitle: 'Tax Collector', bodyName: null };
        continue;
      }
      if (/^(?:Elected\s+|Board\s+of\s+|Township\s+)?Auditors?:?$/iu.test(fullLine)) {
        currentOffice = { officeTitle: 'Auditor', bodyName: null };
        continue;
      }
      // Close the active office on ANY other heading line (colon-terminated/prefixed headings or
      // standalone non-elected office/agency headings) so appointed staff, agencies, and federal/state
      // officials can never bleed into the previous elected office.
      if (
        /^[A-Za-z][A-Za-z0-9 &/'.,()-]{1,50}:(?:\s|$)/u.test(fullLine) ||
        /^(?:United\s+States\s+Congress|State\s+(?:Senator|Representative)|Magisterial\s+District|School\s+District|EMA\s+Coordinator|Emergency\s+Management|Sewage\s+(?:Tap-?On|Enforcement)|Building\s+(?:Permit|Inspector)|Code\s+Enforcement|Zoning|Planning|Solicitor|Engineer|Roadmaster|Police|Fire|Secretary|Manager|Treasurer|Controller|Parks|Recreation|Sewer|Water|Authority|Municipal\s+Office|Office\s+Hours|Meeting|Population|E-?Mail|Website|Fax)/iu.test(
          fullLine,
        )
      ) {
        currentOffice = null;
        continue;
      }

      if (currentOffice === null) continue;
      // Reject Lebanon's explicit "elected in 2021, but never sworn in" and Vacant markers.
      if (INELIGIBLE_HOLDER_RE.test(fullLine)) continue;
      if (/^(?:Township|Borough|City)\s+(?:Bldg|Building|Office|Hall)/iu.test(fullLine)) continue;
      if (/^\d{1,3}$/u.test(fullLine)) continue;

      const holder = cleanPersonName(fullLine);
      if (holder === null) continue;

      const key = `${currentUnit.name.toLowerCase()}|${currentUnit.kind}|${currentOffice.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: { state: 'PA', name: currentUnit.name, kind: currentUnit.kind, county: 'Lebanon' },
          officeTitle: currentOffice.officeTitle,
          bodyName: currentOffice.bodyName,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Lebanon County',
              `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
              currentOffice.officeTitle,
              holder.full,
            ].join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }

  const supplemental = parsePaDottedAuditorsLines(
    pdfPagesToTextLines(pages),
    {
      directory: entry.directory,
      county: entry.county,
      sourceUrl,
      readOn,
      asOf: entry.edition_date,
    },
    { emitVacancies: false },
  );
  return mergeSupplementalTownshipAuditors(rows, supplemental);
}

// --- 9. Pennsylvania: Juniata County Directory PDF ---

export function parsePaJuniataDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;

  for (const page of pages) {
    for (let idx = 0; idx < page.length; idx += 1) {
      const row = page[idx];
      if (row === undefined) continue;
      const fullLine = words(row.map((it) => it.str).join(' '));
      const col1 = words(
        row
          .filter((it) => it.x < 150)
          .map((it) => it.str)
          .join(' '),
      );
      const col2 = words(
        row
          .filter((it) => it.x >= 150 && it.x < 245)
          .map((it) => it.str)
          .join(' '),
      );
      if (fullLine === '') continue;

      let unitHeading = /\d{3}[-.]\d{4}/u.test(fullLine)
        ? null
        : parseMunicipalityHeading(fullLine);
      if (unitHeading === null && !/\d{3}[-.]\d{4}/u.test(fullLine) && idx + 1 < page.length) {
        const nextRow = page[idx + 1];
        const nextLine = nextRow ? words(nextRow.map((it) => it.str).join(' ')) : '';
        if (
          nextLine !== '' &&
          !/\d{3}[-.]\d{4}/u.test(nextLine) &&
          (STANDALONE_MUNI_KIND_RE.test(nextLine) || STANDALONE_MUNI_PREFIX_RE.test(fullLine))
        ) {
          const joinedHeading = parseMunicipalityHeading(`${fullLine} ${nextLine}`);
          if (joinedHeading !== null) {
            unitHeading = joinedHeading;
            idx += 1;
          }
        }
      }
      if (unitHeading !== null) {
        currentUnit = unitHeading;
        currentOffice = null;
        continue;
      }
      if (col1 === '') continue;
      if (currentUnit === null) continue;

      if (/^Title$/iu.test(col2)) {
        if (/^Constable$/iu.test(col1)) {
          currentOffice = { officeTitle: 'Constable', bodyName: null };
        } else if (/^Supervisors?$/iu.test(col1)) {
          currentOffice =
            currentUnit.kind === 'township'
              ? { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' }
              : null;
        } else if (/^Council$/iu.test(col1)) {
          currentOffice =
            currentUnit.kind === 'borough' || currentUnit.kind === 'city'
              ? { officeTitle: 'Councilmember', bodyName: 'Borough Council' }
              : null;
        } else if (/^Mayor$/iu.test(col1)) {
          currentOffice =
            currentUnit.kind === 'borough' || currentUnit.kind === 'city'
              ? { officeTitle: 'Mayor', bodyName: null }
              : null;
        } else if (/^Tax\s+Collector$/iu.test(col1)) {
          currentOffice = { officeTitle: 'Tax Collector', bodyName: null };
        } else if (/^Auditors?$/iu.test(col1)) {
          currentOffice = { officeTitle: 'Auditor', bodyName: null };
        } else {
          currentOffice = null;
        }
        continue;
      }

      if (currentOffice === null) continue;
      if (/^Juniata\s+County\s+Directory/iu.test(col1)) continue;
      if (
        col2 !== '' &&
        !/^(?:Constable|Supervisor|Chairman|Vice-?chairman|Mayor|Council|President|Vice-?President|Tax\s+Collector|Auditor)$/iu.test(
          col2,
        )
      ) {
        continue;
      }

      const holder = cleanPersonName(col1);
      if (holder === null) continue;
      const key = `${currentUnit.name.toLowerCase()}|${currentUnit.kind}|${currentOffice.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: { state: 'PA', name: currentUnit.name, kind: currentUnit.kind, county: 'Juniata' },
          officeTitle: currentOffice.officeTitle,
          bodyName: currentOffice.bodyName,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Juniata County',
              `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
              currentOffice.officeTitle,
              holder.full,
            ].join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }

  return rows;
}

// --- 10. Pennsylvania: Snyder County 2026 Two-Column Directory PDF ---

export function parsePaSnyderDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let inConstableBlock = false;

  for (const page of pages) {
    const leftLines: string[] = [];
    const rightLines: string[] = [];
    for (const row of page) {
      const { left, right } = splitRowColumns(row, 310);
      if (left !== '') leftLines.push(left);
      if (right !== '') rightLines.push(right);
    }

    for (const line of [...leftLines, ...rightLines]) {
      if (/^[A-Z][A-Z .'-]+\s+(?:BOROUGH|TOWNSHIP)$/u.test(line)) {
        const parsed = parseMunicipalityHeading(line);
        if (parsed !== null) {
          currentUnit = parsed;
          inConstableBlock = false;
          continue;
        }
      }
      if (currentUnit === null) continue;

      if (/^Constable:?$/iu.test(line)) {
        inConstableBlock = true;
        continue;
      }

      // Drop expired 12/26 rows explicitly (`order.csv`: "Printed ends of 12/26 in the Snyder book are over").
      const printedTerm = parseShortTermEnd(line);
      if (
        printedTerm !== null &&
        !isTermCurrentForElection(printedTerm, entry.last_election_date, readOn)
      ) {
        continue;
      }

      if (inConstableBlock) {
        const wardLine = /^([A-Za-z .'-]+?)\s*#(\d+)\s*[-–—]\s*(.+)$/u.exec(line);
        if (wardLine?.[2] !== undefined && wardLine[3] !== undefined) {
          const holder = cleanPersonName(wardLine[3]);
          if (holder !== null) {
            const seat = `Ward ${wardLine[2]}`;
            const key = `${currentUnit.name.toLowerCase()}|${seat}|${holder.full.toLowerCase()}`;
            if (!seen.has(key)) {
              seen.add(key);
              rows.push(
                directoryRow({
                  directory: entry.directory,
                  unit: {
                    state: 'PA',
                    name: currentUnit.name,
                    kind: currentUnit.kind,
                    county: 'Snyder',
                  },
                  officeTitle: 'Constable',
                  seat,
                  holder,
                  selection: 'elected',
                  sourceUrl,
                  quote: words(
                    ['Snyder County', currentUnit.name, seat, 'Constable', holder.full].join(' | '),
                  ),
                  readOn,
                  asOf: entry.edition_date,
                }),
              );
            }
          }
          continue;
        }
        inConstableBlock = false;
      }

      const inline = /^(.+?),\s+(Constable|Tax\s+Collector)$/iu.exec(line);
      if (inline?.[1] !== undefined && inline[2] !== undefined) {
        const officeTitle = /^constable$/iu.test(inline[2]) ? 'Constable' : 'Tax Collector';
        const holder = cleanPersonName(inline[1]);
        if (holder === null) continue;
        const key = `${currentUnit.name.toLowerCase()}|${officeTitle}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(
          directoryRow({
            directory: entry.directory,
            unit: { state: 'PA', name: currentUnit.name, kind: currentUnit.kind, county: 'Snyder' },
            officeTitle,
            holder,
            selection: 'elected',
            sourceUrl,
            quote: words(['Snyder County', currentUnit.name, officeTitle, holder.full].join(' | ')),
            readOn,
            asOf: entry.edition_date,
          }),
        );
      }
    }
  }

  return rows;
}

// --- 11. Pennsylvania: Armstrong County Municipal Directory PDF ---

// Armstrong's heading font encodes printable ASCII with a constant -29 glyph-index shift
// (e.g. `%XUUHOO 7RZQVKLS` -> `Burrell Township`, `'D\WRQ %RURXJK` -> `Dayton Borough`).
function decodeArmstrongHeadingToken(raw: string): string {
  if (!/[%&'()*+,\-./0-9;:<=>?@\\[\]^_]/u.test(raw)) return raw;
  let shifted = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 32) {
      shifted += ' ';
    } else {
      const next = code + 29;
      shifted += next >= 32 && next <= 126 ? String.fromCharCode(next) : raw.charAt(i);
    }
  }
  return /^[A-Za-z .'-]+$/u.test(shifted) ? shifted : raw;
}

export function parsePaArmstrongDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;

  for (const page of pages) {
    for (const row of page) {
      const fullLine = words(row.map((it) => it.str).join(' '));
      if (fullLine === '') continue;

      const decodedHeading = words(
        row.map((it) => decodeArmstrongHeadingToken(words(it.str))).join(' '),
      );
      const rawUnitHeading =
        parseMunicipalityHeading(fullLine) ?? parseMunicipalityHeading(decodedHeading);
      const unitHeading =
        rawUnitHeading !== null && !/\b(?:township|borough|city)\b/iu.test(rawUnitHeading.name)
          ? rawUnitHeading
          : null;
      if (unitHeading !== null && row[0] !== undefined && row[0].x >= 120) {
        currentUnit = unitHeading;
        currentOffice = null;
        continue;
      }
      if (currentUnit === null) continue;

      // Drop address & phone columns (`175..450`), keep ONLY col 1 (x < 175) and Term (x >= 455).
      const col1 = words(
        row
          .filter((it) => it.x < 175)
          .map((it) => it.str)
          .join(' '),
      );
      const termCol = words(
        row
          .filter((it) => it.x >= 455)
          .map((it) => it.str)
          .join(' '),
      );
      if (col1 === '') continue;

      if (termCol === '' || /^Ten[nm]|Term$/iu.test(termCol)) {
        if (/^Constable$/iu.test(col1)) {
          currentOffice = { officeTitle: 'Constable', bodyName: null };
          continue;
        }
        if (/^Mayor$/iu.test(col1)) {
          currentOffice = { officeTitle: 'Mayor', bodyName: null };
          continue;
        }
        if (/^Council\s+Membe/iu.test(col1)) {
          currentOffice = { officeTitle: 'Councilmember', bodyName: 'Borough Council' };
          continue;
        }
        if (/^Board\s+of\s+Supervisors?$/iu.test(col1) || /^Supervisors?$/iu.test(col1)) {
          currentOffice = { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' };
          continue;
        }
        if (/^Auditors?$/iu.test(col1)) {
          currentOffice = { officeTitle: 'Auditor', bodyName: null };
          continue;
        }
        if (/^Tax\s+Collector$/iu.test(col1)) {
          currentOffice = { officeTitle: 'Tax Collector', bodyName: null };
          continue;
        }
        if (
          /^(?:Administrative|Solicitor|Zoning|Secretary|Engineer|Planning|Manager|Police|Sewage|Emergency|Code)/iu.test(
            col1,
          )
        ) {
          currentOffice = null;
          continue;
        }
      }

      if (currentOffice === null) continue;
      const termEnd = parseShortTermEnd(termCol);
      if (termEnd === null) continue;
      if (!isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) continue;

      const holder = cleanPersonName(col1);
      if (holder === null) continue;

      const key = `${currentUnit.name.toLowerCase()}|${currentUnit.kind}|${currentOffice.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: {
            state: 'PA',
            name: currentUnit.name,
            kind: currentUnit.kind,
            county: 'Armstrong',
          },
          officeTitle: currentOffice.officeTitle,
          bodyName: currentOffice.bodyName,
          holder,
          termEnd: `${termEnd}-12-31`.slice(0, 10),
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Armstrong County',
              `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
              currentOffice.officeTitle,
              holder.full,
              `term ends ${termEnd}`,
            ].join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }

  return rows;
}

// --- 12-14. Pennsylvania: Wyoming PDF, Venango HTML, Monroe HTML Tax Collectors ---

export function parsePaWyomingTaxCollectorsPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    for (const row of page) {
      const unitCol = words(
        row
          .filter((it) => it.x < 190)
          .map((it) => it.str)
          .join(' '),
      );
      const nameCol = words(
        row
          .filter((it) => it.x >= 215 && it.x < 390)
          .map((it) => it.str)
          .join(' '),
      );
      if (unitCol === '' || nameCol === '') continue;
      const unit = parseMunicipalityHeading(unitCol);
      if (unit === null) continue;
      const holder = cleanPersonName(nameCol);
      if (holder === null) continue;
      const key = `${unit.name.toLowerCase()}|${unit.kind}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: { state: 'PA', name: unit.name, kind: unit.kind, county: 'Wyoming' },
          officeTitle: 'Tax Collector',
          holder,
          termEnd: '2030-01-01',
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Wyoming County',
              `${unit.name} ${normalizeCase(unit.kind)}`,
              'Tax Collector',
              holder.full,
            ].join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }
  return rows;
}

export function parsePaVenangoTaxCollectorsHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  $('script, style, noscript, nav, header, footer').remove();
  const lines = $('body')
    .text()
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (let i = 0; i + 1 < lines.length; i++) {
    const unit = parseMunicipalityHeading(lines[i] ?? '');
    if (unit === null) continue;
    const next = lines[i + 1] ?? '';
    const holder = cleanPersonName(next);
    if (holder === null) continue;
    const key = `${unit.name.toLowerCase()}|${unit.kind}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(
      directoryRow({
        directory: entry.directory,
        unit: { state: 'PA', name: unit.name, kind: unit.kind, county: 'Venango' },
        officeTitle: 'Tax Collector',
        holder,
        selection: 'elected',
        sourceUrl,
        quote: words(
          [
            'Venango County',
            `${unit.name} ${normalizeCase(unit.kind)}`,
            'Tax Collector',
            holder.full,
          ].join(' | '),
        ),
        readOn,
      }),
    );
  }
  return rows;
}

export function parsePaMonroeMunicipalitiesHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  $('script, style, noscript, nav, header, footer').remove();
  const lines = $('body')
    .text()
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;

  for (const line of lines) {
    const unit = parseMunicipalityHeading(line);
    if (unit !== null) {
      currentUnit = unit;
      continue;
    }
    if (currentUnit === null) continue;
    const tc = /^Tax\s+Collector:\s*(.+)$/iu.exec(line);
    if (tc?.[1] === undefined) continue;
    const holder = cleanPersonName(tc[1]);
    if (holder === null) continue;
    const key = `${currentUnit.name.toLowerCase()}|${currentUnit.kind}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(
      directoryRow({
        directory: entry.directory,
        unit: { state: 'PA', name: currentUnit.name, kind: currentUnit.kind, county: 'Monroe' },
        officeTitle: 'Tax Collector',
        holder,
        selection: 'elected',
        sourceUrl,
        quote: words(
          [
            'Monroe County',
            `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
            'Tax Collector',
            holder.full,
          ].join(' | '),
        ),
        readOn,
      }),
    );
  }
  return rows;
}

// --- 15. New Jersey: Ocean County Clerk Elected School Board Members PDF ---

export function parseNjOceanSchoolPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    for (const row of page) {
      const distCol = words(
        row
          .filter((it) => it.x < 355)
          .map((it) => it.str)
          .join(' '),
      );
      const officeCol = words(
        row
          .filter((it) => it.x >= 355 && it.x < 500)
          .map((it) => it.str)
          .join(' '),
      );
      const termCol = words(
        row
          .filter((it) => it.x >= 500 && it.x < 580)
          .map((it) => it.str)
          .join(' '),
      );
      const holderCol = words(
        row
          .filter((it) => it.x >= 580)
          .map((it) => it.str)
          .join(' '),
      );

      if (distCol === '' || officeCol === '' || holderCol === '') continue;
      if (/^SCHOOL\s+DIST/iu.test(distCol) || /^OFFICE$/iu.test(officeCol)) continue;

      const termYear = /\b(20\d{2})\b/u.exec(termCol)?.[1] ?? null;
      const termEnd = termYear !== null ? `${termYear}-12-31` : null;
      if (
        termEnd !== null &&
        !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)
      ) {
        continue;
      }

      // Regional boards print the constituent town in brackets (`CENTRAL REGIONAL [BERKELEY]`).
      const bracketMatch = /\[([^\]]+)\]/u.exec(distCol);
      const seat = bracketMatch?.[1] !== undefined ? normalizeCase(words(bracketMatch[1])) : null;
      const cleanDist = words(distCol.replace(/\[[^\]]*\]/gu, '').replace(/\s*-\s*www\..*$/iu, ''));
      if (cleanDist === '') continue;
      const districtName = /school\s+district|regional/iu.test(cleanDist)
        ? normalizeCase(cleanDist)
        : `${normalizeCase(cleanDist)} School District`;

      const holder = cleanPersonName(holderCol);
      if (holder === null) continue;

      const role = /^president$/iu.test(officeCol)
        ? 'President'
        : /^vice[- ]?president$/iu.test(officeCol)
          ? 'Vice President'
          : null;

      const key = `${districtName.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: { state: 'NJ', name: districtName, kind: 'school_district', county: 'Ocean' },
          officeTitle: 'Board of Education Member',
          bodyName: 'Board of Education',
          seat,
          role,
          holder,
          termEnd,
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Ocean County',
              districtName,
              seat,
              officeCol,
              holder.full,
              termEnd ? `term ends ${termEnd}` : null,
            ]
              .filter((p): p is string => p !== null)
              .join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }

  return rows;
}

// --- 16. New Jersey: Ocean County Clerk Municipal Elected Officials PDF ---

const NJ_OCEAN_MUNICIPALITIES: Readonly<
  Record<string, { readonly name: string; readonly kind: DirectoryUnitKind }>
> = {
  barnegat: { name: 'Barnegat', kind: 'township' },
  'barnegat light': { name: 'Barnegat Light', kind: 'borough' },
  'bay head': { name: 'Bay Head', kind: 'borough' },
  'beach haven': { name: 'Beach Haven', kind: 'borough' },
  beachwood: { name: 'Beachwood', kind: 'borough' },
  berkeley: { name: 'Berkeley', kind: 'township' },
  brick: { name: 'Brick', kind: 'township' },
  eagleswood: { name: 'Eagleswood', kind: 'township' },
  'harvey cedars': { name: 'Harvey Cedars', kind: 'borough' },
  'island heights': { name: 'Island Heights', kind: 'borough' },
  jackson: { name: 'Jackson', kind: 'township' },
  lacey: { name: 'Lacey', kind: 'township' },
  lakehurst: { name: 'Lakehurst', kind: 'borough' },
  lakewood: { name: 'Lakewood', kind: 'township' },
  lavallette: { name: 'Lavallette', kind: 'borough' },
  'little egg harbor': { name: 'Little Egg Harbor', kind: 'township' },
  'long beach': { name: 'Long Beach', kind: 'township' },
  manchester: { name: 'Manchester', kind: 'township' },
  mantoloking: { name: 'Mantoloking', kind: 'borough' },
  ocean: { name: 'Ocean', kind: 'township' },
  'ocean gate': { name: 'Ocean Gate', kind: 'borough' },
  'pine beach': { name: 'Pine Beach', kind: 'borough' },
  plumsted: { name: 'Plumsted', kind: 'township' },
  'point pleasant': { name: 'Point Pleasant', kind: 'borough' },
  'point pleasant beach': { name: 'Point Pleasant Beach', kind: 'borough' },
  'seaside heights': { name: 'Seaside Heights', kind: 'borough' },
  'seaside park': { name: 'Seaside Park', kind: 'borough' },
  'ship bottom': { name: 'Ship Bottom', kind: 'borough' },
  'south toms river': { name: 'South Toms River', kind: 'borough' },
  stafford: { name: 'Stafford', kind: 'township' },
  'surf city': { name: 'Surf City', kind: 'borough' },
  'toms river': { name: 'Toms River', kind: 'township' },
  tuckerton: { name: 'Tuckerton', kind: 'borough' },
};

export function parseNjOceanMunicipalPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;

  for (const page of pages) {
    for (const row of page) {
      const officeCol = words(
        row
          .filter((it) => it.x < 200)
          .map((it) => it.str)
          .join(' '),
      );
      const termCol = words(
        row
          .filter((it) => it.x >= 200 && it.x < 260)
          .map((it) => it.str)
          .join(' '),
      );
      const partyCol = words(
        row
          .filter((it) => it.x >= 260 && it.x < 365)
          .map((it) => it.str)
          .join(' '),
      );
      const holderCol = words(
        row
          .filter((it) => it.x >= 365)
          .map((it) => it.str)
          .join(' '),
      );

      if (officeCol !== '' && termCol === '' && holderCol === '') {
        const mapped = NJ_OCEAN_MUNICIPALITIES[officeCol.toLowerCase()];
        if (mapped !== undefined) {
          currentUnit = mapped;
        }
        continue;
      }

      if (currentUnit === null || officeCol === '' || holderCol === '') continue;
      if (/^OFFICE$/iu.test(officeCol)) continue;

      const termYear = /\b(20\d{2})\b/u.exec(termCol)?.[1] ?? null;
      const termEnd = termYear !== null ? `${termYear}-12-31` : null;
      if (
        termEnd !== null &&
        !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)
      ) {
        continue;
      }

      let officeTitle: string | null = null;
      let bodyName: string | null = null;
      let seat: string | null = null;
      if (/^MAYOR$/iu.test(officeCol)) {
        officeTitle = 'Mayor';
      } else if (/TOWNSHIP\s+COMMITTEE/iu.test(officeCol)) {
        officeTitle = 'Township Committee Member';
        bodyName = 'Township Committee';
      } else if (/COUNCIL/iu.test(officeCol)) {
        officeTitle = 'Council Member';
        bodyName = currentUnit.kind === 'borough' ? 'Borough Council' : 'Municipal Council';
        const ward = /\b(Ward\s*\d+|At[- ]Large)\b/iu.exec(officeCol);
        if (ward?.[1] !== undefined) seat = normalizeCase(ward[1]);
      } else if (/COMMISSIONER/iu.test(officeCol)) {
        officeTitle = 'Commissioner';
        bodyName = 'Board of Commissioners';
      }
      if (officeTitle === null) continue;

      const holder = cleanPersonName(holderCol);
      if (holder === null) continue;
      const party = normalizeParty(partyCol);

      const key = `${currentUnit.name.toLowerCase()}|${officeTitle}|${seat ?? ''}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: { state: 'NJ', name: currentUnit.name, kind: currentUnit.kind, county: 'Ocean' },
          officeTitle,
          bodyName,
          seat,
          holder,
          party,
          termEnd,
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Ocean County',
              `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
              officeTitle,
              seat,
              holder.full,
              party,
              termEnd ? `term ends ${termEnd}` : null,
            ]
              .filter((p): p is string => p !== null)
              .join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }

  return rows;
}

// --- 17. New Jersey: Bergen County 2026 4-Column Municipal Directory PDF ---

export function parseNjBergenDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  // Bergen municipal pages lay out 4 vertical columns across landscape spreads (`0..195`, `195..410`, `410..595`, `595+`).
  const bands: readonly (readonly [number, number])[] = [
    [0, 195],
    [195, 410],
    [410, 595],
    [595, 1000],
  ];

  for (const page of pages) {
    for (const [minX, maxX] of bands) {
      const colLines: string[] = [];
      for (const row of page) {
        const text = words(
          row
            .filter((it) => it.x >= minX && it.x < maxX)
            .map((it) => it.str)
            .join(' '),
        );
        if (text !== '') colLines.push(text);
      }

      let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
      let pendingPrefix: DirectoryUnitKind | null = null;
      let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
        null;

      for (const line of colLines) {
        const prefixOnly = /^(Borough|Township|City|Village)\s+of$/iu.exec(line);
        if (prefixOnly?.[1] !== undefined) {
          pendingPrefix = prefixOnly[1].toLowerCase() as DirectoryUnitKind;
          currentUnit = null;
          currentOffice = null;
          continue;
        }
        if (pendingPrefix !== null && /^[A-Z][A-Z .'-]+$/u.test(line)) {
          currentUnit = { name: normalizeCase(line), kind: pendingPrefix };
          pendingPrefix = null;
          currentOffice = null;
          continue;
        }
        pendingPrefix = null;

        const inlineUnit = parseMunicipalityHeading(line);
        if (inlineUnit !== null) {
          currentUnit = inlineUnit;
          currentOffice = null;
          continue;
        }

        if (currentUnit === null) continue;

        // Close municipal elected section immediately at first appointed/staff heading.
        if (
          /^(?:Administrator|Borough\s+Clerk|Township\s+Clerk|City\s+Clerk|Village\s+Clerk|Municipal\s+Clerk|Clerk|Assessor|Attorney|Auditor|Board\s+of\s+Health|Construction|Court\s+Clerk|Emergency|Tax\s+Collector|CFO|Finance|Fire|Police|Engineer|Zoning|Planning)\b/iu.test(
            line,
          )
        ) {
          currentOffice = null;
          continue;
        }

        let rest = line;
        const mayorInline = /^Mayor:\s*(.+)$/iu.exec(line);
        if (mayorInline?.[1] !== undefined) {
          currentOffice = { officeTitle: 'Mayor', bodyName: null };
          rest = mayorInline[1];
        } else {
          const councilInline = /^(?:Council|Committee|Commissioners?):\s*(.+)$/iu.exec(line);
          if (councilInline?.[1] !== undefined) {
            const kindLabel = line.toLowerCase();
            currentOffice = kindLabel.startsWith('committee')
              ? { officeTitle: 'Township Committee Member', bodyName: 'Township Committee' }
              : kindLabel.startsWith('commissioner')
                ? { officeTitle: 'Commissioner', bodyName: 'Board of Commissioners' }
                : {
                    officeTitle: 'Council Member',
                    bodyName:
                      currentUnit.kind === 'borough'
                        ? 'Borough Council'
                        : currentUnit.kind === 'city'
                          ? 'City Council'
                          : 'Municipal Council',
                  };
            rest = councilInline[1];
          }
        }

        if (currentOffice === null) continue;
        // Bergen elected lines ALWAYS carry a 4-digit expiration year (e.g. `(R) 2027`).
        const yearMatch = /\b(20\d{2})\b/u.exec(rest);
        if (yearMatch?.[1] === undefined) continue;
        const termEnd = `${yearMatch[1]}-12-31`;
        if (!isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) continue;

        const party = extractPartyCode(rest);
        const nameWithoutYear = words(rest.replace(/\b20\d{2}\b/gu, ' '));
        const holder = cleanPersonName(nameWithoutYear);
        if (holder === null) continue;

        const key = `${currentUnit.name.toLowerCase()}|${currentOffice.officeTitle}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push(
          directoryRow({
            directory: entry.directory,
            unit: { state: 'NJ', name: currentUnit.name, kind: currentUnit.kind, county: 'Bergen' },
            officeTitle: currentOffice.officeTitle,
            bodyName: currentOffice.bodyName,
            holder,
            party,
            termEnd,
            selection: 'elected',
            sourceUrl,
            quote: words(
              [
                'Bergen County',
                `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
                currentOffice.officeTitle,
                holder.full,
                party,
                `term ends ${termEnd}`,
              ]
                .filter((p): p is string => p !== null)
                .join(' | '),
            ),
            readOn,
            asOf: entry.edition_date,
          }),
        );

        // Single-seat Mayor closes after capturing the mayor line.
        if (currentOffice.officeTitle === 'Mayor') {
          currentOffice = null;
        }
      }
    }
  }

  return rows;
}

// --- 18. New Jersey: Gloucester County 2026 Directory PDF ---

export function parseNjGloucesterDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;
  let pendingRow: {
    readonly unit: { readonly name: string; readonly kind: DirectoryUnitKind };
    readonly office: { readonly officeTitle: string; readonly bodyName: string | null };
    readonly holder: HolderName;
    readonly party: string | null;
  } | null = null;

  const flushPending = (termEnd: string | null) => {
    if (pendingRow === null) return;
    const p = pendingRow;
    pendingRow = null;
    if (termEnd !== null && !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) {
      return;
    }
    const key = `${p.unit.name.toLowerCase()}|${p.office.officeTitle}|${p.holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(
      directoryRow({
        directory: entry.directory,
        unit: { state: 'NJ', name: p.unit.name, kind: p.unit.kind, county: 'Gloucester' },
        officeTitle: p.office.officeTitle,
        bodyName: p.office.bodyName,
        holder: p.holder,
        party: p.party,
        termEnd,
        selection: 'elected',
        sourceUrl,
        quote: words(
          [
            'Gloucester County',
            `${p.unit.name} ${normalizeCase(p.unit.kind)}`,
            p.office.officeTitle,
            p.holder.full,
            p.party,
            termEnd ? `term ends ${termEnd}` : null,
          ]
            .filter((part): part is string => part !== null)
            .join(' | '),
        ),
        readOn,
        asOf: entry.edition_date,
      }),
    );
  };

  for (const page of pages) {
    const pageText = page.map((r) => r.map((it) => it.str).join(' ')).join('\n');
    if (!/MUNICIPAL\s+OFFICES/iu.test(pageText)) continue;

    for (const row of page) {
      const line = words(row.map((it) => it.str).join(' '));
      if (line === '') continue;

      const unitHeading = parseMunicipalityHeading(line);
      if (unitHeading !== null) {
        flushPending(null);
        currentUnit = unitHeading;
        currentOffice = null;
        continue;
      }
      if (currentUnit === null) continue;

      if (/^MAYOR$/iu.test(line)) {
        flushPending(null);
        currentOffice = { officeTitle: 'Mayor', bodyName: null };
        continue;
      }
      if (
        /^MEMBERS\s+OF\s+(?:TOWNSHIP|BOROUGH|CITY)\s+COUNCIL$/iu.test(line) ||
        /^(?:TOWNSHIP|BOROUGH|CITY)\s+COUNCIL$/iu.test(line)
      ) {
        flushPending(null);
        currentOffice = {
          officeTitle: 'Council Member',
          bodyName: currentUnit.kind === 'borough' ? 'Borough Council' : 'Municipal Council',
        };
        continue;
      }
      if (/^(?:MEMBERS\s+OF\s+)?TOWNSHIP\s+COMMITTEE$/iu.test(line)) {
        flushPending(null);
        currentOffice = {
          officeTitle: 'Township Committee Member',
          bodyName: 'Township Committee',
        };
        continue;
      }
      if (
        /^(?:COUNCIL\s+MEETINGS|COMMITTEE\s+MEETINGS|MUNICIPAL\s+ADMINISTRATOR|MUNICIPAL\s+CLERK|CHIEF\s+FINANCE|AUDITOR|SOLICITOR|TAX\s+COLLECTOR|TAX\s+ASSESSOR)/iu.test(
          line,
        )
      ) {
        flushPending(null);
        currentOffice = null;
        continue;
      }

      if (currentOffice === null) continue;

      const termOnly = /^Term\s+Expires\s+(.+)$/iu.exec(line);
      if (termOnly?.[1] !== undefined) {
        flushPending(parseShortTermEnd(termOnly[1]));
        continue;
      }

      flushPending(null);
      const inlineTerm = /\bTerm\s+Expires\s+(.+)$/iu.exec(line);
      const termEnd = inlineTerm?.[1] !== undefined ? parseShortTermEnd(inlineTerm[1]) : null;
      const beforeTerm = inlineTerm !== null ? words(line.slice(0, inlineTerm.index)) : line;
      const party = extractPartyCode(beforeTerm);
      const holder = cleanPersonName(beforeTerm);
      if (holder === null) continue;

      pendingRow = { unit: currentUnit, office: currentOffice, holder, party };
      if (termEnd !== null) flushPending(termEnd);
    }
    flushPending(null);
  }

  return rows;
}

// --- 19. New Jersey: Hunterdon County 2026 Municipal Directory PDF ---

export function parseNjHunterdonMunicipalPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly bodyName: string | null } | null =
    null;

  for (const page of pages) {
    for (const row of page) {
      const line = words(row.map((it) => it.str).join(' '));
      if (line === '') continue;

      if (/^(?:BOROUGH|TOWNSHIP|CITY|TOWN)\s+OF\s+[A-Z]/u.test(line)) {
        const unit = parseMunicipalityHeading(line);
        if (unit !== null) {
          currentUnit = unit;
          currentOffice = null;
          continue;
        }
      }
      if (currentUnit === null) continue;

      // Immediately close elected section on any staff / appointed heading.
      if (
        /^(?:CLERK|ADMINISTRATOR|CFO|TREASURER|TAX\s+ASSESSOR|TAX\s+COLLECTOR|ATTORNEY|AUDITOR|ZONING|BUILDING|CONSTRUCTION|ENGINEER|PLANNING|POLICE|FIRE|OEM|EMERGENCY|COURT|MAGISTRATE|BOARD\s+OF\s+HEALTH|MEETING)/iu.test(
          line,
        )
      ) {
        currentOffice = null;
        continue;
      }

      const mayorInline = /^MAYOR\s+(.+)$/iu.exec(line);
      if (mayorInline?.[1] !== undefined) {
        const holder = cleanPersonName(mayorInline[1]);
        if (holder !== null) {
          const key = `${currentUnit.name.toLowerCase()}|Mayor|${holder.full.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            rows.push(
              directoryRow({
                directory: entry.directory,
                unit: {
                  state: 'NJ',
                  name: currentUnit.name,
                  kind: currentUnit.kind,
                  county: 'Hunterdon',
                },
                officeTitle: 'Mayor',
                holder,
                selection: 'elected',
                sourceUrl,
                quote: words(
                  ['Hunterdon County', currentUnit.name, 'Mayor', holder.full].join(' | '),
                ),
                readOn,
                asOf: entry.edition_date,
              }),
            );
          }
        }
        currentOffice = null;
        continue;
      }

      const presInline = /^(?:COUNCIL\s+PRESIDENT|DEPUTY\s+MAYOR)\s+(.+)$/iu.exec(line);
      if (presInline?.[1] !== undefined) {
        const isTownship = currentUnit.kind === 'township';
        const officeTitle = isTownship ? 'Township Committee Member' : 'Council Member';
        const bodyName = isTownship ? 'Township Committee' : 'Borough Council';
        const holder = cleanPersonName(presInline[1]);
        if (holder !== null) {
          const key = `${currentUnit.name.toLowerCase()}|${officeTitle}|${holder.full.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            rows.push(
              directoryRow({
                directory: entry.directory,
                unit: {
                  state: 'NJ',
                  name: currentUnit.name,
                  kind: currentUnit.kind,
                  county: 'Hunterdon',
                },
                officeTitle,
                bodyName,
                role: /^DEPUTY/iu.test(line) ? 'Deputy Mayor' : 'Council President',
                holder,
                selection: 'elected',
                sourceUrl,
                quote: words(
                  ['Hunterdon County', currentUnit.name, officeTitle, holder.full].join(' | '),
                ),
                readOn,
                asOf: entry.edition_date,
              }),
            );
          }
        }
        continue;
      }

      if (/^(?:COUNCIL|COMMON\s+COUNCIL)$/iu.test(line)) {
        currentOffice = {
          officeTitle: 'Council Member',
          bodyName: currentUnit.kind === 'borough' ? 'Borough Council' : 'Municipal Council',
        };
        continue;
      }
      if (/^(?:TOWNSHIP\s+)?COMMITTEE$/iu.test(line)) {
        currentOffice = {
          officeTitle: 'Township Committee Member',
          bodyName: 'Township Committee',
        };
        continue;
      }

      if (currentOffice === null) continue;
      const holder = cleanPersonName(line);
      if (holder === null) continue;
      const key = `${currentUnit.name.toLowerCase()}|${currentOffice.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: {
            state: 'NJ',
            name: currentUnit.name,
            kind: currentUnit.kind,
            county: 'Hunterdon',
          },
          officeTitle: currentOffice.officeTitle,
          bodyName: currentOffice.bodyName,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: words(
            ['Hunterdon County', currentUnit.name, currentOffice.officeTitle, holder.full].join(
              ' | ',
            ),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }

  return rows;
}

// --- 20. New Jersey: Hunterdon County 2025-2026 Public School Directory PDF ---

export function parseNjHunterdonSchoolPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentDistrict: string | null = null;
  let inBoard = false;

  for (const page of pages) {
    for (const row of page) {
      const fullLine = words(row.map((it) => it.str).join(' '));
      if (fullLine === '') continue;

      if (/\bSCHOOL\s+DISTRICT\b/iu.test(fullLine) && /^[A-Z]/u.test(fullLine)) {
        const cleanDist = words(
          fullLine
            .replace(/\([^)]*\)/gu, '')
            .replace(/\s*[-–—]\s*\d{3,5}\b/gu, '')
            .replace(/\b\d{2,4}[-–—]\d{2,4}\b/gu, ''),
        );
        if (cleanDist.length >= 8 && cleanDist.length <= 90) {
          currentDistrict = normalizeCase(cleanDist);
          inBoard = false;
          continue;
        }
      }

      if (/^Members\s+of\s+the\s+Board\s+of\s+Education$/iu.test(fullLine)) {
        inBoard = true;
        continue;
      }
      if (
        /^(?:Business\s+Administrator|Treasurer|Administrative|Superintendent|Principal|School\s+District)/iu.test(
          fullLine,
        )
      ) {
        inBoard = false;
        continue;
      }

      if (!inBoard || currentDistrict === null) continue;

      const nameCol = words(
        row
          .filter((it) => it.x < 350)
          .map((it) => it.str)
          .join(' '),
      );
      const yearCol = words(
        row
          .filter((it) => it.x >= 350)
          .map((it) => it.str)
          .join(' '),
      );
      const yearMatch = /\b(20\d{2})\b/u.exec(yearCol);
      if (yearMatch?.[1] === undefined) continue;
      // Drop expired 2025 terms because the 2025-2026 school directory lists outgoing seats.
      const termEnd = `${yearMatch[1]}-12-31`;
      if (!isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) continue;

      const role = /\bVice\s+President\b/iu.test(nameCol)
        ? 'Vice President'
        : /\bPresident\b/iu.test(nameCol)
          ? 'President'
          : null;
      const holder = cleanPersonName(nameCol);
      if (holder === null) continue;

      const key = `${currentDistrict.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: {
            state: 'NJ',
            name: currentDistrict,
            kind: 'school_district',
            county: 'Hunterdon',
          },
          officeTitle: 'Board of Education Member',
          bodyName: 'Board of Education',
          role,
          holder,
          termEnd,
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Hunterdon County',
              currentDistrict,
              'Board of Education',
              holder.full,
              `term ends ${termEnd}`,
            ].join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }

  return rows;
}

// --- 21. New Jersey: Union County 2026 Directory PDF ---

export function parseNjUnionDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let councilBuf = '';
  let councilKind: 'council' | 'committee' = 'council';

  const flushCouncil = () => {
    if (currentUnit === null || councilBuf.trim() === '') {
      councilBuf = '';
      return;
    }
    const officeTitle =
      councilKind === 'committee' ? 'Township Committee Member' : 'Council Member';
    const bodyName =
      councilKind === 'committee'
        ? 'Township Committee'
        : currentUnit.kind === 'borough'
          ? 'Borough Council'
          : currentUnit.kind === 'city'
            ? 'City Council'
            : 'Municipal Council';

    // Split comma-separated members while respecting parentheses like `(Council President, At-Large Wards 1 & 4)`.
    const tokens: string[] = [];
    let cur = '';
    let depth = 0;
    for (const ch of councilBuf) {
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth > 0) depth -= 1;
      if (ch === ',' && depth === 0) {
        tokens.push(words(cur));
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (words(cur) !== '') tokens.push(words(cur));
    councilBuf = '';

    for (const token of tokens) {
      if (token === '' || INELIGIBLE_HOLDER_RE.test(token)) continue;
      const ward = /\b(Ward\s*\d+|At[- ]Large(?:\s+Wards?\s+[0-9 &]+)?)\b/iu.exec(token);
      const seat = ward?.[1] !== undefined ? normalizeCase(words(ward[1])) : null;
      const role = /\bVice\s+President\b/iu.test(token)
        ? 'Council Vice President'
        : /\bPresident\b/iu.test(token)
          ? 'Council President'
          : null;
      const holder = cleanPersonName(token);
      if (holder === null) continue;
      const key = `${currentUnit.name.toLowerCase()}|${officeTitle}|${seat ?? ''}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: { state: 'NJ', name: currentUnit.name, kind: currentUnit.kind, county: 'Union' },
          officeTitle,
          bodyName,
          seat,
          role,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Union County',
              `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
              officeTitle,
              seat,
              holder.full,
            ]
              .filter((p): p is string => p !== null)
              .join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  };

  for (const page of pages) {
    const pageText = page.map((r) => r.map((it) => it.str).join(' ')).join('\n');
    if (!/\bMayor:\s/iu.test(pageText)) continue;

    for (const row of page) {
      const line = words(row.map((it) => it.str).join(' '));
      if (line === '') continue;

      const unit = parseMunicipalityHeading(line);
      if (unit !== null) {
        flushCouncil();
        currentUnit = unit;
        continue;
      }
      if (currentUnit === null) continue;

      const mayor = /^Mayor:\s*(.+)$/iu.exec(line);
      if (mayor?.[1] !== undefined) {
        flushCouncil();
        const holder = cleanPersonName(mayor[1]);
        if (holder !== null) {
          const key = `${currentUnit.name.toLowerCase()}|Mayor|${holder.full.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            rows.push(
              directoryRow({
                directory: entry.directory,
                unit: {
                  state: 'NJ',
                  name: currentUnit.name,
                  kind: currentUnit.kind,
                  county: 'Union',
                },
                officeTitle: 'Mayor',
                holder,
                selection: 'elected',
                sourceUrl,
                quote: words(
                  [
                    'Union County',
                    `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
                    'Mayor',
                    holder.full,
                  ].join(' | '),
                ),
                readOn,
                asOf: entry.edition_date,
              }),
            );
          }
        }
        continue;
      }

      const councilStart = /^(Council|Committee|Township\s+Committee):\s*(.+)$/iu.exec(line);
      if (councilStart?.[1] !== undefined && councilStart[2] !== undefined) {
        flushCouncil();
        councilKind = /committee/iu.test(councilStart[1]) ? 'committee' : 'council';
        councilBuf = councilStart[2];
        continue;
      }

      if (councilBuf !== '') {
        if (/^(?:Clerk|Administrator|Meetings?|Phone|Fax|Website|http|\d{2,5}\s+)/iu.test(line)) {
          flushCouncil();
        } else {
          councilBuf = `${councilBuf} ${line}`;
        }
      }
    }
    flushCouncil();
  }

  return rows;
}

// --- 22. New Jersey: Cumberland County 2026 Municipal Directory PDF ---

const NJ_CUMBERLAND_MUNICIPALITIES: Readonly<
  Record<string, { readonly name: string; readonly kind: DirectoryUnitKind }>
> = {
  bridgeton: { name: 'Bridgeton', kind: 'city' },
  'city of bridgeton': { name: 'Bridgeton', kind: 'city' },
  commercial: { name: 'Commercial', kind: 'township' },
  'commercial township': { name: 'Commercial', kind: 'township' },
  deerfield: { name: 'Deerfield', kind: 'township' },
  'deerfield township': { name: 'Deerfield', kind: 'township' },
  downe: { name: 'Downe', kind: 'township' },
  'downe township': { name: 'Downe', kind: 'township' },
  fairfield: { name: 'Fairfield', kind: 'township' },
  'fairfield township': { name: 'Fairfield', kind: 'township' },
  greenwich: { name: 'Greenwich', kind: 'township' },
  'greenwich township': { name: 'Greenwich', kind: 'township' },
  hopewell: { name: 'Hopewell', kind: 'township' },
  'hopewell township': { name: 'Hopewell', kind: 'township' },
  lawrence: { name: 'Lawrence', kind: 'township' },
  'lawrence township': { name: 'Lawrence', kind: 'township' },
  'maurice river': { name: 'Maurice River', kind: 'township' },
  'maurice river township': { name: 'Maurice River', kind: 'township' },
  millville: { name: 'Millville', kind: 'city' },
  'city of millville': { name: 'Millville', kind: 'city' },
  shiloh: { name: 'Shiloh', kind: 'borough' },
  'shiloh borough': { name: 'Shiloh', kind: 'borough' },
  'borough of shiloh': { name: 'Shiloh', kind: 'borough' },
  'stow creek': { name: 'Stow Creek', kind: 'township' },
  'stow creek township': { name: 'Stow Creek', kind: 'township' },
  'upper deerfield': { name: 'Upper Deerfield', kind: 'township' },
  'upper deerfield township': { name: 'Upper Deerfield', kind: 'township' },
  vineland: { name: 'Vineland', kind: 'city' },
  'city of vineland': { name: 'Vineland', kind: 'city' },
};

export function parseNjCumberlandDirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let inMunicipalSection = false;
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly role: string | null;
  } | null = null;

  for (const page of pages) {
    for (const row of page) {
      const line = words(row.map((it) => it.str).join(' '));
      if (line === '') continue;

      if (/^MUNICIPAL\s+OFFICIALS$/iu.test(line)) {
        inMunicipalSection = true;
        continue;
      }
      if (!inMunicipalSection) continue;

      if (
        /^(?:SCHOOL\s+DISTRICTS?|STATE\s+OFFICIALS|FEDERAL\s+OFFICIALS|FIRE\s+DISTRICTS?)$/iu.test(
          line,
        )
      ) {
        inMunicipalSection = false;
        currentUnit = null;
        currentOffice = null;
        continue;
      }

      if (/^[A-Z][A-Z .'-]+$/u.test(line)) {
        const mapped = NJ_CUMBERLAND_MUNICIPALITIES[line.toLowerCase()];
        if (mapped !== undefined) {
          currentUnit = mapped;
          currentOffice = null;
          continue;
        }
      }
      if (currentUnit === null) continue;

      if (/^Mayor:?$/iu.test(line)) {
        currentOffice = { officeTitle: 'Mayor', bodyName: null, role: null };
        continue;
      }
      if (/^(?:Council\s+President|Deputy\s+Mayor):?$/iu.test(line)) {
        const isTwp = currentUnit.kind === 'township';
        currentOffice = {
          officeTitle: isTwp ? 'Township Committee Member' : 'Council Member',
          bodyName: isTwp ? 'Township Committee' : 'City Council',
          role: /^Deputy/iu.test(line) ? 'Deputy Mayor' : 'Council President',
        };
        continue;
      }
      if (
        /^(?:Members?|Council(?:\s+Members?)?|Commissioners?|Township\s+Committee|Committee\s+Members?):?$/iu.test(
          line,
        )
      ) {
        const isTwp = currentUnit.kind === 'township';
        const isComm = /commissioner/iu.test(line);
        currentOffice = isComm
          ? { officeTitle: 'Commissioner', bodyName: 'Board of Commissioners', role: null }
          : isTwp
            ? {
                officeTitle: 'Township Committee Member',
                bodyName: 'Township Committee',
                role: null,
              }
            : {
                officeTitle: 'Council Member',
                bodyName: currentUnit.kind === 'borough' ? 'Borough Council' : 'City Council',
                role: null,
              };
        continue;
      }
      if (
        /^(?:MEETING|Business\s+Administrator|Administrator|Auditors?|Building|Chief\s+Financial|Clerk|Code\s+Enforcement|Construction|Electrical|Engineer|Fire|Municipal\s+Clerk|Planning|Police|Solicitor|Tax\s+Assessor|Tax\s+Collector|Zoning)/iu.test(
          line,
        )
      ) {
        currentOffice = null;
        continue;
      }

      if (currentOffice === null) continue;
      const holder = cleanPersonName(line);
      if (holder === null) continue;

      const key = `${currentUnit.name.toLowerCase()}|${currentOffice.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: {
            state: 'NJ',
            name: currentUnit.name,
            kind: currentUnit.kind,
            county: 'Cumberland',
          },
          officeTitle: currentOffice.officeTitle,
          bodyName: currentOffice.bodyName,
          role: currentOffice.role,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: words(
            [
              'Cumberland County',
              `${currentUnit.name} ${normalizeCase(currentUnit.kind)}`,
              currentOffice.officeTitle,
              holder.full,
            ].join(' | '),
          ),
          readOn,
          asOf: entry.edition_date,
        }),
      );
    }
  }

  return rows;
}

// --- PA Six-County Township Directories (Warren, Wayne, Potter, Northumberland, Fulton, Luzerne) ---

const PA_TOWNSHIP_ROLE_PATTERNS: readonly {
  readonly re: RegExp;
  readonly officeTitle: string;
}[] = [
  { re: /\b(?:board\s+of\s+)?supervisors?\b/iu, officeTitle: 'Township Supervisor' },
  { re: /\b(?:board\s+of\s+)?auditors?\b/iu, officeTitle: 'Township Auditor' },
  { re: /\btax\s+collector\b/iu, officeTitle: 'Tax Collector' },
];

function extractPaTownshipHeading(raw: string): string | null {
  const line = words(raw);
  if (line === '' || line.length > 70) return null;
  const m =
    /^([A-Za-z][A-Za-z.' -]{1,42}?)\s+(?:Township|Twp\.?)(?:\s*\([^)]*\))?(?:\s*[-–—:]\s*)?$/iu.exec(
      line,
    );
  if (m?.[1] === undefined) return null;
  const candidate = words(m[1]);
  if (
    /^(?:board|county|office|municipal|elected|officials|directory|handbook|index|pennsylvania|supervisors?|auditors?|tax\s+collector)$/iu.test(
      candidate,
    )
  ) {
    return null;
  }
  return `${normalizeCase(candidate)} township`;
}

function matchPaTownshipRole(
  raw: string,
): { readonly officeTitle: string; readonly rest: string } | null {
  const text = words(raw);
  for (const { re, officeTitle } of PA_TOWNSHIP_ROLE_PATTERNS) {
    const m = re.exec(text);
    if (m !== null) {
      const rest = words(text.slice(m.index + m[0].length).replace(/^[:–—-]+\s*/u, ''));
      return { officeTitle, rest };
    }
  }
  return null;
}

/**
 * Parses Pennsylvania county township directory PDFs (Warren Officials Handbook, Wayne Municipal
 * Index, and Luzerne LWV second-source directory): detects township headings, collects
 * Supervisors, Auditors (where printed), and Tax Collector with printed term ends, and strips
 * all contact PII before emitting rows.
 */
export function parsePaTownshipDirectoryPdfPages(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentUnit: string | null = null;
  let currentRole: string | null = null;

  for (const page of pages) {
    for (const line of page) {
      const lineText = words(line.map((item) => item.str).join(' '));
      if (lineText === '') continue;

      const heading = extractPaTownshipHeading(lineText);
      if (heading !== null) {
        currentUnit = heading;
        currentRole = null;
        continue;
      }
      if (currentUnit === null) continue;

      const roleHit = matchPaTownshipRole(lineText);
      if (roleHit !== null) {
        currentRole = roleHit.officeTitle;
        if (roleHit.rest !== '') {
          const termEnd = parseShortTermEnd(roleHit.rest);
          if (
            termEnd !== null &&
            !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)
          ) {
            continue;
          }
          const namePart = roleHit.rest.replace(
            /\b20[2-3]\d(?:[-/]\d{1,2}(?:[-/]\d{1,2})?)?.*$/u,
            '',
          );
          const holder = cleanPersonName(namePart);
          if (holder !== null) {
            rows.push(
              directoryRow({
                directory: entry.directory,
                unit: {
                  state: 'PA',
                  name: currentUnit,
                  kind: 'township',
                  county: entry.county,
                },
                officeTitle: currentRole,
                holder,
                party: normalizeParty(roleHit.rest),
                termEnd,
                sourceUrl,
                quote: `${currentUnit} — ${currentRole}: ${holder.full}`,
                readOn,
              }),
            );
          }
        }
        continue;
      }

      if (currentRole === null) continue;
      if (
        /\b(?:secretary|solicitor|engineer|roadmaster|zoning|sewage|police|fire|meeting|office\s+hours|county\s+commissioner)/iu.test(
          lineText,
        )
      ) {
        currentRole = null;
        continue;
      }

      const termEnd = parseShortTermEnd(lineText);
      if (
        termEnd !== null &&
        !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)
      ) {
        continue;
      }
      const namePart = lineText.replace(/\b20[2-3]\d(?:[-/]\d{1,2}(?:[-/]\d{1,2})?)?.*$/u, '');
      const holder = cleanPersonName(namePart);
      if (holder !== null) {
        rows.push(
          directoryRow({
            directory: entry.directory,
            unit: {
              state: 'PA',
              name: currentUnit,
              kind: 'township',
              county: entry.county,
            },
            officeTitle: currentRole,
            holder,
            party: normalizeParty(lineText),
            termEnd,
            sourceUrl,
            quote: `${currentUnit} — ${currentRole}: ${holder.full}`,
            readOn,
          }),
        );
      }
    }
  }
  return rows;
}

/**
 * Parses Pennsylvania per-township county HTML pages for Fulton (`municipalities-<name>-township.php`),
 * Potter (`business_detail_T15_R*.php`), and Northumberland (`/category/municipality/`).
 * Explicitly skips site-wide header/nav blocks (such as Fulton County's county commissioners header)
 * before reading Supervisors, Auditors, and Tax Collector rows.
 */
export function parsePaCountyTownshipPageHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): DirectoryRow[] {
  const $ = load(html);
  // Strip global header/nav/footer chrome so Fulton County's commissioners header never leaks into township rows.
  $('header, nav, footer, script, style').remove();

  const headingCandidates = [
    ...$('h1, h2, h3, title')
      .toArray()
      .map((el) => words($(el).text())),
  ];
  let unitName: string | null = null;
  for (const cand of headingCandidates) {
    const h = extractPaTownshipHeading(cand);
    if (h !== null) {
      unitName = h;
      break;
    }
  }
  if (unitName === null) {
    const slugMatch = /municipalities-([a-z-]+)-township\.php/iu.exec(sourceUrl);
    if (slugMatch?.[1] !== undefined) {
      unitName = `${normalizeCase(slugMatch[1].replace(/-/g, ' '))} township`;
    }
  }
  if (unitName === null) return [];

  const rows: DirectoryRow[] = [];
  let currentRole: string | null = null;
  const blocks = $('main, article, .entry-content, #content, body')
    .first()
    .find('h2, h3, h4, p, li, tr')
    .toArray();

  for (const el of blocks) {
    const text = words($(el).text());
    if (text === '') continue;
    if (/\bcounty\s+commissioners?\b/iu.test(text)) {
      currentRole = null;
      continue;
    }
    const roleHit = matchPaTownshipRole(text);
    if (roleHit !== null) {
      currentRole = roleHit.officeTitle;
      if (roleHit.rest !== '') {
        for (const piece of roleHit.rest.split(/[;,]/u)) {
          const termEnd = parseShortTermEnd(piece);
          if (
            termEnd !== null &&
            !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)
          ) {
            continue;
          }
          const namePart = piece.replace(/\b20[2-3]\d(?:[-/]\d{1,2}(?:[-/]\d{1,2})?)?.*$/u, '');
          const holder = cleanPersonName(namePart);
          if (holder !== null) {
            rows.push(
              directoryRow({
                directory: entry.directory,
                unit: {
                  state: 'PA',
                  name: unitName,
                  kind: 'township',
                  county: entry.county,
                },
                officeTitle: currentRole,
                holder,
                party: normalizeParty(piece),
                termEnd,
                sourceUrl,
                quote: `${unitName} — ${currentRole}: ${holder.full}`,
                readOn,
              }),
            );
          }
        }
      }
      continue;
    }
    if (currentRole === null) continue;
    if (/\b(?:secretary|solicitor|engineer|roadmaster|zoning|sewage|meeting)\b/iu.test(text)) {
      currentRole = null;
      continue;
    }
    const termEnd = parseShortTermEnd(text);
    if (termEnd !== null && !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) {
      continue;
    }
    const namePart = text.replace(/\b20[2-3]\d(?:[-/]\d{1,2}(?:[-/]\d{1,2})?)?.*$/u, '');
    const holder = cleanPersonName(namePart);
    if (holder !== null) {
      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: {
            state: 'PA',
            name: unitName,
            kind: 'township',
            county: entry.county,
          },
          officeTitle: currentRole,
          holder,
          party: normalizeParty(text),
          termEnd,
          sourceUrl,
          quote: `${unitName} — ${currentRole}: ${holder.full}`,
          readOn,
        }),
      );
    }
  }
  return rows;
}

// --- Dispatcher for custom PA & NJ directories ---

const PA_NJ_CUSTOM_DIRECTORIES: ReadonlySet<string> = new Set([
  'pa-lycoming-constables',
  'pa-adams-constables',
  'pa-cumberland-local-directory',
  'pa-erie-local-directory',
  'pa-beaver-local-directory',
  'pa-centre-local-directory',
  'pa-pike-local-directory',
  'pa-lebanon-local-directory',
  'pa-juniata-local-directory',
  'pa-snyder-local-directory',
  'pa-armstrong-local-directory',
  'pa-wyoming-tax-collectors',
  'pa-venango-tax-collectors',
  'pa-monroe-local-directory',
  'pa-warren-local-directory',
  'pa-wayne-local-directory',
  'pa-potter-local-directory',
  'pa-northumberland-local-directory',
  'pa-fulton-local-directory',
  'pa-luzerne-lwv-directory',
  'nj-ocean-school-directory',
  'nj-ocean-local-directory',
  'nj-bergen-local-directory',
  'nj-gloucester-local-directory',
  'nj-hunterdon-local-directory',
  'nj-hunterdon-school-directory',
  'nj-union-local-directory',
  'nj-cumberland-local-directory',
]);

export function hasCustomPaNjCountyParser(directoryKey: string): boolean {
  return PA_NJ_CUSTOM_DIRECTORIES.has(directoryKey);
}

/**
 * Reads a PA or NJ county local directory using its verified coordinate-aware or multi-page parser,
 * streaming all raw documents transiently in memory (`transientStream: true`).
 */
export async function readCustomPaNjCountyDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
  targetUrl: string,
  documentsSoFar: number,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);

  if (entry.directory === 'pa-cumberland-local-directory') {
    const indexRes = await streamTransient(ctx, targetUrl, 'PA', LARGE_PDF_MAX_BYTES);
    if (indexRes.kind !== 'ok') return readFailure(entry.directory, indexRes);
    let docs = documentsSoFar + 1;
    const links = extractPaCumberlandMuniLinks(indexRes.bytes.toString('utf8'), indexRes.finalUrl);
    if (links.length === 0) {
      return { kind: 'format', directory: entry.directory, url: indexRes.finalUrl };
    }
    const allRows: DirectoryRow[] = [];
    for (const link of links) {
      const pageRes = await streamTransient(ctx, link.url, 'PA');
      if (pageRes.kind !== 'ok') continue;
      docs += 1;
      allRows.push(
        ...parsePaCumberlandMuniHtml(
          pageRes.bytes.toString('utf8'),
          { name: link.name, kind: link.kind },
          entry,
          pageRes.finalUrl,
          readOn,
        ),
      );
    }
    return finalizeDirectoryRead(entry.directory, indexRes.finalUrl, allRows, docs, []);
  }

  const fetched = await streamTransient(ctx, targetUrl, entry.state, LARGE_PDF_MAX_BYTES);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  const documents = documentsSoFar + 1;

  if (entry.format === 'html') {
    const html = fetched.bytes.toString('utf8');
    let rows: readonly DirectoryRow[] = [];
    if (entry.directory === 'pa-adams-constables') {
      rows = parsePaAdamsConstablesHtml(html, entry, fetched.finalUrl, readOn);
    } else if (entry.directory === 'pa-venango-tax-collectors') {
      rows = parsePaVenangoTaxCollectorsHtml(html, entry, fetched.finalUrl, readOn);
    } else if (entry.directory === 'pa-monroe-local-directory') {
      rows = parsePaMonroeMunicipalitiesHtml(html, entry, fetched.finalUrl, readOn);
    } else if (
      entry.directory === 'pa-potter-local-directory' ||
      entry.directory === 'pa-northumberland-local-directory' ||
      entry.directory === 'pa-fulton-local-directory'
    ) {
      rows = parsePaCountyTownshipPageHtml(html, entry, fetched.finalUrl, readOn);
    }
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, documents, []);
  }

  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  const pages = await pdfPageLines(fetched.bytes);
  let rows: readonly DirectoryRow[] = [];
  switch (entry.directory) {
    case 'pa-lycoming-constables':
      rows = parsePaLycomingConstablesPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'pa-erie-local-directory':
      rows = parsePaErieDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'pa-beaver-local-directory':
      rows = parsePaBeaverDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'pa-centre-local-directory':
      rows = parsePaCentreDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'pa-pike-local-directory':
      rows = parsePaPikeDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'pa-lebanon-local-directory':
      rows = parsePaLebanonDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'pa-juniata-local-directory':
      rows = parsePaJuniataDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'pa-snyder-local-directory':
      rows = parsePaSnyderDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'pa-armstrong-local-directory':
      rows = parsePaArmstrongDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'pa-wyoming-tax-collectors':
      rows = parsePaWyomingTaxCollectorsPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'pa-warren-local-directory':
    case 'pa-wayne-local-directory':
    case 'pa-luzerne-lwv-directory':
      rows = parsePaTownshipDirectoryPdfPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'nj-ocean-school-directory':
      rows = parseNjOceanSchoolPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'nj-ocean-local-directory':
      rows = parseNjOceanMunicipalPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'nj-bergen-local-directory':
      rows = parseNjBergenDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'nj-gloucester-local-directory':
      rows = parseNjGloucesterDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'nj-hunterdon-local-directory':
      rows = parseNjHunterdonMunicipalPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'nj-hunterdon-school-directory':
      rows = parseNjHunterdonSchoolPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'nj-union-local-directory':
      rows = parseNjUnionDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    case 'nj-cumberland-local-directory':
      rows = parseNjCumberlandDirectoryPages(pages, entry, fetched.finalUrl, readOn);
      break;
    default:
      rows = [];
  }

  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, documents, []);
}
