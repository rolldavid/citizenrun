// Pennsylvania: the Department of Community and Economic Development's Local Government Official
// Information report (Municipal Statistics). Every county, city, borough and township files a
// Report of Elected and Appointed Officials with the Department, and the public report lists each
// official by unit: the office's code and title, the official's name, party and the year the term
// ends, and the date the entry was last updated. The report is a WebForms page with a report viewer:
// use its statewide XLS link when available. For a county-only review every
// office is selected and the report viewer's CSV export is pressed. Both
// use the fetcher's browser session without retaining any contact fields.
import { parse } from 'csv-parse/sync';
import { BrowserExportError } from '../../lib/fetch/browser.ts';
import type { FormBrowserSession } from '../../lib/fetch/browser.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  officialUrl,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';

export const PA_REPORT_PAGE =
  'https://apps.dced.pa.gov/munstats-public/ReportInformation2.aspx?report=LocalOfficial_Excel';

export const PA_DCED_OFFICIALS: DirectorySource = {
  key: 'pa-dced-local-officials',
  state: 'PA',
  name: 'Local Government Official Information (Municipal Statistics)',
  publisher: 'Pennsylvania Department of Community and Economic Development',
  url: PA_REPORT_PAGE,
  hosts: ['apps.dced.pa.gov'],
  form: 'xls',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dced.pa.gov/privacy-policy/',
    sentence:
      'Information provided on the Commonwealth’s websites is intended to allow for access to public information.',
    readOn: '2026-12-14',
  },
  fields: ['officeTitle', 'holder', 'role', 'party', 'termEnd', 'asOf'],
  notes:
    'The statewide XLS through the official form. Keep only dated, current township and borough offices with exact title, class and capacity checks. A scoped review can still use the county CSV.',
};

/** The report's county select; its options are the county codes `01` to `67`. */
export const PA_COUNTY_SELECT = '#ContentPlaceHolder1_ddCountyId';
/** The page's own controls, pressed in order before the export. */
export const PA_PRESSES = ['Select All', 'Display Report', 'Export drop down menu'] as const;
/** The viewer's CSV export control. */
export const PA_CSV_EXPORT = 'CSV (comma delimited)';

const COUNTY_CODE = /^(?:0[1-9]|[1-5]\d|6[0-7])$/u;

/** The browser session steps the reader uses. */
export type PaExportSession = Pick<
  FormBrowserSession,
  'readSelectOptions' | 'exportAfterChoices' | 'exportPostBack'
>;

const CLASS_KINDS: Readonly<Record<string, DirectoryUnitKind>> = {
  Counties: 'county',
  Cities: 'city',
  Boroughs: 'borough',
  Towns: 'town',
  'First Class Townships': 'township',
  'Second Class Townships': 'township',
};

/** The kind word the report appends to each unit's name. */
const NAME_SUFFIX = /\s+(?:COUNTY|CITY|BORO|BOROUGH|TWP|TOWNSHIP|TOWN)$/u;

