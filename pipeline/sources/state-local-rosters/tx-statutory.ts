// Statutory courts sit within a named county. A constitutional County Court,
// a multi-county court or a combined court cannot fill these offices.
import type { RunContext } from '../../lib/runner.ts';
import {
  txCourtName,
  txStatutoryCourtPeriod,
  txCourtFile,
  txPersonnel,
  txPersonnelUrl,
} from './tx-courts.ts';
import { txDistrictUrl, txJudgeTable } from './tx-district.ts';
import {
  directoryRow,
  cleanRows,
  countsOf,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';
import { pdfItems } from './va.ts';

export const TX_STATUTORY = 'tx-oca-statutory-judges';
export function txStatutorySeat(seat: string) {
  const m =
    /^(County Court at Law|County Civil Court at Law|Probate Court)(?: No\. ([1-9]\d?))?$/u.exec(
      seat,
    );
  if (!m?.[1]) return null;
  const type = m[1];
  const key =
    type === 'Probate Court'
      ? 'probate-court'
      : type === 'County Civil Court at Law'
        ? 'county-civil-court-at-law'
        : 'county-court-at-law';
  return { type, key, n: m[2] ? Number(m[2]) : null };
}
export function txStatutoryQuote(seat: string, county: string, holder: string) {
  return ['County', seat, county, holder, 'Judge'].join(' … ');
}
type Entry = { county: string; seat: string; holder: HolderName | null };
function grouped(rows: readonly Entry[]) {
  const groups = new Map<string, Entry[]>();
  for (const row of rows) {
    const kind = txStatutorySeat(row.seat);
    if (!kind) continue;
    const key = row.county + '|' + kind.type;
    const batch = groups.get(key) ?? [];
    batch.push(row);
    groups.set(key, batch);
  }
  return groups;
}
export function txStatutoryRows(html: string, printed: readonly Entry[], today: string) {
  const cells = txJudgeTable(html);
  if (!cells) return null;
  const current: Entry[] = [];
  for (const [type, seat, county, name, title] of cells) {
    if (type !== 'County' || title !== 'Judge' || !seat || !txStatutorySeat(seat)) continue;
    if (!county) return null;
    current.push({ county, seat, holder: name ? txCourtName(name) : null });
  }
  const byCounty = grouped(printed),
    rows: DirectoryRow[] = [];
  for (const [id, entries] of grouped(current)) {
    // Given names differ from county sites, checked December 20, 2026.
    // https://www.collincountytx.gov/courts/county-courts-at-law
    // https://www.tarrantcountytx.gov/en/civil-courts/county-courts.html
    if (id === 'Collin|County Court at Law' || id === 'Tarrant|County Court at Law') continue;
    const other = byCounty.get(id);
    if (
      !other ||
      other.length !== entries.length ||
      new Set(entries.map((r) => r.seat)).size !== entries.length
    )
      continue;
    const batch: DirectoryRow[] = [];
    for (const { county, seat, holder } of entries) {
      const matches = other.filter((t) => t.seat === seat);
      if (!holder || matches.length !== 1 || matches[0]?.holder?.full !== holder.full) break;
      batch.push(
        directoryRow({
          directory: TX_STATUTORY,
          unit: { state: 'TX', name: county, kind: 'county', county: null },
          holder,
          seat,
          officeTitle: 'Judge',
          sourceUrl: txDistrictUrl,
          readOn: today,
          quote: txStatutoryQuote(seat, county, holder.full),
        }),
      );
    }
    if (batch.length === entries.length) rows.push(...batch);
  }
  return { rows, count: current.length };
}
export async function readTexasStatutoryJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_STATUTORY,
    url = txDistrictUrl;
  if (!txStatutoryCourtPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const pdf = await txCourtFile(ctx, txPersonnelUrl, directory);
  if (pdf.kind !== 'body') return pdf;
  const book = txPersonnel(await pdfItems(pdf.bytes), (s) => txStatutorySeat(s) !== null);
  if (book?.counties.size !== 254) return { kind: 'format', directory, url: txPersonnelUrl };
  const live = await txCourtFile(ctx, url, directory);
  if (live.kind !== 'body') return live;
  const data = txStatutoryRows(live.bytes.toString('utf8'), book.courts, ctx.today);
  if (!data || data.count < 215 || data.count > 250) return { kind: 'format', directory, url };
  const { rows, droppedContact } = cleanRows(data.rows);
  if (!rows.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, droppedContact, data.count - rows.length),
    unreadLines: [],
    failed: [],
    refused: [],
  };
}
