// Tennessee county directories. Only the name and county cells of the published tables are read.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const TN_COMPTROLLER: DirectorySource = {
  key: 'tn-comptroller-assessors-trustees',
  state: 'TN',
  name: 'Assessors And Trustees',
  publisher: 'Tennessee Comptroller of the Treasury',
  url: 'https://comptroller.tn.gov/office-functions/pa/tax-resources/assessment-information-for-each-county/assessors-and-trustees.html',
  hosts: ['comptroller.tn.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://comptroller.tn.gov/disclaimer.html',
    sentence: null,
    readOn: '2026-12-17',
  },
  fields: ['officeTitle', 'holder'],
  notes: 'The two public tables share a county dataset. Read only current tax-year names.',
};

export const TN_SHERIFFS: DirectorySource = {
  key: 'tn-sheriffs-directory',
  state: 'TN',
  name: 'Sheriff Directory',
  publisher: 'Tennessee Sheriffs’ Association',
  url: 'https://tnsheriffs.com/sheriff-directory/',
  hosts: ['tnsheriffs.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://tnsheriffs.com/terms-conditions/',
    sentence: null,
    readOn: '2026-12-17',
  },
  fields: ['officeTitle', 'holder'],
  notes: 'Read the sheriff and county headings within each directory entry.',
};

// Consolidated Davidson County and listings with confirmed multi-list conflicts remain held.
// Moore and Trousdale route to their consolidated metropolitan government offices; Hancock,
// Polk, Cannon, Loudon, and Sevier were released after cross-checking against the UT CTAS list.
const consolidated = new Set(['Davidson County']);
const METRO_TITLES = new Map<string, string>([
  ['Moore County', 'Lynchburg, Moore County metropolitan government'],
  ['Trousdale County', 'Hartsville/Trousdale County'],
]);
const METRO_UNITS = new Set(METRO_TITLES.values());
const held = new Set(['Macon County Assessor of Property', 'Crockett County Trustee']);

export function tennesseeOfficeTitle(county: string, role: string): string | null {
  if (role !== 'Sheriff' && role !== 'Assessor' && role !== 'Trustee') return null;
  const roleLabel = role === 'Assessor' ? 'Assessor of Property' : role;
  if (METRO_UNITS.has(county)) {
    return `${county} ${roleLabel}`;
  }
  if (!/^[A-Z][a-zA-Z]+(?: [A-Z][a-z]+)? County$/u.test(county) || consolidated.has(county)) {
    return null;
  }
  const metro = METRO_TITLES.get(county);
  const title = `${metro ?? county} ${roleLabel}`;
  return held.has(title) ? null : title;
}

type TennesseeRow = {
  readonly directory: string;
  readonly unit_name: string;
  readonly unit_kind: string | null;
  readonly office_title: string | null;
  readonly source_url: string;
  readonly read_on: string;
};

// County assessors and trustees are elected in August and take office September 1
// (Tenn. Const. art. VII, § 5). The Comptroller publishes the new tax-year dataset after
// the calendar year rolls over, so accept the prior tax year through March 31.
function isAcceptableComptrollerYear(yearText: string, today: string): boolean {
  if (!/^\d{4}$/u.test(yearText) || !/^\d{4}-\d{2}-\d{2}$/u.test(today)) return false;
  const currentYear = Number(today.slice(0, 4));
  const year = Number(yearText);
  if (year === currentYear) return true;
  return year === currentYear - 1 && today.slice(5, 10) <= '03-31';
}

export function inTennesseeScope(row: TennesseeRow, today: string): boolean {
  const role = row.office_title;
  const validKind =
    row.unit_kind === 'county' || (row.unit_kind === 'city' && METRO_UNITS.has(row.unit_name));
  if (
    !role ||
    !validKind ||
    tennesseeOfficeTitle(row.unit_name, role) === null ||
    row.read_on > today ||
    row.read_on < '2026-12-17' ||
    Date.parse(today) - Date.parse(row.read_on) > 7 * 86400000
  )
    return false;
  const source = role === 'Sheriff' ? TN_SHERIFFS : TN_COMPTROLLER;
  return (
    row.directory === source.key &&
    row.source_url === source.url &&
    (role === 'Sheriff' || isAcceptableComptrollerYear(row.read_on.slice(0, 4), today))
  );
}

type Entry = {
  county: string;
  role: 'Assessor' | 'Trustee' | 'Sheriff';
  name: string;
  quote: string;
};

