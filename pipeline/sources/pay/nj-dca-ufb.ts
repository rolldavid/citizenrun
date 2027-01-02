// New Jersey Department of Community Affairs (DCA) Division of Local Government Services
// User-Friendly Budget (UFB) Municipal Governing Body compensation register
// (https://www.nj.gov/dca/dlgs/programs/mc_budget_docs/UFB%20Database%20-%20FINAL.xlsm).
//
// Reads the newest `YYYY Summary` sheet directly from the OOXML zip archive (streaming only that
// single worksheet XML + sharedStrings so the 22 MB macro workbook parses in < 1s with low memory).
// Emits budgeted per-member average annual base pay and employer pension/health benefit averages
// for municipal governing bodies (cities, boroughs, towns, villages, and townships). Never reads
// or stores any personal names.
import { Readable } from 'node:stream';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { openZipEntry, toTempFile } from '../../lib/zip.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import type { UnitKind } from '../../pay/units.ts';

export const SOURCE_IDS = ['nj-dca-ufb-salaries'] as const;
export const NJ_DCA_UFB_REGISTER = SOURCE_IDS[0];
export const NJ_DCA_UFB_URL =
  'https://www.nj.gov/dca/dlgs/programs/mc_budget_docs/UFB%20Database%20-%20FINAL.xlsm';

const MAX_WORKBOOK_BYTES = 45_000_000;
const STORED_KEY = `s03-pay/registers/${NJ_DCA_UFB_REGISTER}/latest.json`;

export type NjUfbGoverningBodyRow = {
  readonly municipality: string;
  readonly county: string;
  readonly kind: Extract<UnitKind, 'city' | 'township'>;
  readonly headcount: number;
  readonly basePayCents: number;
  readonly pensionCents: number | null;
  readonly healthCents: number | null;
};

export type NjUfbParsedWorkbook = {
  readonly year: number;
  readonly sheetName: string;
  readonly rows: readonly NjUfbGoverningBodyRow[];
};

const StoredWorkbookSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  sheetName: z.string().min(1),
  sourceUrl: z.url(),
  rows: z.array(
    z.object({
      municipality: z.string().min(1),
      county: z.string().min(1),
      kind: z.enum(['city', 'township']),
      headcount: z.number().int().positive(),
      basePayCents: z.number().int().positive(),
      pensionCents: z.number().int().nonnegative().nullable(),
      healthCents: z.number().int().nonnegative().nullable(),
    }),
  ),
});

async function streamToUtf8(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function decodeXmlEntities(text: string): string {
  return text
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replace(/&#(\d+);/gu, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gu;
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gu;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const inner = m[1] ?? '';
    let combined = '';
    tRe.lastIndex = 0;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(inner)) !== null) {
      combined += decodeXmlEntities(tm[1] ?? '');
    }
    out.push(combined);
  }
  return out;
}

function selectNewestSummarySheet(
  workbookXml: string,
  relsXml: string,
): { readonly year: number; readonly sheetName: string; readonly entryPath: string } | null {
  const relMap = new Map<string, string>();
  const relRe = /<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/gu;
  let rmMatch: RegExpExecArray | null;
  while ((rmMatch = relRe.exec(relsXml)) !== null) {
    const id = rmMatch[1];
    const target = rmMatch[2];
    if (id !== undefined && target !== undefined) {
      relMap.set(id, target);
    }
  }
  const relReAlt = /<Relationship\b[^>]*\bTarget="([^"]+)"[^>]*\bId="([^"]+)"/gu;
  while ((rmMatch = relReAlt.exec(relsXml)) !== null) {
    const target = rmMatch[1];
    const id = rmMatch[2];
    if (id !== undefined && target !== undefined && !relMap.has(id)) {
      relMap.set(id, target);
    }
  }

  let best: { year: number; sheetName: string; entryPath: string } | null = null;
  const sheetRe = /<sheet\b([^>]+)\/?>/gu;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(workbookXml)) !== null) {
    const attrs = sm[1] ?? '';
    const nameMatch = /\bname="([^"]+)"/u.exec(attrs);
    const ridMatch = /\br:id="([^"]+)"/u.exec(attrs);
    const sheetName = nameMatch?.[1];
    const rid = ridMatch?.[1];
    if (sheetName === undefined || rid === undefined) continue;
    const yrMatch = /^(20\d{2})\s+Summary$/iu.exec(sheetName.trim());
    if (yrMatch?.[1] === undefined) continue;
    const year = Number(yrMatch[1]);
    const target = relMap.get(rid);
    if (target === undefined) continue;
    const cleanTarget = target.replace(/^\/+/u, '');
    const entryPath = cleanTarget.startsWith('xl/') ? cleanTarget : `xl/${cleanTarget}`;
    if (best === null || year > best.year) {
      best = { year, sheetName, entryPath };
    }
  }
  return best;
}

