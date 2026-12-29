// Secretary of State, Elections Division. Biennial Justice of the Peace roster.
// 4 V.S.A. § 491 starts each two-year term on February 1 of odd-numbered years.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  acceptEdition,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  isTermEndBeyondReaderFloor,
  parseSlashDate,
  readFailure,
  rowCarriesContact,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';
export {
  justicePeriod,
  parseVtJusticeHeading,
  VT_JP_TERM_END,
  VT_JP_URL,
  vtJusticeTermEndForQuote,
} from './vt-justice-scope.ts';
import {
  justicePeriod,
  justiceScope,
  parseVtJusticeHeading,
  VT_JP_BASELINE_DATE,
  VT_JP_URL,
} from './vt-justice-scope.ts';

export const VT_JP = 'vt-sos-justices';
export const VT_JP_DATE = VT_JP_BASELINE_DATE;
const BASELINE_HEADING = '2025 - 2026 VERMONT JUSTICES OF THE PEACE';
const digest = '36fc111d57339b7eb84d3a9ff88844e34c7f6fded6ed22407f58d5dfe7d4c711';
const BASELINE_TOWNS = 248;
const BASELINE_PRINTED = 1898;

export type VtJusticeEdition = {
  readonly updated: string;
  readonly asOf: string;
  readonly heading: string;
  readonly startYear: number;
  readonly endYear: number;
  readonly termStart: string;
  readonly termEnd: string;
};

export const DEFAULT_VT_JP_EDITION: VtJusticeEdition = {
  updated: '12/4/2025',
  asOf: VT_JP_DATE,
  heading: BASELINE_HEADING,
  startYear: 2025,
  endYear: 2026,
  termStart: '2025-02-01',
  termEnd: '2027-01-31',
};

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

// The reviewed non-orange cell counts apply only to the 2025-2026 PDF edition;
// new-term editions (2027-2028+) validate each town against its constitutional seat cap.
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

