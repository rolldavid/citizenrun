// City and County of San Francisco sitting elected officials from the official SF.gov
// department pages (`www.sf.gov`, embedded Next.js CMS payload).
//
// Reads the Board of Supervisors (11 district seats), Office of the Mayor, and Office of the
// Assessor-Recorder from `www.sf.gov`, where `robots.txt` allows all three pages and the SF.gov
// disclaimer places no restriction on automated reading. Only live profiles with explicit office
// and district labels are kept; vacant, acting, or interim entries and any contact text are
// excluded.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SF_BOARD_URL = 'https://www.sf.gov/departments--board-supervisors';
export const SF_MAYOR_URL = 'https://www.sf.gov/departments--office-mayor';
export const SF_ASSESSOR_URL = 'https://www.sf.gov/departments--assessor-recorder';

export const CA_SF_OFFICIALS: DirectorySource = {
  key: 'ca-sf-officials',
  state: 'CA',
  publisher: 'City and County of San Francisco',
  name: 'San Francisco Elected Officials (SF.gov)',
  url: SF_BOARD_URL,
  hosts: ['www.sf.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sf.gov/information--disclaimer-sfgov',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role'],
  notes:
    'Sitting San Francisco Board of Supervisors (Districts 1-11), Mayor, and Assessor-Recorder read from official www.sf.gov CMS pages.',
};

const SF_UNIT: DirectoryUnit = {
  name: 'San Francisco city',
  kind: 'city',
  state: 'CA',
  county: null,
};

const MAX_PAGE_BYTES = 2_500_000;
const DISTRICT_RE = /^District\s+([1-9]|1[01])$/iu;
const NON_SITTING =
  /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled|office of|district office)\b/iu;

const SfProfileSchema = z.object({
  value: z.object({
    role: z.string().optional(),
    profile_page: z.object({
      title: z.string().min(1).max(160),
      live: z.boolean().optional(),
      primary_job_title: z.string().optional(),
      primary_job_title_line_2: z.string().optional(),
      primary_agency: z
        .object({
          title: z.string().optional(),
        })
        .optional(),
    }),
  }),
});

const SfNextDataSchema = z.object({
  props: z.object({
    pageProps: z.object({
      page: z.object({
        title: z.string().optional(),
        people: z
          .array(
            z.object({
              value: z.object({
                title: z.string().optional(),
                profiles: z.array(SfProfileSchema).optional(),
              }),
            }),
          )
          .optional(),
      }),
    }),
  }),
});

function extractNextData(html: string): z.infer<typeof SfNextDataSchema> | null {
  const $ = load(html);
  const raw = $('script#__NEXT_DATA__').first().text().trim();
  if (!raw) return null;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return null;
  }
  const checked = SfNextDataSchema.safeParse(parsedJson);
  return checked.success ? checked.data : null;
}

export function parseSfBoardOfSupervisors(
  html: string,
  day: string,
  sourceUrl: string = SF_BOARD_URL,
): DirectoryRow[] | null {
  const data = extractNextData(html);
  if (!data) return null;
  const groups = data.props.pageProps.page.people ?? [];
  const rows: DirectoryRow[] = [];
  const seenDistricts = new Set<string>();
  const seenNames = new Set<string>();

  for (const group of groups) {
    for (const item of group.value.profiles ?? []) {
      const profile = item.value.profile_page;
      if (profile.live === false) continue;
      const agency = words(profile.primary_agency?.title ?? '');
      if (agency !== '' && agency.toLowerCase() !== 'board of supervisors') continue;

      const districtText = words(profile.primary_job_title_line_2 ?? '');
      const districtMatch = DISTRICT_RE.exec(districtText);
      if (!districtMatch?.[1]) continue;
      const seat = `District ${districtMatch[1]}`;
      if (seenDistricts.has(seat)) return null;

      const rawName = words(profile.title);
      if (!rawName || NON_SITTING.test(rawName)) continue;
      const holder = holderName(rawName);
      if (!holder) continue;

      const nameKey = holder.full.toLowerCase();
      if (seenNames.has(nameKey)) return null;
      seenDistricts.add(seat);
      seenNames.add(nameKey);

      const printedRole = words(item.value.role ?? '');
      const role =
        printedRole !== '' && printedRole.toLowerCase() !== 'supervisor' ? printedRole : null;

      rows.push(
        directoryRow({
          directory: CA_SF_OFFICIALS.key,
          unit: SF_UNIT,
          officeTitle: 'Supervisor',
          bodyName: 'Board of Supervisors',
          seat,
          holder,
          role,
          sourceUrl,
          readOn: day,
          quote: `Board of Supervisors … ${seat} … ${printedRole || 'Supervisor'} … ${holder.full}`,
        }),
      );
    }
  }
  return rows.length > 0 ? rows : null;
}

