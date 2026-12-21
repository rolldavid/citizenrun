// The NHAC survey contains only elected position salaries. No estimates,
// employee payments or assumptions about a district's chairmanship.
import { createHash } from 'node:crypto';
import { extractTextItems, getDocumentProxy } from 'unpdf';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import { isReadSource, loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  nhOfficers,
  nhBoard,
  nhCredit,
  nhSurveys,
  type NhSurvey,
} from '../../pay/new-hampshire-county.ts';
import { dollars } from '../../pay/group.ts';
import type { PayRegister, RegisterRecord } from '../../pay/register.ts';
import type { PayRegisterRow } from '../../pay/schema.ts';
import { matchUnit, unitByPid6, type UnitIndex } from '../../pay/units.ts';

const counties = [
  ['Belknap', '001'],
  ['Carroll', '003'],
  ['Cheshire', '005'],
  ['Coos', '007'],
  ['Grafton', '009'],
  ['Hillsborough', '011'],
  ['Merrimack', '013'],
  ['Rockingham', '015'],
  ['Strafford', '017'],
  ['Sullivan', '019'],
] as const;
const roles = [
  ...nhOfficers.map(([position, office_type_id, , title_contains]) => ({
    position,
    office_type_id,
    title_contains,
  })),
  {
    position: nhBoard,
    office_type_id: 'county-commission',
    title_contains: 'Commissioner, District',
  },
];

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('New Hampshire county salary survey could not be verified');
}

// The newer PDF writes the two county headers last, in reverse order, and
// separates currency signs. Order text by its printed coordinates first.
export function nhPage(items: readonly { str: string; x: number; y: number }[]): string {
  const lines = new Map<number, { str: string; x: number }[]>();
  for (const item of items) {
    if (!item.str.trim()) continue;
    const y = Math.round(item.y);
    const line = lines.get(y) ?? [];
    line.push(item);
    lines.set(y, line);
  }
  return [...lines]
    .sort(([a], [b]) => b - a)
    .map(([, line]) =>
      line
        .sort((a, b) => a.x - b.x)
        .map((item) => item.str.trim())
        .join(' '),
    )
    .join('\n');
}

function amounts(line: string | undefined, label: string): number[] {
  check(line && line.startsWith(label + ' '));
  const cells = line.slice(label.length + 1).split('$');
  check(cells.shift() === '' && cells.length === 10);
  return cells.map((cell) => {
    const amount = cell.trim().replace(/, /g, ',');
    check(/^(?:[1-9]\d{0,2},\d{3}|[1-9]\d{3,5})(?:\.\d{2})?$/.test(amount));
    const [whole, cents = '00'] = amount.split('.');
    check(whole);
    return Number(whole.replace(',', '')) * 100 + Number(cents);
  });
}

export function nhRecords(text: string, units: UnitIndex, issue: NhSurvey): RegisterRecord[] {
  const first = issue.year === 2026;
  const column = issue.year === 2027 ? 0 : 1;
  const lines = text.trim().split('\n');
  check(
    units.state === 'NH' &&
      lines.length === 17 &&
      lines.shift() ===
        (first ? '2026 COUNTY SALARY SURVEY' : '2027-2028 Elected Officials Salary'),
  );
  const output: RegisterRecord[] = [];
  const seen = new Set<string>();
  for (const offset of [0, 5]) {
    const group = counties.slice(offset, offset + 5);
    const header = group.map(([name]) => name.toUpperCase() + ' COUNTY').join(' ');
    check(lines.shift() === (first || !offset ? 'POSITION ' : '') + header);
    check(
      lines.shift() ===
        Array<string>(5)
          .fill(first ? '2025 2026' : '2027 2028')
          .join(' '),
    );
    const chair = amounts(lines.shift(), first ? 'Commissioner (Chair)' : 'Commissioner(Chair)');
    const vice = amounts(lines.shift(), 'Commissioners Vice/Clerk');
    const salaries = nhOfficers.map(([role]) => [role, amounts(lines.shift(), role)] as const);
    for (const [index, [name, fips]] of group.entries()) {
      const unit = { name, county: name, kind: 'county' as const };
      const matched = matchUnit(units, unit);
      check(typeof matched !== 'string' && !seen.has(matched.key));
      seen.add(matched.key);
      const county = unitByPid6(units, matched.key.slice('census:'.length));
      check(county?.kind === 'county' && county.fipsCounty === fips);
      const i = 2 * index + column;
      const add = (position: string, cents: number | undefined) => {
        check(cents && cents > 0);
        output.push({
          year: issue.year,
          unit,
          position,
          rate: { kind: 'salary', period: 'year', amount_cents: cents },
          paid_cents: null,
          health_cents: null,
          retirement_cents: null,
          source_url: issue.url,
        });
      };
      for (const [role, values] of salaries) add(role, values[i]);
      // RSA 653:1 VI(a). Equal amounts across the whole two-year board.
      // Other boards have mixed roles or overlapping terms.
      if (name === 'Hillsborough' && chair[i] === vice[i]) add(nhBoard, chair[i]);
    }
  }
  return output;
}

