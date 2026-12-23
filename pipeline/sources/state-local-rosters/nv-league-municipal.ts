// Nevada Municipal Mayors and Official Municipal Websites from the Nevada League
// of Cities & Municipalities (`https://nvleague.com/mayors-chairs/` and
// `https://nvleague.com/member-municipalities/`).
//
// Reads only sitting elected Nevada city mayors (excluding unincorporated town advisory
// boards and general improvement district chairs from Mayor titles) and validated official
// municipal websites (`unitSite`). All emails, telephone numbers, and street addresses
// are discarded at parse, and every emitted row passes `cleanRows`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const NV_LEAGUE_MAYORS_URL = 'https://nvleague.com/mayors-chairs/';
export const NV_LEAGUE_MEMBERS_URL = 'https://nvleague.com/member-municipalities/';

export const NV_LEAGUE_MUNICIPAL: DirectorySource = {
  key: 'nv-league-municipal',
  state: 'NV',
  name: 'Nevada League of Cities & Municipalities Directory (Mayors and Websites)',
  publisher: 'Nevada League of Cities & Municipalities',
  url: NV_LEAGUE_MAYORS_URL,
  hosts: ['nvleague.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'unitSite'],
  notes:
    'Sitting elected Nevada city mayors and validated official municipal websites from the Nevada League of Cities & Municipalities; emails, phone numbers, and street addresses are dropped at parse.',
};

const MAX_HTML_BYTES = 1_500_000;

/** All 19 incorporated Nevada cities (including consolidated Carson City). */
const NV_INCORPORATED_CITIES: ReadonlySet<string> = new Set([
  'boulder city',
  'caliente',
  'carlin',
  'carson city',
  'elko',
  'ely',
  'fallon',
  'fernley',
  'henderson',
  'las vegas',
  'lovelock',
  'mesquite',
  'north las vegas',
  'reno',
  'sparks',
  'wells',
  'west wendover',
  'winnemucca',
  'yerington',
]);

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|pro[-\s]?tem|temporary|tbd|pending|retired|former|resigned|deceased|elect|none|n\/a|unknown)\b/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'nvleague.com',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'google.com',
]);