function parseSheetRowCells(rowXml: string, sharedStrings: readonly string[]): Map<string, string> {
  const cells = new Map<string, string>();
  const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/gu;
  let cm: RegExpExecArray | null;
  while ((cm = cellRe.exec(rowXml)) !== null) {
    const attrs = cm[1] ?? '';
    const body = cm[2] ?? '';
    const refMatch = /\br="([A-Z]+)\d+"/u.exec(attrs);
    const col = refMatch?.[1];
    if (col === undefined) continue;
    const typeMatch = /\bt="([^"]+)"/u.exec(attrs);
    const type = typeMatch?.[1] ?? '';
    if (type === 's') {
      const vMatch = /<v>(\d+)<\/v>/u.exec(body);
      if (vMatch?.[1] !== undefined) {
        const idx = Number(vMatch[1]);
        cells.set(col, sharedStrings[idx] ?? '');
      }
    } else if (type === 'inlineStr') {
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gu;
      let val = '';
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(body)) !== null) {
        val += decodeXmlEntities(tm[1] ?? '');
      }
      cells.set(col, val);
    } else {
      const vMatch = /<v>([^<]+)<\/v>/u.exec(body);
      if (vMatch?.[1] !== undefined) {
        cells.set(col, decodeXmlEntities(vMatch[1]));
      }
    }
  }
  return cells;
}

function normHeader(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim().toLowerCase();
}

function parsePositiveNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const cleaned = raw.trim().replaceAll(',', '').replace(/^\$/u, '');
  if (cleaned === '' || /^no data$/iu.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function parseNonNegativeNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const cleaned = raw.trim().replaceAll(',', '').replace(/^\$/u, '');
  if (cleaned === '' || /^no data$/iu.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function inferNjUnitKind(municipality: string): Extract<UnitKind, 'city' | 'township'> {
  return /\btownship\b/iu.test(municipality) ? 'township' : 'city';
}

/**
 * Parses the newest `YYYY Summary` sheet of an NJ DCA UFB `.xlsm` / `.xlsx` workbook buffer into
 * clean per-municipality governing body compensation rows.
 */
export async function parseNjDcaUfbWorkbook(
  bytes: Uint8Array,
): Promise<NjUfbParsedWorkbook | null> {
  const temp = await toTempFile(Readable.from([bytes]), '.xlsm');
  try {
    const workbookXml = await streamToUtf8(await openZipEntry(temp.path, 'xl/workbook.xml'));
    const relsXml = await streamToUtf8(await openZipEntry(temp.path, 'xl/_rels/workbook.xml.rels'));
    const target = selectNewestSummarySheet(workbookXml, relsXml);
    if (target === null) return null;

    let sharedStrings: string[] = [];
    try {
      const ssXml = await streamToUtf8(await openZipEntry(temp.path, 'xl/sharedStrings.xml'));
      sharedStrings = parseSharedStrings(ssXml);
    } catch {
      sharedStrings = [];
    }

    const sheetXml = await streamToUtf8(await openZipEntry(temp.path, target.entryPath));
    const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/gu;
    let colMuni: string | null = null;
    let colCounty: string | null = null;
    let colNoUfb: string | null = null;
    let colFt: string | null = null;
    let colPt: string | null = null;
    let colBasePay: string | null = null;
    let colPension: string | null = null;
    let colHealth: string | null = null;

    const rows: NjUfbGoverningBodyRow[] = [];
    let rmMatch: RegExpExecArray | null;
    while ((rmMatch = rowRe.exec(sheetXml)) !== null) {
      const rowBody = rmMatch[2] ?? '';
      const cells = parseSheetRowCells(rowBody, sharedStrings);
      if (cells.size === 0) continue;

      if (colMuni === null || colBasePay === null) {
        let foundMuni: string | null = null;
        let foundBase: string | null = null;
        for (const [col, val] of cells) {
          const h = normHeader(val);
          if (h === 'municipality') foundMuni = col;
          else if (h === 'county') colCounty = col;
          else if (h === 'no ufb available') colNoUfb = col;
          else if (h === 'gov. body # of full-time employees') colFt = col;
          else if (h === 'gov. body # of part-time employees') colPt = col;
          else if (h === 'gov. body base pay') foundBase = col;
          else if (h === 'gov. body pension (estimate)') colPension = col;
          else if (h === 'gov. body health benefits net of cost share') colHealth = col;
        }
        if (foundMuni !== null && foundBase !== null) {
          colMuni = foundMuni;
          colBasePay = foundBase;
        }
        continue;
      }

      const muni = (cells.get(colMuni) ?? '').trim();
      const county = colCounty !== null ? (cells.get(colCounty) ?? '').trim() : '';
      if (muni === '' || county === '') continue;
      if (colNoUfb !== null && (cells.get(colNoUfb) ?? '').trim() !== '') continue;

      const ft = colFt !== null ? (parseNonNegativeNumber(cells.get(colFt)) ?? 0) : 0;
      const pt = colPt !== null ? (parseNonNegativeNumber(cells.get(colPt)) ?? 0) : 0;
      const headcount = Math.round(ft + pt);
      if (headcount <= 0 || headcount > 30) continue;

      const basePay = parsePositiveNumber(cells.get(colBasePay));
      if (basePay === null) continue;
      const pension = colPension !== null ? parsePositiveNumber(cells.get(colPension)) : null;
      const health = colHealth !== null ? parsePositiveNumber(cells.get(colHealth)) : null;

      rows.push({
        municipality: muni,
        county,
        kind: inferNjUnitKind(muni),
        headcount,
        basePayCents: Math.round(basePay * 100),
        pensionCents: pension === null ? null : Math.round(pension * 100),
        healthCents: health === null ? null : Math.round(health * 100),
      });
    }

    return { year: target.year, sheetName: target.sheetName, rows };
  } finally {
    await temp.remove();
  }
}

const NJ_DCA_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  {
    position: 'Municipal Governing Body Member',
    office_type_id: 'city-council',
    title_contains: null,
  },
  {
    position: 'Township Governing Body Member',
    office_type_id: 'township-board',
    title_contains: null,
  },
]);

