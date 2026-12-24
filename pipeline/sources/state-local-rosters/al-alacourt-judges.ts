// Alabama sitting elected Circuit Court Judges and District Court Judges across official Alabama
// Administrative Office of Courts county websites (`*.alacourt.gov`, indexed from
// `www.alacourt.gov/JudicialCircuits.aspx`).
//
// Reads ONLY each county court site's Circuit Judges and District Judges pages (handling both the
// `.member-content` card layout and the `<h4>Honorable Name, Circuit/District Judge</h4>` heading
// layout), skipping appointed magistrates, referees, retired/senior judges, vacancies, and all
// street addresses, phone numbers, and contact links.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, withoutContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['al-alacourt-judges'] as const;

export const AL_JUDICIAL_CIRCUITS_URL = 'https://www.alacourt.gov/JudicialCircuits.aspx';

type AlCountyCircuitSpec = {
  readonly slug: string;
  readonly county: string;
  readonly circuitOrdinal: string;
  readonly circuitNumber: number;
};

// All 67 Alabama counties mapped to their statutory Judicial Circuit (Ala. Code § 12-11-2).
export const AL_COUNTY_CIRCUITS: readonly AlCountyCircuitSpec[] = [
  { slug: 'autauga', county: 'Autauga County', circuitOrdinal: '19th', circuitNumber: 19 },
  { slug: 'baldwin', county: 'Baldwin County', circuitOrdinal: '28th', circuitNumber: 28 },
  { slug: 'barbour', county: 'Barbour County', circuitOrdinal: '3rd', circuitNumber: 3 },
  { slug: 'bibb', county: 'Bibb County', circuitOrdinal: '4th', circuitNumber: 4 },
  { slug: 'blount', county: 'Blount County', circuitOrdinal: '41st', circuitNumber: 41 },
  { slug: 'bullock', county: 'Bullock County', circuitOrdinal: '3rd', circuitNumber: 3 },
  { slug: 'butler', county: 'Butler County', circuitOrdinal: '2nd', circuitNumber: 2 },
  { slug: 'calhoun', county: 'Calhoun County', circuitOrdinal: '7th', circuitNumber: 7 },
  { slug: 'chambers', county: 'Chambers County', circuitOrdinal: '5th', circuitNumber: 5 },
  { slug: 'cherokee', county: 'Cherokee County', circuitOrdinal: '9th', circuitNumber: 9 },
  { slug: 'chilton', county: 'Chilton County', circuitOrdinal: '19th', circuitNumber: 19 },
  { slug: 'choctaw', county: 'Choctaw County', circuitOrdinal: '1st', circuitNumber: 1 },
  { slug: 'clarke', county: 'Clarke County', circuitOrdinal: '1st', circuitNumber: 1 },
  { slug: 'clay', county: 'Clay County', circuitOrdinal: '40th', circuitNumber: 40 },
  { slug: 'cleburne', county: 'Cleburne County', circuitOrdinal: '7th', circuitNumber: 7 },
  { slug: 'coffee', county: 'Coffee County', circuitOrdinal: '12th', circuitNumber: 12 },
  { slug: 'colbert', county: 'Colbert County', circuitOrdinal: '31st', circuitNumber: 31 },
  { slug: 'conecuh', county: 'Conecuh County', circuitOrdinal: '35th', circuitNumber: 35 },
  { slug: 'coosa', county: 'Coosa County', circuitOrdinal: '40th', circuitNumber: 40 },
  { slug: 'covington', county: 'Covington County', circuitOrdinal: '22nd', circuitNumber: 22 },
  { slug: 'crenshaw', county: 'Crenshaw County', circuitOrdinal: '2nd', circuitNumber: 2 },
  { slug: 'cullman', county: 'Cullman County', circuitOrdinal: '32nd', circuitNumber: 32 },
  { slug: 'dale', county: 'Dale County', circuitOrdinal: '33rd', circuitNumber: 33 },
  { slug: 'dallas', county: 'Dallas County', circuitOrdinal: '4th', circuitNumber: 4 },
  { slug: 'dekalb', county: 'DeKalb County', circuitOrdinal: '9th', circuitNumber: 9 },
  { slug: 'elmore', county: 'Elmore County', circuitOrdinal: '19th', circuitNumber: 19 },
  { slug: 'escambia', county: 'Escambia County', circuitOrdinal: '21st', circuitNumber: 21 },
  { slug: 'etowah', county: 'Etowah County', circuitOrdinal: '16th', circuitNumber: 16 },
  { slug: 'fayette', county: 'Fayette County', circuitOrdinal: '24th', circuitNumber: 24 },
  { slug: 'franklin', county: 'Franklin County', circuitOrdinal: '34th', circuitNumber: 34 },
  { slug: 'geneva', county: 'Geneva County', circuitOrdinal: '33rd', circuitNumber: 33 },
  { slug: 'greene', county: 'Greene County', circuitOrdinal: '17th', circuitNumber: 17 },
  { slug: 'hale', county: 'Hale County', circuitOrdinal: '4th', circuitNumber: 4 },
  { slug: 'henry', county: 'Henry County', circuitOrdinal: '20th', circuitNumber: 20 },
  { slug: 'houston', county: 'Houston County', circuitOrdinal: '20th', circuitNumber: 20 },
  { slug: 'jackson', county: 'Jackson County', circuitOrdinal: '38th', circuitNumber: 38 },
  { slug: 'jefferson', county: 'Jefferson County', circuitOrdinal: '10th', circuitNumber: 10 },
  { slug: 'lamar', county: 'Lamar County', circuitOrdinal: '24th', circuitNumber: 24 },
  { slug: 'lauderdale', county: 'Lauderdale County', circuitOrdinal: '11th', circuitNumber: 11 },
  { slug: 'lawrence', county: 'Lawrence County', circuitOrdinal: '36th', circuitNumber: 36 },
  { slug: 'lee', county: 'Lee County', circuitOrdinal: '37th', circuitNumber: 37 },
  { slug: 'limestone', county: 'Limestone County', circuitOrdinal: '39th', circuitNumber: 39 },
  { slug: 'lowndes', county: 'Lowndes County', circuitOrdinal: '2nd', circuitNumber: 2 },
  { slug: 'macon', county: 'Macon County', circuitOrdinal: '5th', circuitNumber: 5 },
  { slug: 'madison', county: 'Madison County', circuitOrdinal: '23rd', circuitNumber: 23 },
  { slug: 'marengo', county: 'Marengo County', circuitOrdinal: '17th', circuitNumber: 17 },
  { slug: 'marion', county: 'Marion County', circuitOrdinal: '25th', circuitNumber: 25 },
  { slug: 'marshall', county: 'Marshall County', circuitOrdinal: '27th', circuitNumber: 27 },
  { slug: 'mobile', county: 'Mobile County', circuitOrdinal: '13th', circuitNumber: 13 },
  { slug: 'monroe', county: 'Monroe County', circuitOrdinal: '35th', circuitNumber: 35 },
  { slug: 'montgomery', county: 'Montgomery County', circuitOrdinal: '15th', circuitNumber: 15 },
  { slug: 'morgan', county: 'Morgan County', circuitOrdinal: '8th', circuitNumber: 8 },
  { slug: 'perry', county: 'Perry County', circuitOrdinal: '4th', circuitNumber: 4 },
  { slug: 'pickens', county: 'Pickens County', circuitOrdinal: '24th', circuitNumber: 24 },
  { slug: 'pike', county: 'Pike County', circuitOrdinal: '12th', circuitNumber: 12 },
  { slug: 'randolph', county: 'Randolph County', circuitOrdinal: '5th', circuitNumber: 5 },
  { slug: 'russell', county: 'Russell County', circuitOrdinal: '26th', circuitNumber: 26 },
  { slug: 'shelby', county: 'Shelby County', circuitOrdinal: '18th', circuitNumber: 18 },
  { slug: 'stclair', county: 'St. Clair County', circuitOrdinal: '30th', circuitNumber: 30 },
  { slug: 'sumter', county: 'Sumter County', circuitOrdinal: '17th', circuitNumber: 17 },
  { slug: 'talladega', county: 'Talladega County', circuitOrdinal: '29th', circuitNumber: 29 },
  { slug: 'tallapoosa', county: 'Tallapoosa County', circuitOrdinal: '5th', circuitNumber: 5 },
  { slug: 'tuscaloosa', county: 'Tuscaloosa County', circuitOrdinal: '6th', circuitNumber: 6 },
  { slug: 'walker', county: 'Walker County', circuitOrdinal: '14th', circuitNumber: 14 },
  { slug: 'washington', county: 'Washington County', circuitOrdinal: '1st', circuitNumber: 1 },
  { slug: 'wilcox', county: 'Wilcox County', circuitOrdinal: '4th', circuitNumber: 4 },
  { slug: 'winston', county: 'Winston County', circuitOrdinal: '25th', circuitNumber: 25 },
] as const;

