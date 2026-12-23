// New Hampshire sitting elected County Registers of Deeds from the NHDeeds.org statewide county
// registry portal (`https://www.nhdeeds.org/`). Under N.H. Const. pt. 2, art. 71 and RSA 478:1,
// each New Hampshire county elects a Register of Deeds.
//
// Reads only the county name and elected Register of Deeds name from the 9 county registry home
// pages hosted on `www.nhdeeds.org` (Belknap, Carroll, Cheshire, Coos, Grafton, Hillsborough,
// Rockingham, Strafford, and Sullivan); deputy registers, street addresses, phones, faxes, and
// email addresses are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nh-nhdeeds-registers'] as const;

export const NH_NHDEEDS_BASE_URL = 'https://www.nhdeeds.org/';
export const NH_NHDEEDS_MIN_COUNTIES = 8;

export type NhDeedsCountyPage = {
  readonly county: string;
  readonly url: string;
};

export const NH_NHDEEDS_COUNTY_PAGES: readonly NhDeedsCountyPage[] = [
  { county: 'Belknap County', url: 'https://www.nhdeeds.org/belknap-home/' },
  { county: 'Carroll County', url: 'https://www.nhdeeds.org/carroll-home/' },
  { county: 'Cheshire County', url: 'https://www.nhdeeds.org/cheshire-home/' },
  { county: 'Coos County', url: 'https://www.nhdeeds.org/coos-home/' },
  { county: 'Grafton County', url: 'https://www.nhdeeds.org/grafton-home/' },
  { county: 'Hillsborough County', url: 'https://www.nhdeeds.org/hillsborough-county-home/' },
  { county: 'Rockingham County', url: 'https://www.nhdeeds.org/rockingham-home/' },
  { county: 'Strafford County', url: 'https://www.nhdeeds.org/strafford-county/' },
  { county: 'Sullivan County', url: 'https://www.nhdeeds.org/sullivan-county/' },
];

export const NH_NHDEEDS_REGISTERS: DirectorySource = {
  key: 'nh-nhdeeds-registers',
  state: 'NH',
  name: 'NHDeeds.org County Registers of Deeds Directory',
  publisher: 'New Hampshire County Registers of Deeds (NHDeeds.org)',
  url: NH_NHDEEDS_BASE_URL,
  hosts: ['www.nhdeeds.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'officePage'],
  notes:
    'Official NHDeeds.org county registry pages covering 9 of 10 New Hampshire counties (Merrimack County hosts its registry independently). Reads only the elected Register of Deeds name; deputy registers and contact info are ignored.',
};

const MAX_BYTES = 1_000_000;
const REGISTER_AFTER_NH_RE =
  /County\s*,\s*NH\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]*){1,4})\s*,\s*Regist(?:er|rar)\b/u;
const REGISTER_COMMA_RE =
  /([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]*){1,4})\s*,\s*Regist(?:er|rar)\b/u;
const REGISTER_AFTER_RE =
  /([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]*){1,4})\s+Register\s+of\s+Deeds\b/u;
const HILLSBOROUGH_FALLBACK_RE =
  /Hillsborough\s+County\s*\|\s*Home\s+(?:Hillsborough\s+County\s*\|\s*Home\s+)?([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]*){1,4})\s+[a-z0-9._%+-]+@/u;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|register|registrar|deputy|county|deeds|home|welcome)\b/iu;
const IsoDateSchema = z.iso.date();

/** Maps an NHDeeds Register of Deeds row to its canonical NH county template title. */
export function nhNhdeedsRegisterTitle(unitName: string, role: string): string | null {
  if (role !== 'Register of Deeds') return null;
  if (!/^[A-Za-z]+ County$/u.test(unitName)) return null;
  return `${unitName} Register of Deeds`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses one NHDeeds.org county registry page into a sitting Register of Deeds `DirectoryRow`. */
export function parseNhDeedsCountyHtml(
  html: string,
  county: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { row: null, unread: null };
  const $ = load(html);
  $('script, style, nav, footer').remove();
  const spacedBody = ($('body').html() ?? '').replace(/>/gu, '> ');
  const text = words(load(`<div>${spacedBody}</div>`).text()).slice(0, 1500);

  const match =
    REGISTER_AFTER_NH_RE.exec(text) ??
    REGISTER_COMMA_RE.exec(text) ??
    REGISTER_AFTER_RE.exec(text) ??
    (county === 'Hillsborough County' ? HILLSBOROUGH_FALLBACK_RE.exec(text) : null);

  if (match?.[1] === undefined) {
    return { row: null, unread: `${county} | register_not_found` };
  }

  const rawName = words(match[1]).replace(/^(?:[A-Za-z]+\s+County\s*,?\s*)?(?:NH\s+)?/iu, '');
  if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
    return { row: null, unread: `${county} | ${rawName}` };
  }
  const holder = holderName(rawName);
  if (holder === null || hasUnsafeComma(rawName, holder)) {
    return { row: null, unread: `${county} | ${rawName}` };
  }

  return {
    row: directoryRow({
      directory: NH_NHDEEDS_REGISTERS.key,
      unit: { state: 'NH', name: county, kind: 'county', county: null },
      officeTitle: 'Register of Deeds',
      holder,
      selection: 'elected',
      officePage: source.sourceUrl,
      sourceUrl: source.sourceUrl,
      quote: `${county} | ${holder.full}, Register of Deeds`,
      readOn: source.readOn,
    }),
    unread: null,
  };
}

/** Fetches and parses all 9 NHDeeds.org county registry pages. */
export async function readNhNhdeedsRegisters(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NH_NHDEEDS_REGISTERS.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const page of NH_NHDEEDS_COUNTY_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'NH',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseNhDeedsCountyHtml(html, page.county, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.row !== null) rows.push(parsed.row);
    else if (parsed.unread !== null) unread.push(parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: NH_NHDEEDS_BASE_URL };
  const clean = cleanRows(rows);
  if (clean.rows.length < NH_NHDEEDS_MIN_COUNTIES) {
    return { kind: 'format', directory, url: NH_NHDEEDS_BASE_URL };
  }
  clean.rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: unread,
  };
}