/** A name that belongs to a firm or an office rather than a person. */
const ORGANISATION =
  /\b(?:LLP|LLC|L\.L\.C\.|Inc\.?|Law|Engineers?|Engineering|Alliance|Partnership|Associates|CPA'?s|Advisors|Company|Corp\.?|Group|Services|Solutions|Office|Department|Authority|Consultants?|Firm|PC|P\.C\.)\b|[/&]/iu;

/** A word after a comma that names the holder's role on the body. */
const ROLE_AFTER_COMMA =
  /^(?:Acting\s+)?(?:Vice[- ])?(?:Chair(?:man|woman|person)?|President(?:\s+Pro[- ]?Tem)?|Pro[- ]?Tem|Secretary|Treasurer|Mayor|Acting Chair)$/iu;

/** A name suffix that stays with the name after a comma. */
const NAME_SUFFIX_AFTER_COMMA = /^(?:Jr|JR|Sr|SR|II|III|IV|V)\.?$/u;

/** A courtesy title that is not part of the name. */
const HONORIFIC = /^(?:Mr|Mrs|Ms|Miss|Dr|Hon)\.?\s+/iu;

/** The report's `M/D/YYYY h:mm:ss AM` as `YYYY-MM-DD`; null when it is not a date. */
export function updatedDate(value: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/u.exec(value.trim());
  if (match === null) return null;
  const [, m = '', d = '', y = ''] = match;
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

/**
 * The person named in a NAME cell, with the role written after a comma (`Randy H. Bunch,
 * Chairman`). A firm (`DSS Law`, `RKL LLP`) or a cell that does not read as a person's name is null.
 */
export function officialName(raw: string): { holder: HolderName | null; role: string | null } {
  const text = words(raw);
  if (text === '' || ORGANISATION.test(text)) return { holder: null, role: null };
  const parts = text.split(',').map((part) => words(part));
  let name = parts[0] ?? '';
  let role: string | null = null;
  for (const part of parts.slice(1)) {
    if (NAME_SUFFIX_AFTER_COMMA.test(part)) name = `${name} ${part}`;
    else if (ROLE_AFTER_COMMA.test(part)) role = part;
    else return { holder: null, role: null };
  }
  const holder = holderName(name.replace(HONORIFIC, ''));
  return { holder, role: holder === null ? null : role };
}

/** The host of a WEB_SITE cell is the unit's own when it is a government host or carries its name. */
function unitSiteOf(raw: string, unitName: string): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  const letters = unitName.toLowerCase().replace(/[^a-z]/gu, '');
  if (/\.(?:gov|us)$/u.test(host)) return url;
  return letters.length >= 4 && host.replace(/[^a-z]/gu, '').includes(letters) ? url : null;
}

type CsvRecord = Readonly<{ [column: string]: string | undefined }>;

const REQUIRED_COLUMNS = [
  'COUNTY_NAME',
  'MUNICIPALITY_NAME',
  'MUNICIPALITY_CLASS',
  'TITLE',
  'NAME',
  'POLITICAL_AFFILIATION',
  'YTE',
  'LAST_UPDATED_DATE',
] as const;

/**
 * The report's CSV export: one row per official with a person's name. Rows naming a firm or an
 * unreadable name are counted as unread with the unit and title only (no contact column is ever
 * read). Null when the text is not the report's export.
 */
export function parsePaOfficials(
  csv: string,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly county?: string },
): { rows: DirectoryRow[]; unread: string[] } | null {
  let records: CsvRecord[];
  try {
    records = parse<CsvRecord>(csv.replace(/^\uFEFF/u, ''), {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: false,
    });
  } catch {
    return null;
  }
  const first = records[0];
  if (first === undefined || REQUIRED_COLUMNS.some((column) => !(column in first))) return null;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  for (const record of records) {
    const get = (column: string): string => words(record[column] ?? '');
    const county = get('COUNTY_NAME');
    if (source.county && county.toUpperCase() !== source.county) return null;
    const unitRaw = get('MUNICIPALITY_NAME');
    const unitClass = get('MUNICIPALITY_CLASS');
    const title = get('TITLE');
    if (unitRaw === '' || title === '') continue;
    const kind = CLASS_KINDS[unitClass] ?? null;
    const unitName = unitRaw.replace(NAME_SUFFIX, '');
    const nameCell = get('NAME');
    const { holder, role } = officialName(nameCell);
    if (holder === null) {
      if (nameCell !== '') unread.push(`${unitRaw}: ${title}: ${nameCell}`);
      continue;
    }
    const party = get('POLITICAL_AFFILIATION');
    const yte = get('YTE');
    const termEnd = /^\d{4}$/u.test(yte) ? yte : null;
    const selection = /^Elected\b/iu.test(title)
      ? 'elected'
      : /^Appointed\b/iu.test(title)
        ? 'appointed'
        : null;
    rows.push(
      directoryRow({
        directory: PA_DCED_OFFICIALS.key,
        unit: {
          state: 'PA',
          name: unitName,
          kind,
          county: kind === 'county' ? null : county === '' ? null : county,
        },
        officeTitle: title,
        holder,
        role,
        party: party === '' ? null : party,
        termEnd,
        selection,
        unitSite: unitSiteOf(get('WEB_SITE'), unitName),
        sourceUrl: source.sourceUrl,
        quote: [unitRaw, unitClass, title, nameCell, party, yte].filter((v) => v !== '').join(', '),
        readOn: source.readOn,
        asOf: updatedDate(get('LAST_UPDATED_DATE')),
      }),
    );
  }
  return { rows, unread };
}

