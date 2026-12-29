// Ohio county bulk elected-officials directories covering sitting township trustees,
// township fiscal officers, and public school district boards of education across
// Stark County, Trumbull County, and Medina County (2026 official publications).
//
// Each PDF is streamed in memory (`transientStream: true`), and only jurisdiction, office,
// holder name, party, and term columns are read; street addresses, emails, and phone numbers
// are never extracted or retained.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  groupPdfLines,
  lineSlice,
  parseRosterPerson,
  streamPdfPages,
  titleCasePlace,
} from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'oh-stark-elected-officials',
  'oh-trumbull-townships',
  'oh-medina-officials',
] as const;

export const OH_STARK_URL =
  'https://rpc.starkcountyohio.gov/Board%20of%20Elections/eol%202026_revised%208-12-2026.pdf';
export const OH_TRUMBULL_URL =
  'https://www.co.trumbull.oh.us/planning/pdfs/Directory%20of%20Public%20Officials.pdf';
export const OH_MEDINA_URL =
  'https://www.medinaco.org/wp-content/uploads/2026-Public-Officials-Directory_0226A.pdf';

export const OH_STARK_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OH',
  name: 'Stark County Board of Elections — 2026 Elected Officials List (Townships & School Boards)',
  publisher: 'Stark County Board of Elections',
  url: OH_STARK_URL,
  hosts: ['rpc.starkcountyohio.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.starkcountyohio.gov/terms_and_conditions/index.php',
    sentence:
      'Stark County terms prohibit only automated use that unreasonably burdens county systems; a single weekly download of the published public elected officials PDF is compliant.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'party', 'termStart', 'termEnd', 'selection'],
  notes:
    'Streams the 2026 Stark County Board of Elections Elected Officials List PDF in memory to extract sitting Township Trustees, Township Fiscal Officers, and School District Board of Education members across all Stark County townships and school districts while ignoring address and phone columns.',
};

export const OH_TRUMBULL_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'OH',
  name: 'Trumbull County Planning Commission — 2026 Directory of Trumbull County Officials (Townships)',
  publisher: 'Trumbull County Planning Commission',
  url: OH_TRUMBULL_URL,
  hosts: ['www.co.trumbull.oh.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Streams the 2026 Directory of Trumbull County Officials PDF in memory to extract sitting Township Trustees and Township Fiscal Officers across all 24 Trumbull County townships while discarding address, email, and phone columns.',
};

export const OH_MEDINA_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'OH',
  name: 'Medina County Board of Commissioners — 2026 Directory of Public Officials (Townships & School Boards)',
  publisher: 'Medina County Board of Commissioners',
  url: OH_MEDINA_URL,
  hosts: ['www.medinaco.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams the 2026 Medina County Directory of Public Officials PDF in memory to extract sitting Township Trustees, Township Fiscal Officers, and Public School District Board of Education members across all 17 Medina County townships and 7 K-12 school districts.',
};

export const OH_COUNTY_BULK_SOURCES = [
  OH_STARK_OFFICIALS,
  OH_TRUMBULL_TOWNSHIPS,
  OH_MEDINA_OFFICIALS,
] as const;

const IsoDateSchema = z.iso.date();

function normalizeStarkParty(raw: string): string | null {
  const code = words(raw).toUpperCase();
  if (code === 'R') return 'Republican';
  if (code === 'D') return 'Democratic';
  if (code === 'NP' || code === 'N' || code === 'I') return 'Nonpartisan';
  return null;
}

function parseStarkTerm(raw: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  const full = /(\d{1,2})-(\d{1,2})-(\d{2})\s+to\s+(\d{1,2})-(\d{1,2})-(\d{2})/iu.exec(raw);
  if (full !== null) {
    const [, sm = '', sd = '', sy = '', em = '', ed = '', ey = ''] = full;
    return {
      termStart: `20${sy}-${sm.padStart(2, '0')}-${sd.padStart(2, '0')}`,
      termEnd: `20${ey}-${em.padStart(2, '0')}-${ed.padStart(2, '0')}`,
    };
  }
  const ute = /UTE\s+(\d{1,2})-(\d{1,2})-(\d{2})/iu.exec(raw);
  if (ute !== null) {
    const [, em = '', ed = '', ey = ''] = ute;
    return {
      termStart: null,
      termEnd: `20${ey}-${em.padStart(2, '0')}-${ed.padStart(2, '0')}`,
    };
  }
  return { termStart: null, termEnd: null };
}

