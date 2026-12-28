// Louisiana's results exports (`la-results`). The portal's results data path is disallowed
// (`/ElectionResults/ElectionResults/Data*`); the allowed path is the human-readable workbook the
// results page links for each election date, stored on S3 (PIPE-results-state, LA row). The
// workbook's parts carry namespace prefixes and inline strings, which the shared streaming reader
// cannot read, so its sheets are read here from the archive's XML.
import { toDayNumber } from '@citizenrun/rules';
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { stripLaSeatCountNote } from '../../lib/la-seat-label.ts';
import { parseXml } from '../../lib/xml.ts';
import type { RunContext } from '../../lib/runner.ts';
import { canonicalLaParish } from '../state-local-rosters/la-officials.ts';
import { EXPORT_MAX_BYTES, ExportSidecarSchema, exportKey, storedFileName } from './store.ts';
import {
  ContestAccumulator,
  countCell,
  parseSeatCountFromTitle,
  sortTallies,
  withZip,
} from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

/** Age in days after which a refused Louisiana runoff workbook raises an alarm. */
export const LA_RUNOFF_OVERDUE_ALARM_DAYS = 14;

const LaRefusalStateSchema = z.strictObject({
  date: IsoDateSchema,
  url: z.string().min(1).max(2048),
  last_attempt_date: IsoDateSchema,
  status: z.int().min(100).max(599),
  checked_at: IsoInstantSchema,
});

function laRefusalStateKey(date: string): string {
  return `pipeline-state/results/LA/refused-${date}.json`;
}

export const SOURCE_IDS = ['la-results'] as const;

const SOURCE_ID = 'la-results';
const WORKBOOK_ROOT =
  'https://s3-us-west-2.amazonaws.com/mediaresults.sos.la.gov/HumanReadableElectionResults';

/** The rows that open every sheet: the publisher, the title and the election date. */
export const LA_RESULTS_HEADER: readonly string[] = [
  'Louisiana Secretary of State',
  'Election Results',
  'Election Date: ',
];
/** The sheet of contests in several parishes, by parish; its by-precinct twin repeats them and is not read. */
const MULTI_PARISH_SHEET = 'Multi-Parish(Parish)';
const MULTI_PARISH_PRECINCT_SHEET = 'Multi-Parish(Precinct)';
const TOTAL_ROW = 'Total Votes';

/** The workbook of one election date, as the results page builds its link. */
export function laWorkbookUrl(date: string): string {
  const [year, month, day] = date.split('-');
  return `${WORKBOOK_ROOT}/${date.replaceAll('-', '')}/Election+Results+(${month ?? ''}-${day ?? ''}-${year ?? ''}).xlsx`;
}

type Cell = string | null;
type Sheet = { readonly name: string; readonly rows: readonly (readonly Cell[])[] };

/** A parsed XML node with every element name's namespace prefix removed (`x:row` is `row`). */
function unprefixed(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(unprefixed);
  if (typeof node !== 'object' || node === null) return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    const name = key.startsWith('@_') || key === '#text' ? key : key.replace(/^[^:]+:/u, '');
    out[name] = unprefixed(value);
  }
  return out;
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? (value as unknown[]) : [value];
}

function child(node: unknown, name: string): unknown {
  return typeof node === 'object' && node !== null && !Array.isArray(node)
    ? (node as Record<string, unknown>)[name]
    : undefined;
}

/** An attribute whose local name is `name` (`r:id` and `id` alike). */
function attribute(node: unknown, name: string): string | null {
  if (typeof node !== 'object' || node === null) return null;
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (!key.startsWith('@_')) continue;
    const local = key.slice(2).replace(/^[^:]+:/u, '');
    if (local === name && typeof value === 'string') return value;
  }
  return null;
}

/** The text of a `t` element, plain or with attributes, or of the runs of a rich text element. */
function textOf(node: unknown): string {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  const own = child(node, '#text');
  if (own !== undefined) return textOf(own);
  const t = child(node, 't');
  if (t !== undefined) return asArray(t).map(textOf).join('');
  return asArray(child(node, 'r')).map(textOf).join('');
}

function xmlOf(bytes: Buffer): unknown {
  return unprefixed(parseXml(bytes.toString('utf8').replace(/^\uFEFF/u, '')));
}

