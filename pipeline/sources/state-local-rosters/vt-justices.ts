// Secretary of State, Elections Division. A serving roster for 2025–26,
// not the November 2026 election. 4 V.S.A. § 491 starts the next term Feb 1.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';
export { justicePeriod, VT_JP_URL } from './vt-justice-scope.ts';
import { justiceScope, justicePeriod, VT_JP_URL } from './vt-justice-scope.ts';

export const VT_JP = 'vt-sos-justices';
export const VT_JP_DATE = '2025-12-04';
const heading = '2025 - 2026 VERMONT JUSTICES OF THE PEACE';
const digest = '36fc111d57339b7eb84d3a9ff88844e34c7f6fded6ed22407f58d5dfe7d4c711';
const counties = [
  'Addison',
  'Bennington',
  'Caledonia',
  'Chittenden',
  'Essex',
  'Franklin',
  'Grand Isle',
  'Lamoille',
  'Orange',
  'Orleans',
  'Rutland',
  'Washington',
  'Windham',
  'Windsor',
];

// Vermont Constitution ch. II § 52. A town below 1,000 sets its own count.
export function justiceClass(population: number | null) {
  if (population === null || !Number.isSafeInteger(population) || population < 1000) return null;
  if (population < 2000) return { floor: 1000, seats: 7 };
  if (population < 3000) return { floor: 2000, seats: 10 };
  if (population < 5000) return { floor: 3000, seats: 12 };
  return { floor: 5000, seats: 15 };
}

// The orange cells in this exact PDF mark information valid only in 2024.
// They have no entry in the reviewed scope. Never reuse it for a new digest.
export const justiceUnits = justiceScope.flatMap(([geoid, name, population, label, cells]) => {
  const cap = justiceClass(population);
  const county = counties[(Number(geoid.slice(2, 5)) - 1) / 2];
  if (!cap || !county || cells < 1 || cells > cap.seats) return [];
  const city = name.endsWith(' city');
  return [
    {
      label,
      name,
      county,
      cells,
      countyCode: geoid.slice(0, 5),
      kind: city ? ('city' as const) : ('township' as const),
      seats: cap.seats,
      district: city ? 'tiger:place:50' + geoid.slice(5) : 'tiger:cousub:' + geoid,
      template: 'justices-of-the-peace-' + (city ? 'city' : 'town') + '-' + String(cap.floor),
    },
  ];
});
type Unit = (typeof justiceUnits)[number];
const rejected =
  /\b(?:vacan\w*|acting|interim|appoin\w*|unfilled|open|position|elect|pending|unknown|former|deceased|resigned|office|treasurer|clerk|justice|chair|contact|address|phone|email|none|tbd)\b/iu;

export function justiceRow(unit: Unit, name: string, day: string) {
  const holder = holderName(name);
  if (
    !justicePeriod(day) ||
    !holder?.first ||
    !holder.last ||
    holder.full !== name ||
    (name.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(name)) ||
    rejected.test(name)
  )
    return null;
  const row = directoryRow({
    directory: VT_JP,
    unit: { name: unit.label, kind: unit.kind, county: unit.county, state: 'VT' },
    officeTitle: 'Justice of the peace',
    holder,
    sourceUrl: VT_JP_URL,
    readOn: day,
    asOf: VT_JP_DATE,
    quote: ['Last Updated: 12/4/2025', heading, unit.county, unit.label, name].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

type Page = readonly PdfItem[];
// COUNTY and TOWN appear together at the first row only. The next page can
// continue a group. Every printed NAME cell counts, even a vacancy or note.
export function justiceGroups(pages: readonly Page[], day: string) {
  let current: string[] | undefined;
  const groups = new Map<string, string[]>();
  for (const page of pages) {
    const header = (x: number, y: number, value: string) => {
      const cells = page.filter((i) => i.x === x && i.y === y);
      return cells.length === 1 && cells[0]?.str === value;
    };
    if (
      !header(22, 579, 'Last Updated:') ||
      !header(60, 579, '12/4/2025') ||
      !header(261, 558, heading) ||
      !header(593, 578, 'Orange highlight = Information valid as of 2024') ||
      !header(24, 542, 'COUNTY') ||
      !header(60, 542, 'TOWN') ||
      !header(125, 542, 'NAME')
    )
      return null;
    const body = page.filter((i) => i.y < 542 && i.y > 33 && [23, 24, 60, 125].includes(i.x));
    for (const y of [...new Set(body.map((i) => i.y))].sort((a, b) => b - a)) {
      const line = body.filter((i) => i.y === y);
      const county = line.find((c) => c.x === 23 || c.x === 24)?.str;
      const town = line.find((c) => c.x === 60)?.str;
      const name = line.find((c) => c.x === 125)?.str;
      if (!!county !== !!town || line.length !== Number(!!town) * 2 + Number(!!name)) return null;
      if (town && county) {
        const key = county + '|' + town;
        if (groups.has(key)) return null;
        current = [];
        groups.set(key, current);
      }
      if (!current) return null;
      if (name) current.push(name);
    }
  }
  const rows: DirectoryRow[] = [];
  for (const unit of justiceUnits) {
    const values = groups.get(unit.county + '|' + unit.label);
    if (values?.length !== unit.cells) continue;
    const accepted = values.map((n) => justiceRow(unit, n, day));
    if (!accepted.every((row) => row !== null)) continue;
    const names = new Set(
      accepted.map((row) => nameKey(row.holder?.first ?? null, row.holder?.last ?? null)),
    );
    if (names.size === unit.cells && !names.has(null)) rows.push(...accepted);
  }
  return {
    rows,
    towns: groups.size,
    printed: [...groups.values()].reduce((n, v) => n + v.length, 0),
  };
}

export async function readVtJustices(
  ctx: RunContext,
  parsePdf: (bytes: Uint8Array) => Promise<PdfItem[][]> = pdfItems,
): Promise<DirectoryRead> {
  const directory = VT_JP,
    url = VT_JP_URL;
  if (!justicePeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'VT',
      class: 'adapter',
      maxBytes: 1_000_000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.status !== 200 || result.aborted || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  const bytes = Buffer.concat(chunks);
  const invalid = { kind: 'format', directory, url } as const;
  if (createHash('sha256').update(bytes).digest('hex') !== digest) {
    ctx.log.warn('local.vt_justices_release_changed', {
      directory,
      review: 'verify_term_legend_highlights_and_census_scope',
    });
  }
  let pages: PdfItem[][];
  try {
    pages = await parsePdf(bytes);
  } catch {
    return invalid;
  }
  if (pages.length !== 43) return invalid;
  const form = justiceGroups(pages, ctx.today);
  if (!form?.rows.length || form.towns !== 248 || form.printed !== 1898) return invalid;
  return {
    kind: 'ok',
    directory,
    rows: form.rows,
    counts: countsOf(form.rows, 1, 0, form.printed - form.rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
