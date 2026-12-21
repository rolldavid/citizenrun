// AAC 2026 County Government Salary Survey. Only standalone officer and quorum court rate
// lines in a complete and reviewed report. No employee data enters the register.
import { createHash } from 'node:crypto';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import { isReadSource, loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  AR_REGISTER,
  AR_URL,
  arkansasJusticeRoles,
  arkansasRoles,
} from '../../pay/arkansas-county.ts';
import { dollars } from '../../pay/group.ts';
import type { PayRegister, RegisterRecord } from '../../pay/register.ts';
import type { PayRegisterRow } from '../../pay/schema.ts';
import { matchUnit, unitByPid6 } from '../../pay/units.ts';
import type { UnitIndex } from '../../pay/units.ts';
import { arCounties } from '../state-local-rosters/ar.ts';

// A new edition, revised layout or correction needs a fresh review of county
// headings and partial rows. Never replace successful evidence with a partial read.
export const SOURCE_IDS = ['ar-aac-elected-salaries'] as const;
const reviewed = 'f28eabcce7512af983eaaebcdbe8c61d377c08c8df65a92906c89f0136c2d403';
const pageTitle = '2026 Arkansas County Employees Salary Survey';
const positions = arkansasRoles.map(([position, office_type_id, , title_contains]) => ({
  position,
  office_type_id,
  title_contains,
}));

function check(value: unknown): asserts value {
  if (!value) throw new Error('Arkansas salary report could not be verified');
}

type Section = { county: string; lines: string[] };

function sections(text: string): Section[] {
  const [title, ...pages] = text.split('\f');
  check(
    pages.length === 146 &&
      title?.includes('Association of Arkansas Counties') &&
      title.includes('SALARY SURVEY') &&
      title.includes('2026'),
  );
  const groups: Section[] = [];
  const seen = new Set<string>();
  for (const [i, page] of pages.entries()) {
    const [header, num, ...lines] = page.split('\n');
    check(header === pageTitle && num === String(i + 1));
    for (const line of lines) {
      // Includes JACKSON Class 2, WHITE –Class - 6 and BRADLEY- Class 2.
      const heading = /^([A-Z. ]+?)\s*[–-]?\s*Class\s*(?:- )?[1-7]$/.exec(line.trim());
      if (heading) {
        const county = heading[1]?.trim();
        check(
          county && !seen.has(county) && arCounties.some((c) => c.name.toUpperCase() === county),
        );
        seen.add(county);
        groups.push({ county, lines: [] });
      } else if (line.trim()) {
        const current = groups.at(-1);
        check(current);
        current.lines.push(line.trim());
      }
    }
  }
  check(
    groups.length === 75 && groups.every((g) => g.lines.some((l) => l.startsWith('County Judge'))),
  );
  return groups;
}