// S09 replaces an earlier directory on success. A partial list or an invalid
// report must interrupt this pass, so a prior verified read can retain its date.
function incomplete(ctx: RunContext, step: 'county_list' | 'export'): DirectoryRead {
  const directory = PA_DCED_OFFICIALS.key;
  ctx.log.warn('local.pa_report_failed', { directory, step, reason: 'incomplete' });
  return { kind: 'failed', directory };
}

/** Only a complete series of the requested county reports can replace the last read. */
export async function readPennsylvaniaOfficials(
  ctx: RunContext,
  deps: { readonly session: () => Promise<PaExportSession>; readonly counties?: readonly string[] },
): Promise<DirectoryRead> {
  const key = PA_DCED_OFFICIALS.key;
  let session: PaExportSession;
  let options: readonly { readonly value: string; readonly label: string }[];
  try {
    session = await deps.session();
    if (session.exportPostBack && deps.counties === undefined) {
      const { PA_EXPORT, parsePaWorkbook } = await import('./pa-statewide.ts');
      try {
        const exported = await session.exportPostBack(PA_EXPORT);
        if (
          exported.status !== 200 ||
          exported.finalUrl !== new URL(PA_EXPORT.relativeAction, PA_REPORT_PAGE).href
        )
          return incomplete(ctx, 'export');
        return parsePaWorkbook(exported.bytes, ctx.today) ?? incomplete(ctx, 'export');
      } catch (error) {
        return reportFailure(ctx, key, error, 'export');
      }
    }
    options = await session.readSelectOptions({
      pageUrl: PA_REPORT_PAGE,
      state: 'PA',
      select: PA_COUNTY_SELECT,
    });
  } catch (error) {
    return reportFailure(ctx, key, error, 'county_list');
  }
  const requested = deps.counties === undefined ? null : new Set(deps.counties);
  const counties = options.filter(
    (o) => COUNTY_CODE.test(o.value) && (!requested || requested.has(o.value)),
  );
  const expected = requested?.size ?? 67;
  if (
    !expected ||
    counties.length !== expected ||
    new Set(counties.map((o) => o.value)).size !== expected ||
    new Set(counties.map((o) => words(o.label).toUpperCase())).size !== expected ||
    counties.some((o) => !words(o.label))
  )
    return incomplete(ctx, 'county_list');
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let droppedContact = 0;
  for (const { value: county, label } of counties) {
    let csv: string;
    try {
      const exported = await session.exportAfterChoices({
        pageUrl: PA_REPORT_PAGE,
        state: 'PA',
        choices: [{ select: PA_COUNTY_SELECT, value: county }],
        presses: [...PA_PRESSES],
        buttonText: PA_CSV_EXPORT,
      });
      csv = Buffer.from(exported.bytes).toString('utf8');
    } catch (error) {
      return reportFailure(ctx, key, error, 'export');
    }
    const parsed = parsePaOfficials(csv, {
      sourceUrl: PA_REPORT_PAGE,
      readOn: ctx.today,
      county: words(label).toUpperCase(),
    });
    if (!parsed) return incomplete(ctx, 'export');
    const clean = cleanRows(parsed.rows);
    if (!clean.rows.length) return incomplete(ctx, 'export');
    droppedContact += clean.droppedContact;
    rows.push(...clean.rows);
    unread.push(...parsed.unread);
  }
  const unreadLines = withoutContact(unread);
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, counties.length, droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

function deferredError(error: BrowserExportError): boolean {
  return (
    error.result === 'disallowed' &&
    (error.reason === 'daily_cap' || error.reason === 'retry_later' || error.reason === 'host_cap')
  );
}

function reportFailure(
  ctx: RunContext,
  directory: string,
  error: unknown,
  step: 'county_list' | 'export',
): DirectoryRead {
  if (!(error instanceof BrowserExportError)) throw error;
  // No viewer URLs, session values, form data or arbitrary exception strings.
  const reason =
    /^(?:load|select|select_option|control|click|export_control|no_download|too_large|http_\d{3}|host_cap|daily_cap|retry_later|blocked_host|refused_path)$/u.test(
      error.reason,
    )
      ? error.reason
      : 'other';
  ctx.log.warn('local.pa_report_failed', { directory, step, reason });
  if (deferredError(error)) return { kind: 'deferred', directory };
  if (error.result === 'challenge' || error.result === 'disallowed') {
    return { kind: 'refused', directory, url: PA_REPORT_PAGE, status: null };
  }
  return { kind: 'fetch_error', directory, url: PA_REPORT_PAGE };
}
