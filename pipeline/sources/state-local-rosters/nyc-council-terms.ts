// NYC Open Data uvw5-9znb records terms, including repeated terms for one
// member. It cannot establish who serves today or their party on its own.
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { NYC_COUNCIL } from './nyc-council.ts';
import { holderName, rowCarriesContact } from './types.ts';
import type { DirectoryRow } from './types.ts';

export const NYC_COUNCIL_TERMS_URL = 'https://data.cityofnewyork.us/resource/uvw5-9znb.json';
type CouncilTerm = {
  termStart: string | null;
  termEnd: string;
  quote: string;
  sourceUrl: string;
};

const district = /^(?:[1-9]|[1-4]\d|5[01])$/u;
const identifier = z.string().regex(/^[1-9]\d{0,15}$/u);
const calendarDate = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT00:00:00\.000$/u)
  .transform((s) => s.slice(0, 10))
  .pipe(z.iso.date());
const response = z
  .array(
    z.strictObject({
      name: z.string().min(1).max(150),
      district: z.string().regex(district),
      office_id: identifier,
      council_member_id: identifier,
      term_start: calendarDate,
      term_end: calendarDate,
    }),
  )
  .max(51);

export function nycCouncilTermsUrl(day: string): string {
  const at = "'" + day + "T00:00:00'";
  // One overflow sentinel prevents silent truncation on duplicate/overlapping terms.
  const query = new URLSearchParams({
    $select: 'name,district,council_member_id,office_id,term_start,term_end',
    $where: 'term_start <= ' + at + ' and term_end >= ' + at,
    $order: 'district,office_id',
    $limit: '52',
  });
  return NYC_COUNCIL_TERMS_URL + '?' + query.toString();
}

function currentMembers(rows: readonly DirectoryRow[], day: string): Map<string, string> {
  const current = new Map<string, string>();
  const names = new Set<string>();
  for (const row of rows) {
    if (row.directory !== NYC_COUNCIL.key) continue;
    const name = row.holder?.full;
    if (
      row.unit.state !== 'NY' ||
      row.unit.kind !== 'city' ||
      row.unit.name !== 'New York city' ||
      row.unit.county !== null ||
      row.sourceUrl !== NYC_COUNCIL.url ||
      row.officeTitle !== 'Council Member' ||
      row.readOn !== day ||
      row.asOf !== null ||
      row.termStart !== null ||
      row.termEnd !== null ||
      !row.seat?.startsWith('District ') ||
      !district.test(row.seat.slice('District '.length)) ||
      !name ||
      holderName(name)?.full !== name ||
      rowCarriesContact(row) ||
      current.has(row.seat) ||
      names.has(name.toLowerCase())
    )
      return new Map();
    current.set(row.seat, name);
    names.add(name.toLowerCase());
  }
  return current;
}

/** Only augment an independently verified, current directory row. A term
 * start is not the date a returning member first entered service. */
export async function readNycCouncilTerms(
  ctx: RunContext,
  rows: readonly DirectoryRow[],
): Promise<ReadonlyMap<string, CouncilTerm>> {
  const day = ctx.today;
  if (!z.iso.date().safeParse(day).success) return new Map();
  const current = currentMembers(rows, day);
  if (!current.size) return new Map();
  const sourceUrl = nycCouncilTermsUrl(day);
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: sourceUrl,
      class: 'adapter',
      state: 'NY',
      maxBytes: 64_000,
      followRedirect: () => false,
    },
    async (stream, meta) => {
      if (meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
        return 'abort';
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (
    result.kind !== 'streamed' ||
    result.status !== 200 ||
    result.finalUrl !== sourceUrl ||
    result.aborted
  )
    return new Map();
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    return new Map();
  }
  const parsed = response.safeParse(data);
  if (!parsed.success) return new Map();
  const seen = new Set<string>();
  const terms = new Map<string, CouncilTerm>();
  for (const row of parsed.data) {
    const seat = 'District ' + row.district;
    // Repeated seats, people or stint identifiers make the response ambiguous.
    for (const key of [
      seat,
      'member:' + row.council_member_id,
      'office:' + row.office_id,
      'name:' + row.name.toLowerCase(),
    ]) {
      if (seen.has(key)) return new Map();
      seen.add(key);
    }
    // The regular term is four years (NYC Charter §25). A shorter term
    // can be explicit, but an open-ended date is not a valid Council term.
    const limit = String(Number(row.term_start.slice(0, 4)) + 4) + row.term_start.slice(4);
    if (
      row.term_start > day ||
      row.term_end < day ||
      row.term_start >= row.term_end ||
      row.term_end >= limit
    )
      return new Map();
    if (current.get(seat) !== row.name) continue;
    const quote = [row.name, row.district, row.term_start, row.term_end].join(' … ');
    if (looksPersonal(quote)) continue;
    terms.set(seat, { termStart: null, termEnd: row.term_end, quote, sourceUrl });
  }
  return terms;
}
