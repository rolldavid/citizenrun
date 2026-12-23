// Missouri Soil and Water Conservation Districts official websites directory from the Missouri
// Department of Natural Resources Soil and Water Conservation Program portal
// (`https://mosoilandwater.land/`).
//
// Reads the statewide county dropdown listing all 114 Missouri Soil and Water Conservation
// Districts and emits each district's official portal website URL. Zero personal contact data is
// read or retained.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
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

export const SOURCE_IDS = ['mo-dnr-swcd-websites'] as const;

export const MO_SWCD_WEBSITES_URL = 'https://mosoilandwater.land/';

export const MO_DNR_SWCD_WEBSITES: DirectorySource = {
  key: 'mo-dnr-swcd-websites',
  state: 'MO',
  name: 'Missouri Soil and Water Conservation Districts Portal Directory',
  publisher: 'Missouri Department of Natural Resources',
  url: MO_SWCD_WEBSITES_URL,
  hosts: ['mosoilandwater.land'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.mo.gov/privacy-policy/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Single-page statewide portal index of all 114 Missouri Soil and Water Conservation Districts on mosoilandwater.land; emits each district name and official district website URL with zero personal contact data.',
};

const MAX_BYTES = 500_000;
const OPTION_VALUE_RE = /^[a-f0-9]+::\/([A-Za-z0-9._%-]+)$/u;

/** Parses the Missouri SWCD portal homepage dropdown into one DirectoryRow per district. */
export function parseMoSwcdWebsites(
  html: string,
  day: string,
  sourceUrl: string = MO_SWCD_WEBSITES_URL,
): DirectoryRead {
  const directory = MO_DNR_SWCD_WEBSITES.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const options = $('select option[value]').toArray();
  if (options.length === 0) return invalid;

  const seenSlugs = new Set<string>();
  const candidates: DirectoryRow[] = [];

  for (const el of options) {
    const rawValue = words($(el).attr('value') ?? '');
    const rawCounty = words($(el).text());
    const match = OPTION_VALUE_RE.exec(rawValue);
    if (!match?.[1] || rawCounty === '' || /^select\b/iu.test(rawCounty)) continue;

    const slug = match[1];
    const key = slug.toLowerCase();
    if (seenSlugs.has(key)) continue;
    seenSlugs.add(key);

    const unitSite = officialUrl(`https://mosoilandwater.land/${slug}`);
    if (unitSite === null) continue;

    const county = words(rawCounty.replace(/\s*\(county\)\s*$/iu, '').replace(/\s+County$/iu, ''));
    const districtName = `${county} County Soil and Water Conservation District`;

    candidates.push(
      directoryRow({
        directory,
        unit: {
          state: 'MO',
          name: districtName,
          kind: 'special_district',
          county,
        },
        unitSite,
        sourceUrl,
        quote: `${rawCounty} -> /${slug}`,
        readOn: day,
      }),
    );
  }

  if (candidates.length === 0) return invalid;
  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Reads the Missouri Soil and Water Conservation Districts homepage through the fetcher. */
export async function readMoSwcdWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MO_DNR_SWCD_WEBSITES.key;
  const res = await fetchBody(ctx, MO_SWCD_WEBSITES_URL, {
    class: 'adapter',
    state: 'MO',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    const html = new TextDecoder('utf-8', { fatal: true }).decode(res.bytes);
    return parseMoSwcdWebsites(html, ctx.today, res.finalUrl);
  } catch {
    return { kind: 'format', directory, url: res.finalUrl };
  }
}