function columnIndex(reference: string): number | null {
  const letters = /^([A-Z]+)\d+$/u.exec(reference)?.[1];
  if (letters === undefined) return null;
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function cellValue(cell: unknown, shared: readonly string[]): Cell {
  const type = attribute(cell, 't');
  if (type === 'inlineStr') return textOf(child(cell, 'is'));
  const value = child(cell, 'v');
  if (value === undefined) return null;
  const text = textOf(value);
  if (type === 's') {
    const index = Number(text);
    const found = shared[index];
    if (!Number.isInteger(index) || found === undefined) {
      throw new ResultsFormatError(SOURCE_ID, 'a cell names a shared string the workbook lacks');
    }
    return found;
  }
  return text;
}

function sheetRows(xml: unknown, shared: readonly string[]): Cell[][] {
  const rows = asArray(child(child(child(xml, 'worksheet'), 'sheetData'), 'row'));
  return rows.map((row) => {
    const cells: Cell[] = [];
    for (const cell of asArray(child(row, 'c'))) {
      const reference = attribute(cell, 'r');
      const at = reference === null ? cells.length : columnIndex(reference);
      if (at === null) {
        throw new ResultsFormatError(SOURCE_ID, 'a cell has a reference the reader cannot place');
      }
      while (cells.length < at) cells.push(null);
      const value = cellValue(cell, shared);
      cells[at] = value === null || value === '' ? null : value;
    }
    return cells;
  });
}

/** Every sheet of the workbook, in workbook order. */
async function readWorkbook(raw: Uint8Array): Promise<readonly Sheet[]> {
  return withZip(SOURCE_ID, raw, async (zip) => {
    if (
      !zip.names.includes('xl/workbook.xml') ||
      !zip.names.includes('xl/_rels/workbook.xml.rels')
    ) {
      throw new ResultsFormatError(SOURCE_ID, 'the export is not a workbook');
    }
    const workbook = xmlOf(await zip.read('xl/workbook.xml'));
    const rels = xmlOf(await zip.read('xl/_rels/workbook.xml.rels'));
    const targets = new Map<string, string>();
    for (const rel of asArray(child(child(rels, 'Relationships'), 'Relationship'))) {
      const id = attribute(rel, 'Id');
      const target = attribute(rel, 'Target');
      if (id !== null && target !== null) {
        targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`);
      }
    }
    const shared: string[] = [];
    if (zip.names.includes('xl/sharedStrings.xml')) {
      const strings = xmlOf(await zip.read('xl/sharedStrings.xml'));
      for (const item of asArray(child(child(strings, 'sst'), 'si'))) shared.push(textOf(item));
    }
    const sheets: Sheet[] = [];
    for (const sheet of asArray(child(child(child(workbook, 'workbook'), 'sheets'), 'sheet'))) {
      const name = attribute(sheet, 'name');
      const id = attribute(sheet, 'id');
      const part = id === null ? undefined : targets.get(id);
      if (name === null || part === undefined || !zip.names.includes(part)) {
        throw new ResultsFormatError(SOURCE_ID, 'a sheet of the workbook has no part');
      }
      sheets.push({ name, rows: sheetRows(xmlOf(await zip.read(part)), shared) });
    }
    return sheets;
  });
}

function filled(row: readonly Cell[]): Cell[] {
  return row.filter((cell) => cell !== null);
}

/** `Calvin Duncan (DEM)`: the name and the party code as written; `NOPTY` (no party) is no party label. */
function choiceParts(choice: string): { name: string; partyText: string | null } {
  const match = /^(?<name>.+?) \((?<party>[A-Z]{2,6})\)$/u.exec(choice.trim());
  if (match === null) return { name: choice.trim(), partyText: null };
  const party = match.groups?.['party'] ?? '';
  return {
    name: match.groups?.['name'] ?? choice.trim(),
    partyText: party === 'NOPTY' ? null : party,
  };
}

/** `Mayor -- City of New Orleans`: the office and the qualifier the title writes after ` -- `. */
function titleParts(title: string): { office: string; qualifier: string | null } {
  const at = title.indexOf(' -- ');
  if (at === -1) return { office: title.trim(), qualifier: null };
  return { office: title.slice(0, at).trim(), qualifier: title.slice(at + 4).trim() || null };
}

/** Trailing closed-primary party marker on a workbook qualifier (`Democratic Party`, `District 1 - Republican Party`). */
const CLOSED_PRIMARY_PARTY =
  /(?:^|\s*-\s*)(?<party>Democratic|Republican|Libertarian|Green|Independent) Party$/iu;

const PARTY_CODE_OF: Readonly<Record<string, string>> = {
  democratic: 'DEM',
  republican: 'REP',
  libertarian: 'LIB',
  green: 'GRN',
  independent: 'IND',
};

function closedPrimaryParty(qualifier: string | null): string | null {
  if (qualifier === null) return null;
  const party = CLOSED_PRIMARY_PARTY.exec(qualifier.trim())?.groups?.['party'];
  return party === undefined ? null : (PARTY_CODE_OF[party.toLowerCase()] ?? null);
}

/** The municipality a qualifier ends with: `Town of Arcadia`, `District 1, Town of Arcadia`. */
const MUNICIPALITY = /(?:^|, )(?<place>(?:city|town|village) of .+)$/iu;

function checkHeader(sheet: Sheet, date: string): void {
  const opening = sheet.rows.filter((row) => filled(row).length > 0).slice(0, 3);
  const texts = opening.map((row) => filled(row)[0] ?? '');
  if (
    texts[0] !== LA_RESULTS_HEADER[0] ||
    texts[1] !== LA_RESULTS_HEADER[1] ||
    texts[2] !== `${LA_RESULTS_HEADER[2] ?? ''}${date}`
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'a sheet opens with rows the reader does not know');
  }
}

/** The contests of one sheet: a title row, a row of choices, the `Total Votes` row, then one row per parish or precinct. */
function sheetTallies(sheet: Sheet, date: string): ContestTally[] {
  checkHeader(sheet, date);
  const tallies: ContestTally[] = [];
  const rows = sheet.rows;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    if (row[0] !== TOTAL_ROW) continue;
    const choices = rows[i - 1] ?? [];
    const title = rows[i - 2] ?? [];
    const titleText = title[0];
    if (choices[0] !== null && choices[0] !== undefined) {
      throw new ResultsFormatError(SOURCE_ID, 'a total row follows no row of choices');
    }
    if (titleText === null || titleText === undefined || filled(title).length !== 1) {
      throw new ResultsFormatError(SOURCE_ID, 'a contest has no title row');
    }
    const places: string[] = [];
    for (let j = i + 1; j < rows.length; j += 1) {
      const place = rows[j]?.[0];
      if (place === null || place === undefined) break;
      places.push(place);
    }
    const { office, qualifier: rawQualifier } = titleParts(titleText);
    const qualifier = rawQualifier === null ? null : stripLaSeatCountNote(rawQualifier) || null;
    const parish =
      sheet.name === MULTI_PARISH_SHEET ? (places.length === 1 ? places[0] : null) : sheet.name;
    const contestParty = closedPrimaryParty(qualifier);
    const contest = new ContestAccumulator(office, {
      districtText: qualifier,
      partyText: contestParty,
      electionLabel: null,
    });
    const titleMagnitude = parseSeatCountFromTitle(titleText);
    for (let c = 1; c < choices.length; c += 1) {
      const choice = choices[c];
      if (choice === null || choice === undefined) continue;
      const { name, partyText } = choiceParts(choice);
      contest.add({
        choice: name,
        namedWriteIn: null,
        partyText,
        votes: countCell(SOURCE_ID, row[c] ?? undefined) ?? 0,
        place: null,
        magnitude: titleMagnitude,
      });
    }
    const cleanQualifier =
      qualifier === null ? null : qualifier.replace(CLOSED_PRIMARY_PARTY, '').trim() || null;
    const municipality =
      cleanQualifier === null
        ? null
        : (MUNICIPALITY.exec(cleanQualifier)?.groups?.['place'] ?? null);
    tallies.push(contest.tally(SOURCE_ID, municipality ?? parish ?? null));
  }
  return tallies;
}

/** The tallies of one workbook: the multi-parish contests by parish and each parish sheet's own contests. */
export async function parseLaWorkbook(
  raw: Uint8Array,
  date: string,
): Promise<readonly ContestTally[]> {
  const sheets = await readWorkbook(raw);
  // Local-only runoff workbooks (such as December local runoffs with no multi-parish contests)
  // contain only Louisiana parish sheets. Each sheet still has to pass the standard state, date,
  // contest and vote checks below.
  const localOnly =
    sheets.length > 0 && sheets.every((sheet) => canonicalLaParish(sheet.name) !== null);
  if (
    !localOnly &&
    (sheets[0]?.name !== MULTI_PARISH_SHEET || sheets[1]?.name !== MULTI_PARISH_PRECINCT_SHEET)
  ) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the workbook does not open with the multi-parish sheets',
    );
  }
  return sortTallies(
    sheets
      .filter((sheet) => sheet.name !== MULTI_PARISH_PRECINCT_SHEET)
      .flatMap((sheet) => sheetTallies(sheet, date)),
  );
}

export const laResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'LA',
  status: 'export',
  resolver: 'inventory',
  // 5: strip "(N to be elected)" seat-count notes from workbook qualifiers and municipality names.
  parserVersion: 5,

  listDates(): Promise<readonly string[] | null> {
    // The workbook host lists nothing; the dates come from the state's elections.
    return Promise.resolve(null);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const url = laWorkbookUrl(date);
    const daysOld = toDayNumber(ctx.today) - toDayNumber(date);
    const refusalKey = laRefusalStateKey(date);
    const priorRefusal = await ctx.bucket.getJson(refusalKey, LaRefusalStateSchema);
    if (priorRefusal !== null && priorRefusal.last_attempt_date === ctx.today) {
      ctx.log.warn('la_results.workbook_refused_cooldown', {
        state: 'LA',
        source: SOURCE_ID,
        date,
        status: priorRefusal.status,
        daysOld,
      });
      if (daysOld >= LA_RUNOFF_OVERDUE_ALARM_DAYS) {
        ctx.log.error('la_results.runoff_overdue_alarm', {
          state: 'LA',
          source: SOURCE_ID,
          date,
          status: priorRefusal.status,
          daysOld,
          reason: 'second_vote_not_read',
        });
      }
      return null;
    }

    const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? 'results.xlsx');
    const key = exportKey(laResults, date, ctx.today, storedFileName(fileName));
    const prevSame = previous !== null && previous.url === url ? previous : null;
    const result = await ctx.fetcher.download(
      {
        url,
        class: 'adapter',
        state: 'LA',
        maxBytes: EXPORT_MAX_BYTES,
        ...(prevSame === null
          ? {}
          : { conditional: { etag: prevSame.etag, lastModified: prevSame.lastModified } }),
      },
      key,
    );

    switch (result.kind) {
      case 'ok': {
        const fetchedAt = ctx.now.toISOString();
        await ctx.bucket.putJson(
          `${key}.json`,
          {
            url,
            fetched_at: fetchedAt,
            sha256: result.sha256,
            etag: result.etag,
            last_modified: result.lastModified,
            bytes: result.bytes,
          },
          ExportSidecarSchema,
        );
        return {
          date,
          objectKey: key,
          url,
          sha256: result.sha256,
          etag: result.etag,
          lastModified: result.lastModified,
          fetchedAt,
        };
      }
      case 'not_modified': {
        if (prevSame !== null) {
          const verifiedAt = ctx.now.toISOString();
          const sidecarKey = `${prevSame.objectKey}.json`;
          const existingSidecar = await ctx.bucket.getJson(sidecarKey, ExportSidecarSchema);
          if (existingSidecar !== null) {
            await ctx.bucket.putJson(
              sidecarKey,
              { ...existingSidecar, verified_at: verifiedAt },
              ExportSidecarSchema,
            );
          }
        }
        return null;
      }
      case 'error': {
        if (result.status === 404) {
          return null;
        }
        if (result.status === 403) {
          await ctx.bucket.putJson(
            refusalKey,
            {
              date,
              url,
              last_attempt_date: ctx.today,
              status: 403,
              checked_at: ctx.now.toISOString(),
            },
            LaRefusalStateSchema,
          );
          ctx.log.warn('la_results.workbook_refused', {
            state: 'LA',
            source: SOURCE_ID,
            date,
            status: 403,
            daysOld,
            reason: 'refused',
          });
          if (daysOld >= LA_RUNOFF_OVERDUE_ALARM_DAYS) {
            ctx.log.error('la_results.runoff_overdue_alarm', {
              state: 'LA',
              source: SOURCE_ID,
              date,
              status: 403,
              daysOld,
              reason: 'second_vote_not_read',
            });
          }
          return null;
        }
        throw new ResultsFetchError(SOURCE_ID, result.reason);
      }
      case 'disallowed':
        throw new ResultsFetchError(SOURCE_ID, result.reason);
      case 'challenge':
        throw new ResultsFetchError(SOURCE_ID, 'challenge');
    }
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return parseLaWorkbook(raw, date);
  },
};