export const AL_ALACOURT_HOSTS: readonly string[] = [
  'www.alacourt.gov',
  ...AL_COUNTY_CIRCUITS.map((c) => `${c.slug}.alacourt.gov`),
];

export const AL_ALACOURT_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AL',
  name: 'Alabama Unified Judicial System Circuit and District Court Judges',
  publisher: 'Alabama Administrative Office of Courts',
  url: AL_JUDICIAL_CIRCUITS_URL,
  hosts: AL_ALACOURT_HOSTS,
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Reads sitting elected Alabama Circuit Court Judges and District Court Judges from the official Alabama Administrative Office of Courts county websites (*.alacourt.gov). Skips appointed magistrates, referees, retired judges, vacancies, and all address/phone fields.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

function cleanStr(raw: string): string {
  return words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, ''));
}

/** Discovers Circuit/District judge directory page links from a county `*.alacourt.gov` homepage. */
export function discoverAlCourtJudgePages(
  html: string,
  countyHost: string,
): readonly { readonly url: string; readonly defaultTier: 'circuit' | 'district' | 'mixed' }[] {
  const $ = load(html);
  const found = new Map<string, 'circuit' | 'district' | 'mixed'>();
  const base = `https://${countyHost}/`;

  $('a[href]').each((_, el) => {
    const href = cleanStr($(el).attr('href') ?? '');
    if (href === '' || href.endsWith('.pdf') || href.startsWith('#')) return;
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      return;
    }
    if (url.hostname !== countyHost) return;
    url.protocol = 'https:';
    url.hash = '';
    url.search = '';
    const path = url.pathname.toLowerCase();

    // Only follow directory listing pages, never individual judge bio subpages or admin/order pages.
    if (
      /^\/(?:circuit-court\/)?circuit-(?:court-)?judges(?:-(?:civil|criminal|domestic-relations|family-court))?\/?$/u.test(
        path,
      )
    ) {
      found.set(url.toString(), 'circuit');
    } else if (
      /^\/(?:district-court\/)?district-(?:court-)?judges(?:-(?:civil|criminal|family-court))?\/?$/u.test(
        path,
      )
    ) {
      found.set(url.toString(), 'district');
    } else if (/^\/(?:circuit-judge|district-judge|judges)\/?$/u.test(path)) {
      const tier = path.includes('circuit')
        ? 'circuit'
        : path.includes('district')
          ? 'district'
          : 'mixed';
      found.set(url.toString(), tier);
    }
  });

  return [...found.entries()]
    .sort((a, b) => byteOrder(a[0], b[0]))
    .map(([url, defaultTier]) => ({ url, defaultTier }));
}