// Count every mention of the office when checking exclusivity, including fund
// splits, partial payrolls, combined roles, add-ons, vacancy and duplicate rows.
// A department heading or explicit deputy salary is not the elected officer.
// Any other related text vetoes the rate, even if another line looks complete.
const notOffice =
  /^(?:Sheriff[’']s Department|(?:Treasurer|County Clerk|Circuit Clerk|Tax Assessor) (?:Automation|Cost) Fund|Assessor Amendment 79 Fund)$/;
const deputy =
  /^(?:(?:Chief|Bus Commercial|Personal Property) )?(?:Deputy|Dep) (?:Sheriff|Assessor|Coroner|Treasurer|County Clerk|Circuit Clerk)(?:[ -]+[a-zA-Z -]+)? (?:\d+@ )?\d{2,3},\d{3}$/;
function amount(lines: readonly string[], role: string): number | null {
  const token = role === 'Tax Assessor' ? 'Assessor' : role;
  const marker = new RegExp('\\b' + token + '\\b', 'i');
  const matches = lines.filter((l) => marker.test(l) && !notOffice.test(l) && !deputy.test(l));
  const line = matches[0];
  if (matches.length !== 1 || !line || !line.startsWith(role + ' ')) return null;
  const stated = line.slice(role.length + 1);
  if (!/^\d{2,3},\d{3}$/.test(stated)) return null;
  return Number(stated.replace(',', '')) * 100;
}

// The reviewed report places a count and a per-diem rate below Quorum Court.
// One calendar day can contain multiple meetings (§14-14-1205(a)(2)). Reject
// alternate duties or rates, unlabelled totals, and partial headcounts.
function justiceRate(lines: readonly string[]): { position: string; cents: number } | null {
  const heading = lines.indexOf('Quorum Court');
  if (heading < 0) return null;
  // The reviewed daily rates have three digits or a leading one in the thousands.
  // Leave the anomalous 2,862 and 18,991 lines for county confirmation of the
  // period. This is an edition-specific format check, not a statutory ceiling.
  const line = lines[heading + 1] ?? '';
  const match =
    /^Justice of Peace (?:per diem (9|11|13|15) ?@ |(9|11|13|15) ?@ per diem )([1-9]\d{2}|1,?\d{3})$/i.exec(
      line,
    );
  if (!match?.[3]) return null;
  const role = arkansasJusticeRoles.find((r) => r.members === Number(match[1] ?? match[2]));
  const rate = Number(match[3].replace(',', ''));
  if (!role || rate < 125) return null;
  if (
    lines.some(
      (l, i) =>
        i !== heading &&
        i !== heading + 1 &&
        /\b(?:J\.?P\.?s?|Justices? of (?:the )?Peace|Quorum Court|Meetings?|Per Diem|Committee)\b/i.test(
          l,
        ),
    )
  )
    return null;
  return { position: role.position, cents: rate * 100 };
}

export function arkansasRecords(text: string, units: UnitIndex): RegisterRecord[] {
  check(units.state === 'AR');
  const results: RegisterRecord[] = [];
  const seen = new Set<string>();
  for (const { county, lines } of sections(text)) {
    const known = arCounties.find((c) => c.name.toUpperCase() === county);
    const unit = { name: county, county, kind: 'county' as const };
    const found = matchUnit(units, unit);
    check(known && typeof found !== 'string' && !seen.has(found.key));
    const indexed = unitByPid6(units, found.key.slice('census:'.length));
    check(
      indexed?.kind === 'county' && indexed.fipsCounty && known.fips === '05' + indexed.fipsCounty,
    );
    seen.add(found.key);
    for (const [position] of arkansasRoles) {
      const cents = amount(lines, position);
      if (!cents) continue;
      results.push({
        year: 2026,
        unit,
        position,
        rate: { kind: 'salary', amount_cents: cents, period: 'year' },
        paid_cents: null,
        health_cents: null,
        retirement_cents: null,
        source_url: AR_URL,
      });
    }
    const justice = justiceRate(lines);
    if (justice) {
      results.push({
        year: 2026,
        unit,
        position: justice.position,
        rate: { kind: 'stipend', amount_cents: justice.cents, period: 'day' },
        paid_cents: null,
        health_cents: null,
        retirement_cents: null,
        source_url: AR_URL,
      });
    }
  }
  return results;
}

export function arkansasProof(row: PayRegisterRow, units: UnitIndex): PayRegisterRow {
  const county = unitByPid6(units, row.jurisdiction_key.slice('census:'.length));
  check(
    county?.kind === 'county' &&
      row.pay &&
      row.rows_reported === 1 &&
      row.source_url === AR_URL &&
      row.year === 2026,
  );
  if (row.pay.period === 'day') {
    const role = arkansasJusticeRoles.find((r) => r.position === row.position);
    check(
      role &&
        row.pay.kind === 'stipend' &&
        row.office_type_id === role.office_type_id &&
        row.title_contains === role.title_contains,
    );
    return {
      ...row,
      quote: `Association of Arkansas Counties, 2026 County Government Salary Survey, ${county.name}, Quorum Court, ${row.position}: ${dollars(row.pay.amount_cents)} per calendar day of meeting attendance (Ark. Code § 14-14-1205(a)(2)).`,
    };
  }
  check(row.pay.period === 'year' && row.pay.kind === 'salary');
  return {
    ...row,
    quote: `Association of Arkansas Counties, 2026 County Government Salary Survey, ${county.name}, ${row.position}: reported annual salary ${dollars(row.pay.amount_cents)}`,
  };
}

async function download(ctx: RunContext): Promise<string> {
  const source = (await loadSources()).find((r) => r.id === AR_REGISTER);
  // This single statewide edition is a bulk dataset. The same publisher's
  // individual county directory pages have their own collection rules.
  check(
    source &&
      isReadSource(source) &&
      source.url === AR_URL &&
      source.terms_read_on &&
      source.kind === 'dataset' &&
      source.fetch_class === 'dataset',
  );
  const response = await ctx.fetcher.fetch({
    url: AR_URL,
    class: source.fetch_class,
    state: 'AR',
    maxBytes: 2_000_000,
  });
  check(
    response.kind === 'ok' &&
      response.finalUrl === AR_URL &&
      response.contentType?.split(';')[0] === 'application/pdf',
  );
  const bytes = await ctx.bucket.getBytes(response.cacheKey);
  check(bytes && createHash('sha256').update(bytes).digest('hex') === reviewed);
  const pdf = await extractPdfText(bytes);
  check(pdf.hasTextLayer && pdf.pages === 147);
  return pdf.text;
}

export function arkansasRegister(read = download): PayRegister {
  const reports = new WeakMap<RunContext, string>();
  return {
    id: AR_REGISTER,
    states: ['AR'],
    titleMap: () => Promise.resolve([...positions, ...arkansasJusticeRoles]),
    async fetch(ctx) {
      reports.delete(ctx);
      const text = await read(ctx);
      reports.set(ctx, text);
      return { edition: '2026', downloaded_on: ctx.today, source_url: AR_URL };
    },
    rows(ctx, state, units) {
      const report = reports.get(ctx);
      check(state === 'AR' && report);
      reports.delete(ctx);
      const records = arkansasRecords(report, units);
      return {
        [Symbol.asyncIterator]() {
          const iterator = records.values();
          return { next: () => Promise.resolve(iterator.next()) };
        },
      };
    },
  };
}
