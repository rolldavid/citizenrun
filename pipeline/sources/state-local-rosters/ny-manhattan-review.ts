// Review only. Join public committee rows to a named, dated city district
// index. No 2020 VTD aliases, geometry assignments, people or holder writes.
import { createHash } from 'node:crypto';
import { nameKeyReadings } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { NycDistrictInventorySchema, NYC_BOE_ED, NYC_DCP_ED } from './nyc-election-districts.ts';
import { holderName, words } from './types.ts';

const directory = 'https://manhattandemocrats.org/about/find-your-assembly-district-part/';
const organizing =
  'https://manhattandemocrats.org/2025/09/results-of-the-2025-county-committee-organizing-meeting/';
const documentUrl =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vQizPiW0QObjlhMr4yEql1JnFbNPDGKTo3PLcrCt1MEcHzInjD9Dc0dBeBSLUb9Zq7jqKoK7aWjEzrc/pubhtml';
const published = documentUrl + '?gid=1207831823&single=true';
const frame = documentUrl + '/sheet?headers=false&gid=1207831823';
const title = '2025 Manhattan County Committee Full - Google Drive';
const layoutHash = '02fe533fcc6e491fa7abf54dd8e9032c5925999d3c5823ed95aa76e12892ac51';
const review = { kind: 'review' } as const;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

export function manhattanDirectory(html: string) {
  const $ = load(html);
  const links = $('a')
    .toArray()
    .filter((a) => words($(a).text()) === 'County Committee List');
  return (
    words($('title').text()) ===
      'County Committee / Find Your District – Manhattan Democratic Party' &&
    words($('body').text()).includes(
      'This County Committee list shows which Part of the Assembly District your Election District is in, as well as the respective County Committee Members.',
    ) &&
    links.length === 1 &&
    !!links[0] &&
    $(links[0]).attr('href') === published
  );
}

