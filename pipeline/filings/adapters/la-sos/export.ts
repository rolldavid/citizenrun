// Louisiana's candidate inquiry, statewide view: for each current election date, a visitor chooses
// the date, presses "Select All" and "View Candidates for Selected Race(s)", then "Export to CSV".
// The steps run in the browser session of the fetch layer (D-325 class b, D-331): robots.txt on every
// request and, through `refusePath`, the host's disallowed prefixes with letter case ignored too; the
// product-token user agent; the host's pace; images, fonts and other hosts' requests not sent; a
// challenge stops the host. An export carries candidates' addresses, phones and emails (D-084):
// nothing here logs or parses a field, and the bytes go only to the source's raw/filings/ key.
import { parse as parseCsv } from 'csv-parse/sync';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession, RefusePath, SelectOption } from '../../../lib/fetch/browser.ts';
import { robotsDecision } from '../../../lib/fetch/robots.ts';
import type { RobotsRules } from '../../../lib/fetch/robots.ts';
import { productToken } from '../../../lib/fetch/user-agent.ts';
import { addDays } from '@citizenrun/rules';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, RawPart, RawSnapshot } from '../../types.ts';
import { laLabelDate } from './elections.ts';

export const LA_SOURCE_ID = 'la-sos';
export const LA_STATE = 'LA';
/** The inquiry page; its statewide tab is the default. */
export const LA_LIST_URL = 'https://voterportal.sos.la.gov/candidateinquiry';
export const LA_HOST = 'voterportal.sos.la.gov';
/** The Election Date select; its labels are `MM/DD/YYYY`. */
export const LA_ELECTION_SELECT = '#ElectionId';
/** The controls pressed, in order, after the date is chosen: every office of the date, then the list. */
export const LA_PRESSES: readonly string[] = ['Select All', 'View Candidates for Selected Race(s)'];
/** The export control; it posts the chosen offices to /CandidateInquiry/StatewideCandidate/Export. */
export const LA_EXPORT_CONTROL = 'Export to CSV';
/** Dates kept: from this many days before today. */
export const LA_DAYS_BEFORE = 7;
/** Dates kept: to this many days after today. */
export const LA_DAYS_AFTER = 400;

/** The export's header, in order, as the portal writes it (seen 2026-12-04). */
export const LA_SOS_COLUMNS: readonly string[] = [
  'Election',
  'OfficeTitle',
  'OfficeTitleDescription',
  'NumberToBeElected',
  'BallotFirstName',
  'BallotLastName',
  'BallotSuffix',
  'Address',
  'City',
  'State',
  'Zip',
  'Address Mismatch',
  'Phone',
  'Email Address',
  'Party',
  'Race',
  'Gender',
  'Filed Date',
  'Outcome',
];

/** The candidate's address, phone and email columns; `parse` never reads them (D-084). */
export const LA_SOS_CONTACT_COLUMNS: readonly string[] = [
  'Address',
  'City',
  'State',
  'Zip',
  'Address Mismatch',
  'Phone',
  'Email Address',
];

/** The candidate's demographic columns; not allow-listed, so `parse` never reads them either. */
export const LA_SOS_DEMOGRAPHIC_COLUMNS: readonly string[] = ['Race', 'Gender'];

/**
 * The browser-session functions `exportLaLists` calls (pipeline/lib/fetch/browser.ts), so a test
 * injects a fake. Each loads the page through the session's route decision and changes a select
 * only by choosing one of its options (D-331).
 */
export type LaSosExportDeps = Pick<
  FormBrowserSession,
  'readSelectOptions' | 'exportAfterChoices' | 'readTablePages'
>;

/**
 * The host's robots.txt read with letter case ignored (WP1's finding: the portal answers several
 * spellings of a path): true refuses a request to the host whose path any group for our token, or
 * else `*`, disallows once both are lower-cased. Other hosts are left to the session.
 */
export function laRefusePath(rules: RobotsRules): RefusePath {
  const lowered: RobotsRules = {
    groups: rules.groups.map((group) => ({
      agents: group.agents,
      rules: group.rules.map((rule) => ({
        allow: rule.allow,
        pattern: rule.pattern.toLowerCase(),
      })),
    })),
  };
  const token = productToken();
  return (host, path) =>
    host === LA_HOST && robotsDecision(lowered, token, path.toLowerCase()) === 'disallowed';
}

/** The Election Date options whose date lies from `today` minus 7 days to `today` plus 400 days, in page order. */
export function electionsInRange(
  options: readonly SelectOption[],
  today: string,
): readonly SelectOption[] {
  const from = addDays(today, -LA_DAYS_BEFORE);
  const to = addDays(today, LA_DAYS_AFTER);
  return options.filter((option) => {
    if (option.value.trim() === '') {
      return false;
    }
    const date = laLabelDate(option.label);
    return date !== null && date >= from && date <= to;
  });
}