function classifyTier(
  labelText: string,
  defaultTier: 'circuit' | 'district' | 'mixed',
): { readonly tier: 'circuit' | 'district'; readonly role: string | null } | null {
  const t = cleanStr(labelText);
  if (isBlockedJudgeText(t)) return null;

  const isPresiding = /\bPresiding\b/iu.test(t);
  if (/\bDistrict\s+(?:Court\s+)?Judge\b/iu.test(t)) {
    return { tier: 'district', role: isPresiding ? 'Presiding District Judge' : null };
  }
  if (/\bCircuit\s+(?:Court\s+)?Judge\b/iu.test(t)) {
    return { tier: 'circuit', role: isPresiding ? 'Presiding Circuit Judge' : null };
  }
  if (/^Presiding\s+Judge$/iu.test(t)) {
    return {
      tier: defaultTier === 'district' ? 'district' : 'circuit',
      role: 'Presiding Judge',
    };
  }
  if (/^Judge$/iu.test(t) && defaultTier !== 'mixed') {
    return { tier: defaultTier, role: null };
  }
  return null;
}

/**
 * Parses one Alabama `*.alacourt.gov` judges page into `DirectoryRow` records.
 * Supports both `.member-content` card layouts and `<h4>Honorable ..., Circuit/District Judge</h4>`
 * heading layouts.
 */