/**
 * Parses Stark County Board of Elections Elected Officials List PDF pages into sitting
 * Township Trustee, Township Fiscal Officer, and School Board Member rows.
 */
export function parseOhStarkOfficialsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = OH_STARK_OFFICIALS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentSubdivision = '';

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    for (const line of lines) {
      const subText = lineSlice(line, 30, 195);
      const officeText = lineSlice(line, 196, 360);
      const lastText = lineSlice(line, 361, 444);
      const firstText = lineSlice(line, 445, 528);
      const partyText = lineSlice(line, 800, 832);
      const termText = lineSlice(line, 833, 916);

      if (
        subText !== '' &&
        !/^(?:SUBDIVISION|STARK COUNTY|ELECTED OFFICIALS|\d+\/\d+\/\d{4})/iu.test(subText) &&
        !/^\(/u.test(subText)
      ) {
        currentSubdivision = subText.replace(/\s*\([^)]*\)\s*$/u, '').trim();
      }

      if (officeText === '' || lastText === '' || /^OFFICE$/iu.test(officeText)) continue;

      const isTownshipTrustee = /^Township\s+Trustee$/iu.test(officeText);
      const isTownshipFiscal = /^Township\s+Fiscal\s+Officer$/iu.test(officeText);
      const isSchoolBoard = /^Member\s+of\s+Board\s+of\s+Education$/iu.test(officeText);
      const placeMatch = /^(City|Village)\s+of\s+(.+)$/iu.exec(currentSubdivision);
      const isPlaceOffice =
        placeMatch !== null &&
        /^(?:Mayor|President of Council|Member of Council|Auditor|Director of Law|Treasurer|Clerk-Treasurer|Member of Board of Trustees of Public Affairs)/iu.test(
          officeText,
        );
      if (!isTownshipTrustee && !isTownshipFiscal && !isSchoolBoard && !isPlaceOffice) continue;

      if (/^VACANT$/iu.test(lastText)) {
        unread.push(`${currentSubdivision} | ${officeText} | VACANT`);
        continue;
      }

      const combinedName = words(`${firstText} ${lastText}`);
      const holder = parseRosterPerson(combinedName);
      if (holder === null) {
        unread.push(`${currentSubdivision} | ${officeText} | ${combinedName}`);
        continue;
      }

      const { termStart, termEnd } = parseStarkTerm(termText);
      if (isTermEndBeyondReaderFloor(termEnd, source.readOn)) continue;

      if (isPlaceOffice) {
        const ward = /\b(\d+)(?:st|nd|rd|th)\s+Ward$/iu.exec(officeText);
        const key = `mun|${currentSubdivision.toLowerCase()}|${officeText}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(
          directoryRow({
            directory,
            unit: {
              state: 'OH',
              name: words(placeMatch[2] ?? ''),
              kind: /^city/iu.test(placeMatch[1] ?? '') ? 'city' : 'village',
              county: 'Stark',
            },
            officeTitle: /^Member of Council/iu.test(officeText) ? 'Member of Council' : officeText,
            seat: ward === null ? null : `Ward ${ward[1] ?? ''}`,
            holder,
            party: normalizeStarkParty(partyText),
            termStart,
            termEnd,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(
              `${currentSubdivision} | ${officeText} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
            ),
            readOn: source.readOn,
          }),
        );
      } else if (isTownshipTrustee || isTownshipFiscal) {
        const twpMatch = /^Township\s+of\s+(.+)$/iu.exec(currentSubdivision);
        if (twpMatch === null) continue;
        const twpName = words(twpMatch[1] ?? '');
        const officeTitle = isTownshipTrustee ? 'Trustee' : 'Fiscal Officer';
        const key = `twp|${twpName.toLowerCase()}|${officeTitle}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(
          directoryRow({
            directory,
            unit: { state: 'OH', name: twpName, kind: 'township', county: 'Stark' },
            officeTitle,
            bodyName: isTownshipTrustee ? 'Board of Trustees' : null,
            holder,
            party: normalizeStarkParty(partyText),
            termStart,
            termEnd,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(
              `${currentSubdivision} | ${officeText} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
            ),
            readOn: source.readOn,
          }),
        );
      } else {
        if (!/School\s+District$/iu.test(currentSubdivision)) continue;
        const key = `sch|${currentSubdivision.toLowerCase()}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(
          directoryRow({
            directory,
            unit: {
              state: 'OH',
              name: currentSubdivision,
              kind: 'school_district',
              county: 'Stark',
            },
            officeTitle: 'Board Member',
            bodyName: 'Board of Education',
            holder,
            party: normalizeStarkParty(partyText),
            termStart,
            termEnd,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(
              `${currentSubdivision} | Member of Board of Education | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
            ),
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  if (rows.length === 0) return { kind: 'format', directory, url: source.sourceUrl };
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.kind ?? '', b.unit.kind ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