/** One election's part URL: the inquiry page with the election id as its fragment (a part's identity, never requested). */
export function laPartUrl(electionId: string): string {
  return `${LA_LIST_URL}#election=${encodeURIComponent(electionId)}`;
}

/** The fetch layer's refusal as the adapter's: robots `disallowed`, a challenge `challenge`, anything else `fetch_failed`. */
export function asLaFetchError(error: unknown): FilingFetchError {
  if (error instanceof FilingFetchError) {
    return error;
  }
  if (error instanceof BrowserExportError) {
    switch (error.result) {
      case 'disallowed':
        return new FilingFetchError('disallowed');
      case 'challenge':
        return new FilingFetchError('challenge');
      case 'error':
        return new FilingFetchError('fetch_failed');
    }
  }
  return new FilingFetchError('fetch_failed');
}

/**
 * Every in-range election's export as a part: reads the Election Date options, then for each kept
 * date, in the page's order, chooses it, presses LA_PRESSES and the export control, and keeps the
 * download in memory, labelled with the date as shown. Merges each part's label into the source's
 * parts.json. Never types into a field, posts a form by hand or calls the portal's endpoints
 * (D-331). A refusal ends the fetch; nothing is retried by another URL.
 */
export async function exportLaLists(
  ctx: AdapterContext,
  deps: LaSosExportDeps,
): Promise<readonly RawPart[]> {
  const fetchedAt = ctx.run.now.toISOString();
  const parts: RawPart[] = [];
  try {
    const options = await deps.readSelectOptions({
      pageUrl: LA_LIST_URL,
      state: LA_STATE,
      select: LA_ELECTION_SELECT,
    });
    for (const option of electionsInRange(options, ctx.run.today)) {
      const exported = await deps.exportAfterChoices({
        pageUrl: LA_LIST_URL,
        state: LA_STATE,
        choices: [{ select: LA_ELECTION_SELECT, value: option.value }],
        presses: LA_PRESSES,
        buttonText: LA_EXPORT_CONTROL,
      });
      parts.push({
        url: laPartUrl(option.value),
        label: option.label,
        fetchedAt,
        body: exported.bytes,
      });
    }
  } catch (error) {
    throw asLaFetchError(error);
  }
  if (parts.length > 0) {
    await mergeParts(
      ctx.run.bucket,
      LA_SOURCE_ID,
      parts.map((part) => ({ url: part.url, label: part.label, seenAt: fetchedAt })),
    );
  }
  return parts;
}

const BOM = String.fromCharCode(0xfeff);

/** A part's records, header first; FilingFormatError for a page, an empty body, a malformed CSV or another header. */
function partRecords(part: RawPart): string[][] {
  let text = Buffer.from(part.body).toString('utf8');
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('a part is a page, not a list');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: false, skip_empty_lines: true });
  } catch {
    // The parser's message can quote a field of the list, so it is not passed on.
    throw new FilingFormatError('a part is not a readable list');
  }
  const [header] = records;
  if (
    header === undefined ||
    header.length !== LA_SOS_COLUMNS.length ||
    header.some((column, index) => column.trim() !== LA_SOS_COLUMNS[index])
  ) {
    throw new FilingFormatError('a part does not have the export header');
  }
  return records;
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * One CSV from the exports, parts sorted by url then label: `PartUrl,PartLabel,` then LA_SOS_COLUMNS,
 * each data row prefixed with its part's URL and label; every field quoted, `\r\n` line ends. Same
 * parts, same bytes. A part that is not a CSV with the export's header is FilingFormatError.
 */
export function combineLaParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [['PartUrl', 'PartLabel', ...LA_SOS_COLUMNS].map(quoted).join(',')];
  for (const part of sorted) {
    const [, ...rows] = partRecords(part);
    for (const row of rows) {
      lines.push([part.url, part.label ?? '', ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/** The adapter's fetch: exportLaLists, combineLaParts, then putRawSnapshot. Never null (the portal answers no conditional request). */
export async function fetchLaLists(
  ctx: AdapterContext,
  deps: LaSosExportDeps,
): Promise<RawSnapshot> {
  const parts = await exportLaLists(ctx, deps);
  if (parts.length === 0) {
    throw new FilingFetchError('fetch_failed', 'no election date in range');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: LA_STATE,
    source: LA_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body: combineLaParts(parts),
    url: LA_LIST_URL,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}