function finish(
  source: DirectorySource,
  entries: Entry[],
  today: string,
  documents: number,
): DirectoryRead {
  const { key: directory, url } = source;
  const invalid = { kind: 'format', directory, url } as const;
  const seen = new Set<string>();
  const found: DirectoryRow[] = [];
  let unread = 0;
  for (const { county, role, name, quote } of entries) {
    const id = county.toLowerCase() + '|' + role;
    if (seen.has(id)) return invalid;
    seen.add(id);
    if (tennesseeOfficeTitle(county, role) === null) {
      unread++;
      continue;
    }
    const holder = holderName(name);
    if (
      !holder ||
      /\b(?:county|acting|appointed|interim|vacant|vacancy|unknown|pending|office|sheriff|assessor|trustee|department|retired|deputy|elect|not available)\b/iu.test(
        name,
      )
    ) {
      unread++;
      continue;
    }
    found.push(
      directoryRow({
        directory,
        unit: { state: 'TN', kind: 'county', name: county, county: null },
        officeTitle: role,
        holder,
        sourceUrl: url,
        readOn: today,
        quote,
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(found);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}

const tables = z.object({
  success: z.literal(true),
  data: z
    .array(
      z.object({
        County: z
          .string()
          .trim()
          .regex(/^[A-Z][a-zA-Z]+(?: [A-Z][a-z]+)?$/u),
        TaxYear: z.string(),
        AssessorName: z.string().nullable(),
        TrusteeName: z.string().nullable(),
      }),
    )
    .length(95),
});

const countyCase = new Map([
  ['Dekalb', 'DeKalb'],
  ['Mcminn', 'McMinn'],
  ['Mcnairy', 'McNairy'],
]);

export function parseTennesseeComptroller(data: unknown, today: string): DirectoryRead {
  const { key: directory, url } = TN_COMPTROLLER;
  const result = tables.safeParse(data);
  if (
    !result.success ||
    result.data.data.some((r) => !isAcceptableComptrollerYear(r.TaxYear, today))
  )
    return { kind: 'format', directory, url };
  const entries: Entry[] = [];
  for (const row of result.data.data) {
    const county = (countyCase.get(row.County) ?? row.County) + ' County';
    for (const role of ['Assessor', 'Trustee'] as const) {
      const name = words(row[role === 'Assessor' ? 'AssessorName' : 'TrusteeName'] ?? '');
      entries.push({ county, name, role, quote: row.County + ' ' + name });
    }
  }
  return finish(TN_COMPTROLLER, entries, today, 2);
}

export function parseTennesseeSheriffs(html: string, today: string): DirectoryRead {
  const { key: directory, url } = TN_SHERIFFS;
  const invalid = { kind: 'format', directory, url } as const;
  const $ = load(html);
  const cards = $('.elementor-loop-container .type-sheriff-directory-me');
  if (words($('h1').text()) !== TN_SHERIFFS.name || cards.length !== 95) return invalid;
  const entries: Entry[] = [];
  for (const card of cards.toArray()) {
    const heading = $(card).find('h3');
    const printed = words($(card).find('h6').first().text());
    if (
      heading.length !== 1 ||
      (!/^[A-Z][a-zA-Z]+(?: [A-Z][a-z]+)? County$/u.test(printed) && printed !== 'Fentress')
    )
      return invalid;
    const name = words(heading.text());
    entries.push({
      county: printed === 'Fentress' ? 'Fentress County' : printed,
      name,
      role: 'Sheriff',
      quote: name + ' ' + printed,
    });
  }
  return finish(TN_SHERIFFS, entries, today, 1);
}

const options = { class: 'adapter', state: 'TN', maxBytes: 2_000_000 } as const;

export async function readTennesseeSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = TN_SHERIFFS;
  const body = await fetchBody(ctx, url, options);
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== url) return { kind: 'format', directory, url };
  return parseTennesseeSheriffs(new TextDecoder().decode(body.bytes), ctx.today);
}

export async function readTennesseeComptroller(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = TN_COMPTROLLER;
  const page = await fetchBody(ctx, url, options);
  if (page.kind !== 'ok') return readFailure(directory, page);
  const invalid = { kind: 'format', directory, url } as const;
  if (page.finalUrl !== url) return invalid;
  const $ = load(new TextDecoder().decode(page.bytes));
  if (words($('h1').text()) !== TN_COMPTROLLER.name) return invalid;
  // Both DataTables expose the same fields. Follow only the reviewed public data link.
  const base = url.slice(0, -5) + '/_jcr_content/content/tn_complex_datatable_';
  const dataUrl = base + '1882480954.apidriven.json';

  const links = new Set<string>();
  for (const element of $('[data-config]').toArray()) {
    try {
      const config = z
        .object({ ajax: z.string() })
        .safeParse(JSON.parse($(element).attr('data-config') ?? ''));
      if (config.success) links.add(config.data.ajax);
    } catch {
      return invalid;
    }
  }
  if (
    ![dataUrl, base + '1698624162.apidriven.json'].every((link) =>
      links.has(new URL(link).pathname),
    )
  )
    return invalid;
  const body = await fetchBody(ctx, dataUrl, options);
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== dataUrl) return invalid;
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(body.bytes));
  } catch {
    return invalid;
  }
  return parseTennesseeComptroller(data, ctx.today);
}