export function parseAlCourtJudgesHtml(
  html: string,
  spec: AlCountyCircuitSpec,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly defaultTier: 'circuit' | 'district' | 'mixed';
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const emitJudge = (
    rawName: string,
    tierInfo: { readonly tier: 'circuit' | 'district'; readonly role: string | null },
  ): void => {
    const cleanedName = cleanStr(rawName)
      .replace(/[“”]/gu, '"')
      .replace(
        /,\s*(?:(?:Presiding|Circuit|District|Juvenile|Family|Criminal|Civil)\b.*)?Judge.*$/iu,
        '',
      )
      .trim();
    if (cleanedName === '' || isBlockedJudgeText(cleanedName)) return;
    const holder = parseJudgeName(cleanedName);
    if (holder === null) {
      unread.push(`${spec.county} | ${tierInfo.tier} | ${cleanedName}`);
      return;
    }

    const isCircuit = tierInfo.tier === 'circuit';
    let officeTitle: string;
    let bodyName: string;
    let unit: DirectoryRow['unit'];

    if (isCircuit) {
      officeTitle = `Circuit Judge, ${spec.circuitOrdinal} Judicial Circuit`;
      bodyName = `${spec.circuitOrdinal} Judicial Circuit Court of Alabama`;
      unit = { state: 'AL', name: 'Alabama', kind: null, county: null };
    } else if (spec.slug === 'jefferson') {
      officeTitle = 'Jefferson County District Judge, Birmingham Division';
      bodyName = 'Jefferson County District Court, Birmingham Division';
      unit = { state: 'AL', name: 'Jefferson County', kind: 'county', county: null };
    } else {
      officeTitle = `${spec.county} District Judge`;
      bodyName = `${spec.county} District Court`;
      unit = { state: 'AL', name: spec.county, kind: 'county', county: null };
    }

    const dedupKey = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: AL_ALACOURT_JUDGES.key,
        unit,
        officeTitle,
        bodyName,
        holder,
        role: tierInfo.role,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${officeTitle}: ${holder.full}${tierInfo.role ? ` (${tierInfo.role})` : ''}`,
        readOn: opts.readOn,
      }),
    );
  };

  // Layout A: `.member-content` cards (`<h4>Honorable Name</h4> Circuit Judge`)
  $('.member-content').each((_, el) => {
    const box = $(el);
    const nameRaw = cleanStr(box.find('h4, h3').first().text());
    const clone = box.clone();
    clone.find('h4, h3, p, ul, a').remove();
    const roleText = cleanStr(clone.text());
    const tierInfo = classifyTier(roleText, opts.defaultTier);
    if (tierInfo === null) return;
    emitJudge(nameRaw, tierInfo);
  });

  // Layout B: `<h4>Honorable Name, [Presiding] Circuit/District Judge</h4>`
  if (rows.length === 0) {
    $('h3, h4').each((_, el) => {
      const text = cleanStr($(el).text());
      if (!/\b(?:Hon(?:orable)?\.?|Judge)\b/iu.test(text)) return;
      const m =
        /^(?:The\s+)?Hon(?:orable)?\.?\s+(.+?),\s*((?:Presiding\s+)?(?:Circuit|District)(?:\s+Court)?\s+Judge|Presiding\s+Judge)$/iu.exec(
          text,
        );
      if (m?.[1] && m[2]) {
        const tierInfo = classifyTier(m[2], opts.defaultTier);
        if (tierInfo !== null) emitJudge(m[1], tierInfo);
        return;
      }
      // Also handle `<h4>Honorable Full Name</h4>` when page is strictly Circuit or District.
      if (opts.defaultTier !== 'mixed' && /^(?:The\s+)?Hon(?:orable)?\.?\s+[A-Z]/u.test(text)) {
        emitJudge(text, { tier: opts.defaultTier, role: null });
      }
    });
  }

  return { rows, unread };
}

/** Fetches official `*.alacourt.gov` county pages and their linked Circuit/District judge lists. */
export async function readAlAlacourtJudges(
  ctx: RunContext,
  opts?: { readonly counties?: readonly AlCountyCircuitSpec[] },
): Promise<DirectoryRead> {
  const targets = opts?.counties ?? AL_COUNTY_CIRCUITS;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const globalSeen = new Set<string>();
  let documents = 0;

  for (const spec of targets) {
    const host = `${spec.slug}.alacourt.gov`;
    const homeUrl = `https://${host}/`;
    const homeBody = await fetchBody(ctx, homeUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'AL',
    });
    if (homeBody.kind !== 'ok') {
      if (homeBody.kind === 'refused') refused.push(homeUrl);
      else failed.push(homeUrl);
      continue;
    }
    documents += 1;

    const judgePages = discoverAlCourtJudgePages(new TextDecoder().decode(homeBody.bytes), host);
    for (const page of judgePages) {
      const pageBody = await fetchBody(ctx, page.url, {
        class: 'adapter',
        maxBytes: MAX_BYTES,
        state: 'AL',
      });
      if (pageBody.kind !== 'ok') {
        if (pageBody.kind === 'refused') refused.push(page.url);
        else failed.push(page.url);
        continue;
      }
      documents += 1;
      const parsed = parseAlCourtJudgesHtml(new TextDecoder().decode(pageBody.bytes), spec, {
        sourceUrl: pageBody.finalUrl,
        readOn: ctx.today,
        defaultTier: page.defaultTier,
      });
      if (parsed === null) continue;
      for (const row of parsed.rows) {
        const key = `${row.unit.name}|${row.officeTitle ?? ''}|${row.holder?.full.toLowerCase() ?? ''}`;
        if (globalSeen.has(key)) continue;
        globalSeen.add(key);
        allRows.push(row);
      }
      allUnread.push(...parsed.unread);
    }
  }

  if (allRows.length === 0) {
    return { kind: 'format', directory: AL_ALACOURT_JUDGES.key, url: AL_JUDICIAL_CIRCUITS_URL };
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: AL_ALACOURT_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
