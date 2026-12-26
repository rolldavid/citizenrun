// The published School, District and ESC Personnel download. Select only
// district trustee roles. The export includes contact columns that must stay
// in memory and out of all records, errors and quotes.
import { deriveTxSchoolBoardSchedule } from '@citizenrun/rules/states/tx/schools';
import { IsoDateSchema, nameKey, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import { holderName, words, officialUrl } from './types.ts';

export const SCHOOL_URL = 'https://tealprod.tea.state.tx.us/Tea.AskTed.Web/Forms/DownloadFile.aspx';
export const ASK_URL = 'https://tealprod.tea.state.tx.us/Tea.AskTed.Web/Forms/DownloadFile2.aspx';
const roles = [
  'BOARD PRESIDENT',
  'BOARD VICE-PRESIDENT',
  'BOARD SECRETARY',
  'BOARD ASSISTANT SECRETARY',
  'BOARD TREASURER',
  'BOARD MEMBER',
];
type DistrictInfo = {
  readonly id: string;
  readonly county: string;
  readonly countyId: string;
};

function downloadForm(html: string, url: string) {
  const $ = load(html);
  const form = $('form');
  const submit = form.find('input[name=btnDownloadFile][type=submit]');
  const sort = form.find('select[name=ddlSortOrder] option:selected');
  const action = URL.parse(form.attr('action') ?? url, url);
  if (
    form.length !== 1 ||
    form.attr('method')?.toLowerCase() !== 'post' ||
    action?.href !== url ||
    submit.length !== 1 ||
    submit.val() !== 'Download File' ||
    sort.length !== 1 ||
    $('input[type=password],a[href*="terms" i],a[href*="conditions" i]').length
  )
    return null;
  const params = new URLSearchParams();
  for (const hidden of form.find('input[type=hidden][name]').toArray()) {
    const key = $(hidden).attr('name') ?? '';
    if (
      /^__(?:VIEWSTATE(?:GENERATOR|FIELDCOUNT|\d+)?|EVENTVALIDATION|EVENTTARGET|EVENTARGUMENT|LASTFOCUS)$/.test(
        key,
      )
    )
      params.append(key, $(hidden).attr('value') ?? '');
  }
  if (!params.get('__VIEWSTATE')) return null;
  if (url === ASK_URL) {
    if (form.find('select[name=lstDistrictStaff][multiple]').length !== 1) return null;
    const values = new Set<string>();
    for (const role of roles) {
      const opt = form
        .find('select[name=lstDistrictStaff] option')
        .filter((_, el) => words($(el).text()) === role);
      const value = opt.attr('value');
      if (opt.length !== 1 || !value || !/^\d+$/.test(value) || values.has(value)) return null;
      values.add(value);
      params.append('lstDistrictStaff', value);
    }
  } else if (
    form.find('select').length !== 1 ||
    form.find('select[name=ddlSortOrder] option:selected').text().trim() !== 'School Number'
  )
    return null;
  params.append('ddlSortOrder', sort.attr('value') ?? '');
  params.append('btnDownloadFile', 'Download File');
  return params.toString();
}

async function read(ctx: Pick<RunContext, 'fetcher'>, url: string, form?: string) {
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'TX',
      maxBytes: 8000000,
      followRedirect: () => false,
      ...(form
        ? {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(form),
          }
        : {}),
    },
    async (body, meta) => {
      if (!meta.contentType?.toLowerCase().startsWith(form ? 'text/csv' : 'text/html'))
        return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return null;
  if (response.status !== 200 || response.aborted || response.finalUrl !== url) return null;
  return Buffer.concat(chunks).toString('utf8');
}

async function download(ctx: Pick<RunContext, 'fetcher'>, url: string) {
  const html = await read(ctx, url);
  const form = html && downloadForm(html, url);
  return form ? read(ctx, url, form) : null;
}

const begin = 'Date Board Member Term Begins',
  expires = 'Date Board Member Term Expires';
const common = ['District Name', 'District Number', 'County Name', 'County Number'];
const personnel = [
  ...common,
  'Role',
  begin,
  expires,
  'Organization Type',
  'Organization Name',
  'Organization Number',
  'Organization SubType',
  'Charter Type',
];
const campuses = [
  ...common,
  'District Type',
  'NCES District ID',
  'District Web Page Address',
  'District State',
];
type Fields = Record<string, string>;

function csvRows(csv: string, fields: string[]) {
  let records: string[][];
  try {
    records = parse(csv, { bom: true, skip_empty_lines: true });
  } catch {
    return null;
  } // CSV exceptions can quote private column values.
  const headers = records.shift() ?? [];
  if (fields.some((k) => headers.indexOf(k) < 0 || headers.lastIndexOf(k) !== headers.indexOf(k)))
    return null;
  const columns = fields.map((k) => [k, headers.indexOf(k)] as const);
  return records.map((row) =>
    Object.fromEntries(columns.map(([k, i]) => [k, words(row[i] ?? '')])),
  );
}

function month(raw: string | undefined) {
  return raw && /^(?:0[1-9]|1[0-2])\/20\d\d$/.test(raw)
    ? raw.slice(3) + '-' + raw.slice(0, 2)
    : null;
}
function current(r: Fields, day: string) {
  const start = month(r[begin]),
    end = month(r[expires]);
  const on = day.slice(0, 7);
  return start && end && start < on && end > on ? { start, end } : null;
}

function validUniformTerm(term: { readonly start: string; readonly end: string }): boolean {
  const startMonth = term.start.slice(5);
  const endMonth = term.end.slice(5);
  if ((startMonth !== '05' && startMonth !== '11') || startMonth !== endMonth) return false;
  const years = Number(term.end.slice(0, 4)) - Number(term.start.slice(0, 4));
  return years >= 1 && years <= 4;
}

// Validate each sitting trustee record for any verified independent school district.
// A shorter unexpired term may be reported. Never infer a full term or a particular day.
function trustee(r: Fields, district: DistrictInfo, day: string) {
  const term = current(r, day),
    role = r['Role'] ?? '',
    name = r['Full Name'] ?? '';
  const person = holderName(name);
  if (
    !term ||
    !validUniformTerm(term) ||
    !person ||
    person.full !== name ||
    !person.first ||
    !person.last ||
    person.first.toUpperCase() !== r['First Name']?.toUpperCase() ||
    person.last.toUpperCase() !==
      r['Last Name']?.replace(/,?\s+(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu, '').toUpperCase() ||
    /\b(?:vacant|vacancy|open|seat|board|member|interim|former|pending|trustee|staff|unknown|retired)\b/i.test(
      name,
    )
  )
    return null;
  const quote = [
    name,
    role,
    r[begin],
    r[expires],
    r['District Name'],
    district.id,
    district.county,
    district.countyId,
  ].join(' … ');
  return looksPersonal(quote)
    ? null
    : {
        name,
        key: nameKey(person.first, person.last),
        role,
        ...term,
        quote,
        source: ASK_URL,
        checkedOn: day,
      };
}

function groups(rows: Fields[], people: boolean) {
  const byId = new Map<string, Fields[]>();
  for (const r of rows) {
    const ids = new Set([r['District Number'], ...(people ? [r['Organization Number']] : [])]);
    for (const id of ids) {
      if (!id || !/^'\d{6}$/.test(id)) continue;
      const key = id.slice(1);
      const group = byId.get(key) ?? [];
      group.push(r);
      byId.set(key, group);
    }
  }
  return byId;
}

// Keep website leads separate from confirmed official hosts. A district can
// report the same stale or misspelled domain on every campus row.
function host(value: string | undefined) {
  if (!value || !/^(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/?$/i.test(value))
    return null;
  const url = officialUrl(value);
  return url ? new URL(url).hostname : null;
}

export function parseAskTed(trustees: string, districts: string, day: string) {
  const records = csvRows(trustees, [...personnel, 'Full Name', 'First Name', 'Last Name']);
  const schools = csvRows(districts, campuses);
  if (!records?.length || !schools?.length || !IsoDateSchema.safeParse(day).success) return null;
  const campusesById = groups(schools, false);
  const leads = [];
  for (const [id, rows] of groups(records, true)) {
    const r = rows[0];
    if (!r || !rows.some((t) => t['Organization SubType'] === 'INDEPENDENT')) continue;
    const name = r['District Name'],
      county = r['County Name'],
      code = r['County Number'];
    if (
      !name ||
      !county ||
      !code ||
      !/^'\d{3}$/.test(code) ||
      !id.startsWith(code.slice(1)) ||
      !/^[A-Z0-9 .&'()-]{2,110}$/.test(name) ||
      !/^[A-Z .'-]+ COUNTY$/.test(county) ||
      looksPersonal(name) ||
      looksPersonal(county)
    )
      continue;
    const exact = (t: Fields) => common.every((k) => t[k] === r[k]);
    if (
      !rows.every(
        (t) =>
          exact(t) &&
          t['District Number'] === "'" + id &&
          t['Organization Number'] === t['District Number'] &&
          t['Organization Name'] === name &&
          t['Organization Type'] === 'district' &&
          t['Organization SubType'] === 'INDEPENDENT' &&
          t['Charter Type'] === '' &&
          roles.includes(t['Role'] ?? ''),
      )
    )
      continue;
    const group = campusesById.get(id) ?? [];
    const nces = group[0]?.['NCES District ID'];
    const verified =
      nces &&
      /^'48\d{5}$/.test(nces) &&
      group.every(
        (t) =>
          exact(t) &&
          t['District Type'] === 'INDEPENDENT' &&
          t['District State'] === 'TX' &&
          t['NCES District ID'] === nces,
      )
        ? nces.slice(1)
        : null;
    const sites = new Set(group.map((t) => host(t['District Web Page Address'])));
    const website =
      verified && sites.size === 1 ? host(group[0]?.['District Web Page Address']) : null;
    const currentTerms = rows.filter((t) => current(t, day)).length;
    const derivedSchedule = deriveTxSchoolBoardSchedule(
      rows.map((t) => {
        const s = month(t[begin]);
        const e = month(t[expires]);
        return {
          startMonth: s ? Number(s.slice(5, 7)) : null,
          endMonth: e ? Number(e.slice(5, 7)) : null,
          endYear: e ? Number(e.slice(0, 4)) : null,
        };
      }),
      Number(day.slice(0, 4)) + (day.slice(5) >= '11-01' ? 1 : 0),
    );
    const districtInfo: DistrictInfo = { id, county, countyId: code.slice(1) };
    const candidates =
      verified !== null
        ? rows.map((t) => trustee(t, districtInfo, day)).filter((t) => t !== null)
        : [];
    const names = new Set(candidates.map((t) => t.key));
    const pending =
      candidates.length > 0 &&
      names.size === candidates.length &&
      !names.has(null) &&
      candidates.filter((t) => t.role === 'BOARD PRESIDENT').length === 1
        ? candidates
        : [];
    leads.push({
      id,
      name,
      county,
      countyId: code.slice(1),
      nces: verified,
      website,
      records: rows.length,
      currentTerms,
      derivedSchedule,
      pending,
    });
  }
  return leads.length ? leads : null;
}
export type AskTedDistrict = NonNullable<ReturnType<typeof parseAskTed>>[number];

/** For validation only. Never persist CSV, form parameters or review-only names. */
export async function readAskTed(ctx: Pick<RunContext, 'fetcher' | 'today'>) {
  const people = await download(ctx, ASK_URL);
  if (!people) return null;
  const campuses = await download(ctx, SCHOOL_URL);
  return campuses ? parseAskTed(people, campuses, ctx.today) : null;
}