function canonicalSite(raw: string | null | undefined): string | null {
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

/** Classifies a Nevada League municipality label into a DirectoryUnit (and whether it is an incorporated city). */
export function parseNvMunicipality(raw: string): {
  readonly unit: DirectoryUnit;
  readonly isIncorporatedCity: boolean;
} | null {
  const label = words(raw);
  if (label === '') return null;

  if (/\bGID$/iu.test(label)) {
    const clean = words(label.replace(/\bGID$/iu, 'General Improvement District'));
    return {
      unit: { state: 'NV', name: clean, kind: 'special_district', county: null },
      isIncorporatedCity: false,
    };
  }

  if (/^Town\s+of\s+/iu.test(label)) {
    const clean = words(label.replace(/^Town\s+of\s+/iu, ''));
    return clean === ''
      ? null
      : {
          unit: { state: 'NV', name: clean, kind: 'town', county: null },
          isIncorporatedCity: false,
        };
  }

  const cityBase = words(label.replace(/^City\s+of\s+/iu, ''));
  if (NV_INCORPORATED_CITIES.has(cityBase.toLowerCase())) {
    const canonicalName =
      cityBase.toLowerCase() === 'carson city' ? 'Carson City' : `${cityBase} city`;
    return {
      unit: { state: 'NV', name: canonicalName, kind: 'city', county: null },
      isIncorporatedCity: true,
    };
  }

  return null;
}

/** Maps a Nevada League city mayor row to `{jurisdiction} Mayor` in `nv/municipal.yaml`. */
export function nvLeagueMayorTitle(unitName: string, role: string): string | null {
  if (role !== 'Mayor') return null;
  if (unitName === 'Carson City' || unitName.endsWith(' city')) {
    return `${unitName} Mayor`;
  }
  return null;
}

/** Parses the Nevada League Mayors & Chairs page, retaining only sitting elected incorporated-city mayors. */
export function parseNvLeagueMayors(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
} | null {
  const $ = load(html);
  const headings = $('.ova-heading');
  if (headings.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let unread = 0;

  headings.each((_, el) => {
    const nameRaw = words($(el).find('h4.title').first().text());
    const muniRaw = words($(el).find('p.sub-title').first().text());
    if (nameRaw === '' || muniRaw === '') return;

    const muni = parseNvMunicipality(muniRaw);
    if (muni === null || !muni.isIncorporatedCity) return;

    const stripped = words(nameRaw.replace(/^(?:Hon\.?|Mayor|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu, ''));
    if (stripped === '' || NON_INCUMBENT.test(stripped)) {
      unread += 1;
      return;
    }

    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread += 1;
      return;
    }

    const key = muni.unit.name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rawRows.push(
      directoryRow({
        directory: NV_LEAGUE_MUNICIPAL.key,
        unit: muni.unit,
        officeTitle: 'Mayor',
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${muniRaw} | Mayor | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  });

  if (rawRows.length === 0) return null;
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Parses the Nevada League Member Municipalities page for validated official municipal/GID websites. */
export function parseNvLeagueMemberSites(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
} | null {
  const $ = load(html);
  const headings = $('.ova-heading');
  if (headings.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();

  headings.each((_, el) => {
    const muniRaw = words($(el).find('h4.title').first().text());
    if (muniRaw === '') return;
    const muni = parseNvMunicipality(muniRaw);
    if (muni === null) return;

    // Website link sits in the next sibling icon-box widget inside the same Elementor column.
    const column = $(el).closest('.elementor-widget-wrap, .e-con-inner, .elementor-column');
    const links = column.find('a[href]').toArray();
    let site: string | null = null;
    for (const link of links) {
      const href = $(link).attr('href') ?? '';
      if (/^(?:mailto:|tel:)/iu.test(href)) continue;
      const candidate = canonicalSite(href);
      if (candidate !== null) {
        site = candidate;
        break;
      }
    }
    if (site === null) return;

    const key = muni.unit.name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rawRows.push(
      directoryRow({
        directory: NV_LEAGUE_MUNICIPAL.key,
        unit: muni.unit,
        unitSite: site,
        sourceUrl: opts.sourceUrl,
        quote: `${muniRaw} | ${site}`,
        readOn: opts.readOn,
      }),
    );
  });

  if (rawRows.length === 0) return null;
  return cleanRows(rawRows);
}

/** Fetches sitting Nevada city mayors and official municipal websites from the Nevada League of Cities. */
export async function readNvLeagueMunicipal(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NV_LEAGUE_MUNICIPAL.key;
  const mayorsFile = await fetchBody(ctx, NV_LEAGUE_MAYORS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'NV',
  });
  if (mayorsFile.kind !== 'ok') return readFailure(directory, mayorsFile);

  const mayorsParsed = parseNvLeagueMayors(new TextDecoder('utf-8').decode(mayorsFile.bytes), {
    sourceUrl: mayorsFile.finalUrl,
    readOn: ctx.today,
  });
  if (mayorsParsed === null || mayorsParsed.rows.length === 0) {
    return { kind: 'format', directory, url: mayorsFile.finalUrl };
  }

  let documents = 1;
  let droppedContact = mayorsParsed.droppedContact;
  const rows: DirectoryRow[] = [...mayorsParsed.rows];

  const membersFile = await fetchBody(ctx, NV_LEAGUE_MEMBERS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'NV',
  });
  if (membersFile.kind === 'ok') {
    documents += 1;
    const membersParsed = parseNvLeagueMemberSites(
      new TextDecoder('utf-8').decode(membersFile.bytes),
      {
        sourceUrl: membersFile.finalUrl,
        readOn: ctx.today,
      },
    );
    if (membersParsed !== null) {
      droppedContact += membersParsed.droppedContact;
      rows.push(...membersParsed.rows);
    }
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, mayorsParsed.unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