export function parseSfSingleOfficer(
  html: string,
  officeTitle: 'Mayor' | 'Assessor-Recorder',
  day: string,
  sourceUrl: string,
): DirectoryRow | null {
  const data = extractNextData(html);
  if (!data) return null;
  const groups = data.props.pageProps.page.people ?? [];
  const liveNames: string[] = [];
  for (const group of groups) {
    for (const item of group.value.profiles ?? []) {
      const profile = item.value.profile_page;
      if (profile.live === false) continue;
      const name = words(profile.title);
      if (!name || NON_SITTING.test(name)) continue;
      if (!liveNames.some((n) => n.toLowerCase() === name.toLowerCase())) {
        liveNames.push(name);
      }
    }
  }
  if (liveNames.length !== 1 || !liveNames[0]) return null;
  const holder = holderName(liveNames[0]);
  if (!holder) return null;
  return directoryRow({
    directory: CA_SF_OFFICIALS.key,
    unit: SF_UNIT,
    officeTitle,
    holder,
    sourceUrl,
    readOn: day,
    quote: `${officeTitle} … ${holder.full}`,
  });
}

export function parseSfOfficialsPages(
  pages: {
    readonly boardHtml: string;
    readonly mayorHtml?: string | null;
    readonly assessorHtml?: string | null;
  },
  day: string,
): DirectoryRead {
  const directory = CA_SF_OFFICIALS.key;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) {
    return { kind: 'format', directory, url: SF_BOARD_URL };
  }
  const boardRows = parseSfBoardOfSupervisors(pages.boardHtml, day, SF_BOARD_URL);
  if (!boardRows) return { kind: 'format', directory, url: SF_BOARD_URL };

  const candidates: DirectoryRow[] = [...boardRows];
  let docs = 1;
  if (pages.mayorHtml) {
    docs += 1;
    const mayor = parseSfSingleOfficer(pages.mayorHtml, 'Mayor', day, SF_MAYOR_URL);
    if (mayor) candidates.push(mayor);
  }
  if (pages.assessorHtml) {
    docs += 1;
    const assessor = parseSfSingleOfficer(
      pages.assessorHtml,
      'Assessor-Recorder',
      day,
      SF_ASSESSOR_URL,
    );
    if (assessor) candidates.push(assessor);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return { kind: 'format', directory, url: SF_BOARD_URL };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, docs, droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readSfOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SF_OFFICIALS.key;
  const decoder = new TextDecoder('utf-8', { fatal: true });

  const boardRes = await fetchBody(ctx, SF_BOARD_URL, {
    class: 'adapter',
    state: 'CA',
    maxBytes: MAX_PAGE_BYTES,
  });
  if (boardRes.kind !== 'ok') return readFailure(directory, boardRes);

  let boardHtml: string;
  try {
    boardHtml = decoder.decode(boardRes.bytes);
  } catch {
    return { kind: 'format', directory, url: SF_BOARD_URL };
  }

  const optionalHtml = async (url: string): Promise<string | null> => {
    const res = await fetchBody(ctx, url, {
      class: 'adapter',
      state: 'CA',
      maxBytes: MAX_PAGE_BYTES,
    });
    if (res.kind !== 'ok') return null;
    try {
      return decoder.decode(res.bytes);
    } catch {
      return null;
    }
  };

  const mayorHtml = await optionalHtml(SF_MAYOR_URL);
  const assessorHtml = await optionalHtml(SF_ASSESSOR_URL);
  return parseSfOfficialsPages({ boardHtml, mayorHtml, assessorHtml }, ctx.today);
}