/**
 * Parses Trumbull County 2026 Directory of Public Officials PDF pages into sitting
 * Township Trustee and Township Fiscal Officer rows across all 24 Trumbull County townships.
 */
export function parseOhTrumbullTownshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = OH_TRUMBULL_TOWNSHIPS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    let townshipName = '';
    for (const line of lines) {
      const fullLine = lineSlice(line, 0, 600);
      const heading = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(fullLine);
      if (heading !== null && !fullLine.includes('...')) {
        townshipName = titleCasePlace(heading[1] ?? '');
        break;
      }
    }
    if (townshipName === '') continue;

    let inTable = false;
    let inTrustees = false;
    let lastTrusteeRowIdx = -1;

    for (const line of lines) {
      const col0 = lineSlice(line, 20, 152);
      const col1 = lineSlice(line, 153, 318);

      if (/OFFICE\s+HELD/iu.test(col0)) {
        inTable = true;
        inTrustees = false;
        lastTrusteeRowIdx = -1;
        continue;
      }
      if (!inTable) continue;

      if (col0 !== '') {
        if (/^Trustees?$/iu.test(col0)) {
          inTrustees = true;
        } else if (/^Fiscal\s+Officer$/iu.test(col0)) {
          inTrustees = false;
          // Some townships print the Fiscal Officer's name on the line immediately above the label.
          if (col1 === '' && lastTrusteeRowIdx >= 0) {
            const prev = rows[lastTrusteeRowIdx];
            if (
              prev !== undefined &&
              prev.unit.name === townshipName &&
              prev.officeTitle === 'Trustee'
            ) {
              rows[lastTrusteeRowIdx] = directoryRow({
                ...prev,
                officeTitle: 'Fiscal Officer',
                bodyName: null,
                role: null,
                quote: words(
                  `${townshipName} Township | Fiscal Officer | ${prev.holder?.full ?? ''}`,
                ),
              });
              lastTrusteeRowIdx = -1;
            }
          }
        } else if (
          /^(?:Zoning|Police|Fire|Road|Cemetery|Parks|Admin|Clerk|Meetings|Park|Board|Planning)/iu.test(
            col0,
          )
        ) {
          inTrustees = false;
          lastTrusteeRowIdx = -1;
        }
      }

      if (col1 === '' || col1.includes('@') || /^NAME$/iu.test(col1) || /^\d/u.test(col1)) continue;
      if (
        /\b(?:Admin\.?|Secretary|Assistant|Chief|Inspector|Superintendent|Road|Police|Fire|Zoning|Clerk|Ohio|OH)\b/iu.test(
          col1,
        )
      ) {
        inTrustees = false;
        lastTrusteeRowIdx = -1;
        continue;
      }

      const isFiscalInline =
        /,\s*Fiscal\s+Officer$/iu.test(col1) || /^Fiscal\s+Officer$/iu.test(col0);
      if (isFiscalInline) {
        inTrustees = false;
        lastTrusteeRowIdx = -1;
        const cleaned = col1.replace(/,\s*Fiscal\s+Officer$/iu, '').trim();
        const holder = parseRosterPerson(cleaned);
        if (holder === null) {
          unread.push(`${townshipName} | Fiscal Officer | ${col1}`);
          continue;
        }
        const key = `${townshipName.toLowerCase()}|fiscal|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(
          directoryRow({
            directory,
            unit: { state: 'OH', name: townshipName, kind: 'township', county: 'Trumbull' },
            officeTitle: 'Fiscal Officer',
            holder,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(`${townshipName} Township | Fiscal Officer | ${holder.full}`),
            readOn: source.readOn,
          }),
        );
        continue;
      }

      if (inTrustees) {
        let role: string | null = null;
        let namePart = col1;
        const roleMatch =
          /,\s*(Chair(?:man|person)?|Vice[- ]+\s*Chair(?:man|person)?|President|Vice[- ]+\s*President)$/iu.exec(
            namePart,
          );
        if (roleMatch !== null) {
          role = words(roleMatch[1] ?? '');
          namePart = words(namePart.slice(0, roleMatch.index));
        }
        const holder = parseRosterPerson(namePart);
        if (holder === null) {
          unread.push(`${townshipName} | Trustee | ${col1}`);
          continue;
        }
        const key = `${townshipName.toLowerCase()}|trustee|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        lastTrusteeRowIdx = rows.length;
        rows.push(
          directoryRow({
            directory,
            unit: { state: 'OH', name: townshipName, kind: 'township', county: 'Trumbull' },
            officeTitle: 'Trustee',
            bodyName: 'Board of Trustees',
            holder,
            role,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(
              `${townshipName} Township | Trustee | ${holder.full}${role !== null ? `, ${role}` : ''}`,
            ),
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  // Second pass: the office label may sit one line above or below the name it belongs to.
  const OFFICES: readonly (readonly [RegExp, string, string])[] = [
    [/^Mayor$/iu, 'Mayor', 'cv'],
    [/^Auditor$/iu, 'Auditor', 'c'],
    [/^Treasurer$/iu, 'Treasurer', 'c'],
    [/^Law Director$/iu, 'Law Director', 'c'],
    [/^(?:Council President|President of Council)$/iu, 'Council President', 'cv'],
    [/^Council(?: ?Members?\b|$)|^At Large$|^\d ?(?:Ward)?$/iu, 'Council Member', 'cv'],
    [/^Municipal Judge$/iu, 'Municipal Judge', 'c'],
    [/^Trustees?$/iu, 'Trustee', 't'],
    [/^Fiscal Officer$/iu, 'Fiscal Officer', 't'],
  ];
  const known = new Set(
    rows.map((r) => `${r.unit.kind ?? ''}|${r.unit.name}|${r.holder?.full ?? ''}`.toLowerCase()),
  );
  let place: { kind: 'city' | 'village' | 'township'; name: string } | null = null;
  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    const texts = lines.map((l) => lineSlice(l, 0, 600));
    const at = texts.findIndex((t) =>
      /^(?:CITY OF [A-Z ]+|VILLAGE OF [A-Z ]+|[A-Z ]+ TOWNSHIP)$/u.test(t),
    );
    const cont = /\(Cont\.\)/iu.test(texts.join(' '));
    if (at >= 0) {
      const t = texts[at] ?? '';
      const m = /^(CITY|VILLAGE) OF (.+)$/u.exec(t);
      place = m
        ? { kind: m[1] === 'CITY' ? 'city' : 'village', name: titleCasePlace(m[2] ?? '') }
        : { kind: 'township', name: titleCasePlace(t.replace(/ TOWNSHIP$/u, '')) };
    } else if (!cont) place = null;
    if (place === null) continue;
    const y = (i: number) => lines[i]?.[0]?.y ?? 0;
    const labels = lines
      .map((l, i) => ({ y: y(i), text: lineSlice(l, 30, 139) }))
      .filter((l) => /^(?:[A-Z][a-z]|\d ?(?:Ward)?$)/u.test(l.text));
    for (const [i, line] of lines.entries()) {
      if (i <= at) continue;
      const raw = lineSlice(line, 140, 332);
      if (raw === '' || /[\d@:]|Ohio|Council|Hall|Building|Vacant/iu.test(raw)) continue;
      const near = labels
        .filter((l) => Math.abs(l.y - y(i)) <= 9)
        .sort((a, b) => Math.abs(a.y - y(i)) - Math.abs(b.y - y(i)))[0];
      const label = (near ?? labels.filter((l) => l.y > y(i)).at(-1))?.text ?? '';
      const office = OFFICES.find(
        ([re, , k]) => re.test(label) && k.includes(place?.kind[0] ?? ''),
      );
      if (office === undefined) continue;
      if (near === undefined && !/Council Member|Trustee/u.test(office[1])) continue;
      const holder = parseRosterPerson(
        words(
          raw
            .replace(/^Ward\s+/u, '')
            .replace(/[”“"]\S*?[”“"]/gu, ' ')
            .replace(
              /^(?:Honorable|Hon\.|Atty\.)\s+|,\s*(?:Vice[- ]*)?(?:Chair\w*|President)$/giu,
              '',
            ),
        ),
      );
      if (holder === null) continue;
      const key = `${place.kind}|${place.name}|${holder.full}`.toLowerCase();
      if (known.has(key)) continue;
      known.add(key);
      rows.push(
        directoryRow({
          directory,
          unit: { state: 'OH', name: place.name, kind: place.kind, county: 'Trumbull' },
          officeTitle: office[1],
          bodyName: office[1] === 'Trustee' ? 'Board of Trustees' : null,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${place.name} | ${office[1]} | ${holder.full}`),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return { kind: 'format', directory, url: source.sourceUrl };
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

/**
 * Parses Medina County 2026 Directory of Public Officials PDF pages into sitting
 * Township Trustees, Township Fiscal Officers, and School District Board of Education members.
 */
export function parseOhMedinaOfficialsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = OH_MEDINA_OFFICIALS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    if (lines.length === 0) continue;

    // Identify either a Township page or a K-12 School District page from the top heading lines.
    let townshipName = '';
    let schoolDistrictName = '';
    for (const line of lines.slice(0, 4)) {
      const text = lineSlice(line, 40, 560);
      const twp = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(text);
      if (twp !== null) {
        townshipName = titleCasePlace(twp[1] ?? '');
        break;
      }
      const sch =
        /^([A-Z][A-Z .'-]+?\s+(?:LOCAL|CITY|EXEMPTED\s+VILLAGE)\s+SCHOOL\s+DISTRICT)$/u.exec(text);
      if (sch !== null) {
        schoolDistrictName = titleCasePlace(sch[1] ?? '');
        break;
      }
    }

    if (townshipName !== '') {
      let section: 'none' | 'trustees' | 'fiscal' = 'none';
      for (const line of lines) {
        const left = lineSlice(line, 40, 230)
          .replace(/[\uFFFD.·•_]+/gu, ' ')
          .trim();
        if (left === '') continue;
        if (/^TRUSTEES:?$/iu.test(left)) {
          section = 'trustees';
          continue;
        }
        if (/^FISCAL\s+OFFICER:?$/iu.test(left)) {
          section = 'fiscal';
          continue;
        }
        if (/^[A-Z][A-Z /&-]{2,}(?:\s*\([^)]*\))?:$/u.test(left)) {
          section = 'none';
          continue;
        }
        if (section === 'none') continue;
        // Take only the leftmost text item (name column at x <= 110) so emails/leaders are never read.
        const nameCell = lineSlice(line, 45, 110)
          .replace(/[\uFFFD]+/gu, '')
          .trim();
        if (nameCell === '' || nameCell.includes('@') || /\d/.test(nameCell)) continue;
        const termCell = lineSlice(line, 500, 565);
        const termEnd = /^20\d\d$/u.test(termCell) ? termCell : null;
        if (isTermEndBeyondReaderFloor(termEnd, source.readOn)) continue;

        const cleanedName = nameCell
          .replace(
            /,\s*(?:Chair(?:man|person)?|Vice[- ]Chair(?:man|person)?|President|Vice[- ]President)$/iu,
            '',
          )
          .trim();
        const holder = parseRosterPerson(cleanedName);
        if (holder === null) {
          unread.push(`${townshipName} | ${section} | ${nameCell}`);
          continue;
        }
        const officeTitle = section === 'trustees' ? 'Trustee' : 'Fiscal Officer';
        const key = `twp|${townshipName.toLowerCase()}|${officeTitle}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(
          directoryRow({
            directory,
            unit: { state: 'OH', name: townshipName, kind: 'township', county: 'Medina' },
            officeTitle,
            bodyName: section === 'trustees' ? 'Board of Trustees' : null,
            holder,
            termEnd,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(
              `${townshipName} Township | ${officeTitle} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
            ),
            readOn: source.readOn,
          }),
        );
      }
    } else if (schoolDistrictName !== '') {
      let inMembers = false;
      for (const line of lines) {
        const full = lineSlice(line, 40, 560);
        if (/^SCHOOL\s+BOARD\s+MEMBERS$/iu.test(full)) {
          inMembers = true;
          continue;
        }
        if (!inMembers) continue;
        if (/^(?:Term\s+Expires|Dec\.\s*31)$/iu.test(full)) continue;
        const leftAll = lineSlice(line, 40, 170)
          .replace(/[\uFFFD]+/gu, '')
          .trim();
        if (/^(?:TREASURER|SUPERINTENDENT|DIRECTOR|ASSISTANT|DISTRICT)/iu.test(leftAll)) {
          break;
        }
        const nameCell = lineSlice(line, 45, 100)
          .replace(/[\uFFFD]+/gu, '')
          .trim();
        if (nameCell === '' || nameCell.includes('@') || /\d/.test(nameCell)) continue;
        const termCell = lineSlice(line, 505, 565);
        const termEnd = /^20\d\d$/u.test(termCell) ? termCell : null;
        if (isTermEndBeyondReaderFloor(termEnd, source.readOn)) continue;

        const holder = parseRosterPerson(nameCell);
        if (holder === null) {
          unread.push(`${schoolDistrictName} | School Board | ${nameCell}`);
          continue;
        }
        const key = `sch|${schoolDistrictName.toLowerCase()}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(
          directoryRow({
            directory,
            unit: {
              state: 'OH',
              name: schoolDistrictName,
              kind: 'school_district',
              county: 'Medina',
            },
            officeTitle: 'Board Member',
            bodyName: 'Board of Education',
            holder,
            termEnd,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: words(
              `${schoolDistrictName} | Board of Education | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
            ),
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  if (rows.length === 0) return { kind: 'format', directory, url: source.sourceUrl };
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.kind ?? '', b.unit.kind ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

/** Reads Stark County OH Elected Officials PDF in memory. */
export async function readOhStarkOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: OH_STARK_URL,
    state: 'OH',
    maxBytes: 3_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(OH_STARK_OFFICIALS.key, fetched.failure);
  return parseOhStarkOfficialsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Reads Trumbull County OH Directory of Public Officials PDF in memory. */
export async function readOhTrumbullTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: OH_TRUMBULL_URL,
    state: 'OH',
    maxBytes: 6_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(OH_TRUMBULL_TOWNSHIPS.key, fetched.failure);
  return parseOhTrumbullTownshipsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Reads Medina County OH Directory of Public Officials PDF in memory. */
export async function readOhMedinaOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: OH_MEDINA_URL,
    state: 'OH',
    maxBytes: 20_000_000,
  });
  if (fetched.kind !== 'ok') return readFailure(OH_MEDINA_OFFICIALS.key, fetched.failure);
  return parseOhMedinaOfficialsPdf(fetched.pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}