// The published document identifies the visible tab with escaped slashes
// and punctuation. Never execute script or follow arbitrary spreadsheet URLs.
export function manhattanPresentation(html: string) {
  const decoded = html
    .replace(
      /\\x([0-9a-f]{2})|\\u00([0-9a-f]{2})/giu,
      (_m: string, a: string | undefined, b: string | undefined) =>
        String.fromCharCode(Number.parseInt(a ?? b ?? '', 16)),
    )
    .replaceAll('\\/', '/');
  const frames = decoded.match(
    /https:\/\/docs\.google\.com\/spreadsheets\/d\/e\/[A-Za-z0-9_-]+\/pubhtml\/sheet[^\s'"]+/gu,
  );
  return words(load(html)('title').text()) === title && frames?.length === 1 && frames[0] === frame;
}

type District = {
  county: string;
  ad: string;
  ed: string;
  combined_into: string | null;
  on_map: boolean;
};
type Slot = { empty: boolean; identities: readonly string[] };
const status =
  /\b(?:vacant|vacancy|resigned|deceased|withdrawn|unfilled|pending|unknown|declined|former|removed|open|none|appointed|moved|inactive|position|seat|unavailable|tbd)\b/iu;
function classify(text: string): Slot {
  if (/^vacant(?: \([^()]+\))?$/iu.test(text)) return { empty: true, identities: [] };
  const person = holderName(text);
  const identities =
    person && person.first && person.full === text && !status.test(text)
      ? nameKeyReadings(person)
      : [];
  return { empty: false, identities };
}

export function reconcileManhattan(html: string, districts: readonly District[]) {
  const $ = load(html);
  if (words($('title').text()) !== title) return null;
  const rows = $('tr')
    .toArray()
    .map((tr) =>
      $(tr)
        .children('td')
        .toArray()
        .map((td) => words($(td).text())),
    );
  if (rows.shift()?.join('') !== '' || rows.shift()?.join('|') !== 'ED|AD|Full Name|Part')
    return null;
  const groups = new Map<string, { part: string; slots: Slot[] }>();
  const seen = new Map<string, number>();
  for (const cells of rows) {
    const [ed, ad, full, part] = cells;
    if (
      cells.length !== 4 ||
      !ed ||
      !ad ||
      !full ||
      !part ||
      !/^\d{1,3}$/u.test(ed) ||
      !Number(ed) ||
      !/^\d{2}$/u.test(ad) ||
      !Number(ad) ||
      !/^[A-D]$/u.test(part)
    )
      return null;
    const key = ad + ed.padStart(3, '0');
    const group = groups.get(key) ?? { part, slots: [] };
    if (group.part !== part || group.slots.length >= 4) return null;
    const slot = classify(full);
    for (const k of slot.identities) seen.set(k, 1 + (seen.get(k) ?? 0));
    group.slots.push(slot);
    groups.set(key, group);
  }
  const map = new Map<string, District>();
  for (const row of districts) {
    const code = row.ad + row.ed;
    if (map.has(code)) return null;
    map.set(code, row);
  }
  const ordered = [...groups.keys()].sort();
  if (!ordered.length || ordered.some((code) => (groups.get(code)?.slots.length ?? 0) < 2))
    return null;
  const observations = ordered.map((code) => {
    const group = groups.get(code);
    if (!group) throw Error('Unknown committee district');
    const { part, slots } = group;
    const district = map.get(code);
    const held =
      !district || district.county !== '36061'
        ? 'county'
        : district.combined_into !== null
          ? 'combined'
          : !district.on_map
            ? 'off_map'
            : null;
    const vacancies = slots.filter((s) => s.empty).length;
    const unambiguous = slots.filter(
      (s) => s.identities.length > 0 && s.identities.every((k) => seen.get(k) === 1),
    ).length;
    return {
      ad: code.slice(0, 2),
      ed: code.slice(2),
      part,
      positions: slots.length,
      vacancies,
      unambiguous,
      withheld: slots.length - vacancies - unambiguous,
      held,
      // This labels an observation. A published district would need its
      // own checked geometry, full reference graph and migration policy.
      review_key: held ? null : 'nyc:ed:2026-11-02:36061:' + code,
    };
  });
  const layout = observations.map((r) => [r.ad + r.ed, r.positions, [r.part]]);
  return { observations, layout_sha256: hash(JSON.stringify(layout)) };
}

async function read(ctx: RunContext, url: string) {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'NY',
      class: 'adapter',
      transientStream: true,
      maxBytes: 1500000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (
    result.kind === 'challenge' ||
    result.kind === 'disallowed' ||
    (result.kind === 'error' && result.status === 403)
  )
    return { kind: 'refused' } as const;
  if (
    result.kind !== 'streamed' ||
    result.status !== 200 ||
    result.aborted ||
    result.finalUrl !== url
  )
    return { kind: 'unavailable' } as const;
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

// The 2025 organizing meeting establishes the cohort, not personal start
// dates. The board's reporting status and DCP edition are separately pinned.
// An observation is dated to its read day, never carried to another edition.
export async function reviewManhattan(ctx: RunContext, inventory: unknown) {
  const parsed = NycDistrictInventorySchema.safeParse(inventory);
  if (
    !parsed.success ||
    parsed.data.kind !== 'ok' ||
    ctx.now.toISOString().slice(0, 10) !== ctx.today ||
    ctx.today < '2026-12-20' ||
    ctx.today >= '2027-02-02'
  )
    return review;
  try {
    const home = await read(ctx, directory);
    if (typeof home !== 'string') return home;
    if (!manhattanDirectory(home)) return review;
    const meeting = await read(ctx, organizing);
    if (typeof meeting !== 'string') return meeting;
    const $ = load(meeting);
    if (
      words($('title').text()) !==
        'RESULTS OF THE 2025 COUNTY COMMITTEE ORGANIZING MEETING – Manhattan Democratic Party' ||
      !words($('body').text()).includes(
        'On Monday, September 29th, the Manhattan Democratic Party held the 2025 County Committee Organizing Meeting',
      )
    )
      return review;
    const shell = await read(ctx, published);
    if (typeof shell !== 'string') return shell;
    if (!manhattanPresentation(shell)) return review;
    const sheet = await read(ctx, frame);
    if (typeof sheet !== 'string') return sheet;
    const matched = reconcileManhattan(sheet, parsed.data.districts);
    if (matched?.layout_sha256 !== layoutHash) return review;
    return {
      kind: 'review_only',
      as_of: ctx.today,
      unit: 'party:NY:36061:democratic',
      office_type: 'party-precinct-committee',
      organized: '2025-09-29',
      map_revision: parsed.data.map_revision,
      election: parsed.data.election,
      urls: { directory, organizing, published, frame, map: NYC_DCP_ED, counters: NYC_BOE_ED },
      boe_sha256: parsed.data.boe_sha256,
      dcp_sha256: parsed.data.dcp_sha256,
      ...matched,
    } as const;
  } catch {
    return { kind: 'unavailable' } as const;
  }
}