export function justiceRow(
  unit: Unit,
  name: string,
  day: string,
  edition: VtJusticeEdition = DEFAULT_VT_JP_EDITION,
) {
  const holder = holderName(name);
  if (
    !justicePeriod(day) ||
    edition.asOf < VT_JP_DATE ||
    edition.asOf > day ||
    day < edition.termStart ||
    isTermEndBeyondReaderFloor(edition.termEnd, day) ||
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
    asOf: edition.asOf,
    quote: [
      'Last Updated: ' + edition.updated,
      edition.heading,
      unit.county,
      unit.label,
      name,
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

type Page = readonly PdfItem[];

function parseJusticePageHeader(page: Page): {
  readonly edition: VtJusticeEdition;
  readonly headerY: number;
  readonly countyX: number;
  readonly townX: number;
  readonly nameX: number;
} | null {
  const updatedLabels = page.filter((i) => i.str === 'Last Updated:' && i.y >= 550);
  if (updatedLabels.length !== 1 || !updatedLabels[0]) return null;
  const updatedLabel = updatedLabels[0];
  const dateCells = page.filter(
    (i) =>
      Math.abs(i.y - updatedLabel.y) <= 1 && i.x > updatedLabel.x && i.x <= updatedLabel.x + 80,
  );
  if (dateCells.length !== 1 || !dateCells[0]) return null;
  const updated = dateCells[0].str;
  const asOf = parseSlashDate(updated);
  if (!asOf) return null;

  const headingCells = page.filter(
    (i) => i.y >= 545 && /VERMONT JUSTICES OF THE PEACE$/u.test(i.str),
  );
  if (headingCells.length !== 1 || !headingCells[0]) return null;
  const heading = headingCells[0].str;
  const parsedHeading = parseVtJusticeHeading(heading);
  if (!parsedHeading) return null;

  const legends = page.filter((i) => i.str.startsWith('Orange highlight ='));
  if (legends.some((i) => !/^Orange highlight = Information valid as of 20\d{2}$/u.test(i.str))) {
    return null;
  }

  const countyHeaders = page.filter((i) => i.str === 'COUNTY');
  const townHeaders = page.filter((i) => i.str === 'TOWN');
  const nameHeaders = page.filter((i) => i.str === 'NAME');
  if (countyHeaders.length !== 1 || townHeaders.length !== 1 || nameHeaders.length !== 1) {
    return null;
  }
  const cH = countyHeaders[0];
  const tH = townHeaders[0];
  const nH = nameHeaders[0];
  if (
    !cH ||
    !tH ||
    !nH ||
    Math.abs(cH.y - tH.y) > 1 ||
    Math.abs(cH.y - nH.y) > 1 ||
    !(cH.x < tH.x && tH.x < nH.x)
  ) {
    return null;
  }

  return {
    edition: {
      updated,
      asOf,
      heading,
      ...parsedHeading,
    },
    headerY: cH.y,
    countyX: cH.x,
    townX: tH.x,
    nameX: nH.x,
  };
}

// COUNTY and TOWN appear together at the first row only. The next page can
// continue a group. Every printed NAME cell counts, even a vacancy or note.
export function justiceGroups(pages: readonly Page[], day: string) {
  if (!pages.length) return null;
  let edition: VtJusticeEdition | null = null;
  let current: string[] | undefined;
  const groups = new Map<string, string[]>();
  for (const page of pages) {
    const header = parseJusticePageHeader(page);
    if (!header) return null;
    if (edition === null) {
      edition = header.edition;
      const dateCheck = acceptEdition({
        today: day,
        editionDate: edition.asOf,
        minEditionDate: VT_JP_DATE,
        requireEditionDate: true,
      });
      if (!dateCheck.ok) return null;
    } else if (
      header.edition.asOf !== edition.asOf ||
      header.edition.heading !== edition.heading ||
      header.edition.updated !== edition.updated
    ) {
      return null;
    }
    const { headerY, countyX, townX, nameX } = header;
    const isCountyX = (x: number) => Math.abs(x - countyX) <= 2;
    const isTownX = (x: number) => Math.abs(x - townX) <= 2;
    const isNameX = (x: number) => Math.abs(x - nameX) <= 2;
    const body = page.filter(
      (i) => i.y < headerY && i.y > 33 && (isCountyX(i.x) || isTownX(i.x) || isNameX(i.x)),
    );
    for (const y of [...new Set(body.map((i) => i.y))].sort((a, b) => b - a)) {
      const line = body.filter((i) => i.y === y);
      const county = line.find((c) => isCountyX(c.x))?.str;
      const town = line.find((c) => isTownX(c.x))?.str;
      const name = line.find((c) => isNameX(c.x))?.str;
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
  if (!edition) return null;
  const isNewTermEdition = edition.startYear > 2025;
  const rows: DirectoryRow[] = [];
  for (const unit of justiceUnits) {
    const values = groups.get(unit.county + '|' + unit.label);
    if (!values || values.length === 0) continue;
    if (isNewTermEdition) {
      // New-term editions drop the 2025-2026 per-town cell count pin and drop only bad cells.
      if (values.length > unit.seats) continue;
      const accepted: DirectoryRow[] = [];
      const names = new Set<string>();
      let duplicate = false;
      for (const n of values) {
        const row = justiceRow(unit, n, day, edition);
        if (!row) continue;
        const key = nameKey(row.holder?.first ?? null, row.holder?.last ?? null);
        if (!key || names.has(key)) {
          duplicate = true;
          break;
        }
        names.add(key);
        accepted.push(row);
      }
      if (!duplicate && accepted.length > 0) rows.push(...accepted);
      continue;
    }
    if (values.length !== unit.cells) continue;
    const accepted = values.map((n) => justiceRow(unit, n, day, edition));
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
    edition,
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
  if (!pages.length) return invalid;
  const form = justiceGroups(pages, ctx.today);
  if (!form?.rows.length) return invalid;
  const townsCheck = acceptEdition({
    today: ctx.today,
    editionDate: form.edition.asOf,
    minEditionDate: VT_JP_DATE,
    requireEditionDate: true,
    rowCount: form.towns,
    expectedRowCount: BASELINE_TOWNS,
    maxRowDeltaRatio: 0.1,
  });
  const printedCheck = acceptEdition({
    today: ctx.today,
    editionDate: form.edition.asOf,
    minEditionDate: VT_JP_DATE,
    requireEditionDate: true,
    rows: form.rows,
    rowCount: form.printed,
    expectedRowCount: BASELINE_PRINTED,
    maxRowDeltaRatio: 0.1,
    knownOfficeTitles: new Set(['Justice of the peace']),
  });
  if (!townsCheck.ok || !printedCheck.ok) return invalid;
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
