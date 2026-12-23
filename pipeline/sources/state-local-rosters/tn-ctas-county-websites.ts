// Tennessee County Official Websites and County Commission Meeting Schedules from
// the University of Tennessee County Technical Assistance Service (CTAS)
// (`https://www.ctas.tennessee.edu/counties_websites` and
// `https://www.ctas.tennessee.edu/counties_meetingtimes`).
//
// Emits validated official county root URLs (`unitSite`) and county commission regular
// meeting schedules (`meetingSchedule`) across all 95 Tennessee counties. Contains no
// personal contact fields; every emitted row passes `cleanRows`.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { normalizeTnCounty } from './tn-ctas-county-mayors.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const TN_CTAS_WEBSITES_URL = 'https://www.ctas.tennessee.edu/counties_websites';
export const TN_CTAS_MEETINGS_URL = 'https://www.ctas.tennessee.edu/counties_meetingtimes';

export const TN_CTAS_COUNTY_WEBSITES: DirectorySource = {
  key: 'tn-ctas-county-websites',
  state: 'TN',
  name: 'Tennessee CTAS County Websites and Commission Meeting Times',
  publisher: 'University of Tennessee County Technical Assistance Service',
  url: TN_CTAS_WEBSITES_URL,
  hosts: ['www.ctas.tennessee.edu'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ctas.tennessee.edu/privacy-statement',
    sentence:
      'State university public service directory; the privacy statement restricts only graphics/image reproduction and places no limit on reading or reusing public county listings.',
    readOn: '2026-12-23',
  },
  fields: ['unitSite', 'bodyName', 'meetingSchedule'],
  notes:
    'Official county root websites and county legislative body meeting schedules for all 95 Tennessee counties from UT CTAS.',
};

const MAX_HTML_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'wikipedia.org',
  'tennessee.edu',
  'tn.gov',
  'google.com',
]);

function canonicalCountySite(raw: string | null | undefined): string | null {
  const safe = officialUrl(raw);
  if (safe === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return `${parsed.origin}/`;
}

/** Parses the CTAS county websites HTML table into a map of canonical county name -> root URL. */
export function parseTnCtasCountyWebsites(html: string): Map<string, string> | null {
  const $ = load(html);
  const trs = $('table tbody tr');
  if (trs.length === 0) return null;

  const sites = new Map<string, string>();
  trs.each((_, tr) => {
    const county = normalizeTnCounty($(tr).find('td.views-field-title').first().text());
    if (county === null) return;
    const href =
      $(tr).find('td.views-field-field-website a[href]').first().attr('href') ??
      words($(tr).find('td.views-field-field-website').first().text());
    const site = canonicalCountySite(href);
    if (site !== null && !sites.has(county)) {
      sites.set(county, site);
    }
  });
  return sites.size > 0 ? sites : null;
}

/** Parses the CTAS county commission meeting times table into a map of county -> schedule. */
export function parseTnCtasCountyMeetings(html: string): Map<string, string> | null {
  const $ = load(html);
  const trs = $('table tbody tr');
  if (trs.length === 0) return null;

  const meetings = new Map<string, string>();
  trs.each((_, tr) => {
    const county = normalizeTnCounty($(tr).find('td.views-field-title').first().text());
    if (county === null) return;
    const schedule = words(
      $(tr).find('td.views-field-field-county-legislature-meeting').first().text(),
    );
    if (schedule === '' || schedule.length > 240 || looksPersonal(schedule)) return;
    if (!meetings.has(county)) {
      meetings.set(county, schedule);
    }
  });
  return meetings.size > 0 ? meetings : null;
}

/** Combines CTAS websites and meeting schedules into `DirectoryRow` records. */
export function buildTnCtasCountyInfoRows(
  sites: ReadonlyMap<string, string>,
  meetings: ReadonlyMap<string, string>,
  opts: { readonly websitesUrl: string; readonly meetingsUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const counties = [...new Set([...sites.keys(), ...meetings.keys()])].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const rawRows: DirectoryRow[] = [];

  for (const county of counties) {
    const unitSite = sites.get(county) ?? null;
    const meetingSchedule = meetings.get(county) ?? null;
    if (unitSite === null && meetingSchedule === null) continue;

    const quoteParts = [county];
    if (unitSite !== null) quoteParts.push(unitSite);
    if (meetingSchedule !== null) quoteParts.push(`Meetings: ${meetingSchedule}`);

    rawRows.push(
      directoryRow({
        directory: TN_CTAS_COUNTY_WEBSITES.key,
        unit: { state: 'TN', name: county, kind: 'county', county: null },
        bodyName: meetingSchedule !== null ? 'County Commission' : null,
        meetingSchedule,
        unitSite,
        sourceUrl: unitSite !== null ? opts.websitesUrl : opts.meetingsUrl,
        quote: quoteParts.join(' | '),
        readOn: opts.readOn,
      }),
    );
  }

  return cleanRows(rawRows);
}

/** Fetches Tennessee county websites and commission meeting times from UT CTAS. */
export async function readTnCtasCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TN_CTAS_COUNTY_WEBSITES.key;
  const webFile = await fetchBody(ctx, TN_CTAS_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'TN',
  });
  if (webFile.kind !== 'ok') return readFailure(directory, webFile);

  const webHtml = new TextDecoder('utf-8').decode(webFile.bytes);
  const sites = parseTnCtasCountyWebsites(webHtml);
  if (sites === null) return { kind: 'format', directory, url: webFile.finalUrl };

  let documents = 1;
  let meetings = new Map<string, string>();
  let meetingsUrl = TN_CTAS_MEETINGS_URL;
  const meetFile = await fetchBody(ctx, TN_CTAS_MEETINGS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'TN',
  });
  if (meetFile.kind === 'ok') {
    documents += 1;
    meetingsUrl = meetFile.finalUrl;
    const parsedMeet = parseTnCtasCountyMeetings(new TextDecoder('utf-8').decode(meetFile.bytes));
    if (parsedMeet !== null) meetings = parsedMeet;
  }

  const cleaned = buildTnCtasCountyInfoRows(sites, meetings, {
    websitesUrl: webFile.finalUrl,
    meetingsUrl,
    readOn: ctx.today,
  });
  if (cleaned.rows.length === 0) return { kind: 'format', directory, url: webFile.finalUrl };

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