export function nhProof(row: PayRegisterRow, units: UnitIndex): PayRegisterRow {
  const county = unitByPid6(units, row.jurisdiction_key.slice('census:'.length));
  const place = counties.find(([, fips]) => fips === county?.fipsCounty)?.[0];
  check(
    units.state === 'NH' &&
      county?.kind === 'county' &&
      place &&
      nhSurveys.some(
        (s) => s.id === row.register && s.year === row.year && s.url === row.source_url,
      ) &&
      roles.some(
        (r) =>
          r.position === row.position &&
          r.title_contains === row.title_contains &&
          r.office_type_id === row.office_type_id,
      ) &&
      (row.position !== nhBoard || place === 'Hillsborough') &&
      row.rows_reported === 1 &&
      row.pay?.kind === 'salary' &&
      row.pay.period === 'year' &&
      row.pay.amount_cents > 0,
  );
  return {
    ...row,
    quote:
      nhCredit +
      String(row.year) +
      ' salary, ' +
      place +
      ' County, ' +
      row.position +
      ': reported annual salary ' +
      dollars(row.pay.amount_cents),
  };
}

async function download(ctx: RunContext, issue: NhSurvey): Promise<string> {
  const source = (await loadSources()).find((r) => r.id === issue.id);
  check(
    source &&
      isReadSource(source) &&
      source.url === issue.url &&
      source.terms_read_on &&
      source.kind === 'dataset' &&
      source.fetch_class === 'dataset',
  );
  const response = await ctx.fetcher.fetch({
    url: issue.url,
    class: source.fetch_class,
    state: 'NH',
    maxBytes: 500_000,
  });
  check(
    response.kind === 'ok' &&
      response.finalUrl === issue.url &&
      response.contentType?.split(';')[0] === 'application/pdf',
  );
  const bytes = await ctx.bucket.getBytes(response.cacheKey);
  const digest =
    issue.year === 2026
      ? '05f9da428ea60c4c4672ac2b95f188bba068830a0a2cabc3fa2e26c38b96e5a2'
      : '7965ca936a4135d861b5192fa674f641f65fda183d4ab25752b501b47fd6ef2c';
  check(bytes && createHash('sha256').update(bytes).digest('hex') === digest);
  if (issue.year === 2026) {
    const pdf = await extractPdfText(bytes);
    check(pdf.hasTextLayer && pdf.pages === 1);
    return pdf.text;
  }
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const { items, totalPages } = await extractTextItems(pdf);
  check(totalPages === 1 && items[0]);
  return nhPage(items[0]);
}

export function nhRegister(issue: NhSurvey, read = download): PayRegister {
  const reports = new WeakMap<RunContext, string>();
  return {
    id: issue.id,
    states: ['NH'],
    titleMap: () => Promise.resolve(roles),
    async fetch(ctx) {
      reports.delete(ctx);
      check(ctx.today >= issue.from && ctx.today <= issue.through);
      reports.set(ctx, await read(ctx, issue));
      return { edition: issue.edition, downloaded_on: ctx.today, source_url: issue.url };
    },
    rows(ctx, state, units) {
      const text = reports.get(ctx);
      check(state === 'NH' && text);
      reports.delete(ctx);
      const records = nhRecords(text, units, issue);
      return {
        [Symbol.asyncIterator]() {
          const it = records.values();
          return { next: () => Promise.resolve(it.next()) };
        },
      };
    },
  };
}