/** Converts parsed NJ DCA UFB governing body rows into per-member average `RegisterRecord` rows. */
export function njDcaUfbRowsToRegisterRecords(
  parsed: NjUfbParsedWorkbook,
  sourceUrl: string = NJ_DCA_UFB_URL,
): RegisterRecord[] {
  return parsed.rows.map((row) => ({
    year: parsed.year,
    unit: {
      name: row.municipality,
      county: row.county,
      kind: row.kind,
    },
    position:
      row.kind === 'township'
        ? 'Township Governing Body Member'
        : 'Municipal Governing Body Member',
    annual_observed: true,
    rate: {
      kind: 'salary',
      amount_cents: Math.round(row.basePayCents / row.headcount),
      period: 'year',
    },
    paid_cents: null,
    health_cents: row.healthCents === null ? null : Math.round(row.healthCents / row.headcount),
    retirement_cents:
      row.pensionCents === null ? null : Math.round(row.pensionCents / row.headcount),
    source_url: sourceUrl,
  }));
}

export const njDcaUfbRegister: PayRegister = {
  id: NJ_DCA_UFB_REGISTER,
  states: ['NJ'],
  async fetch(ctx: RunContext): Promise<RegisterEdition | null> {
    const res = await ctx.fetcher.fetch({
      url: NJ_DCA_UFB_URL,
      class: 'adapter',
      state: 'NJ',
      maxBytes: MAX_WORKBOOK_BYTES,
    });
    if (res.kind !== 'ok' || res.status !== 200) {
      ctx.log.warn('pay_register.zero_rows', {
        register: NJ_DCA_UFB_REGISTER,
        state: 'NJ',
        reason: 'ufb_fetch_failed',
      });
      return null;
    }
    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) return null;
    const parsed = await parseNjDcaUfbWorkbook(bytes);
    if (parsed === null || parsed.rows.length === 0) {
      ctx.log.warn('pay_register.zero_rows', {
        register: NJ_DCA_UFB_REGISTER,
        state: 'NJ',
        reason: 'ufb_zero_rows',
      });
      return null;
    }
    await ctx.bucket.putBytes(
      STORED_KEY,
      Buffer.from(
        JSON.stringify({
          year: parsed.year,
          sheetName: parsed.sheetName,
          sourceUrl: NJ_DCA_UFB_URL,
          rows: parsed.rows,
        }),
        'utf8',
      ),
      'application/json; charset=utf-8',
    );
    return {
      edition: String(parsed.year),
      downloaded_on: ctx.today,
      source_url: NJ_DCA_UFB_URL,
    };
  },
  async *rows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
    if (state !== 'NJ') return;
    const bytes = await ctx.bucket.getBytes(STORED_KEY);
    if (bytes === null) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    } catch {
      return;
    }
    const checked = StoredWorkbookSchema.safeParse(parsed);
    if (!checked.success) return;
    for (const rec of njDcaUfbRowsToRegisterRecords(checked.data, checked.data.sourceUrl)) {
      yield rec;
    }
  },
  titleMap(): Promise<readonly TitleMapRow[]> {
    return Promise.resolve(NJ_DCA_TITLE_MAP);
  },
};
