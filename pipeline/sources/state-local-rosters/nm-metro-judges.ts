// New Mexico sitting elected Bernalillo County Metropolitan Court Judges from the official
// Bernalillo County Metropolitan Court Judicial Directory (`metro.nmcourts.gov/about-this-court/judges/`).
//
// Reads ONLY each judge's heading (`Chief Judge ...`, `Presiding ... Judge ...`, `Judge ...`)
// and judicial division label; discards all street addresses, phone numbers, and emails.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nm-metro-judges'] as const;

export const NM_METRO_JUDGES_URL = 'https://metro.nmcourts.gov/about-this-court/judges/';

export const NM_METRO_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NM',
  name: 'Bernalillo County Metropolitan Court Judicial Directory',
  publisher: 'New Mexico Judicial Branch',
  url: NM_METRO_JUDGES_URL,
  hosts: ['metro.nmcourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Single-page official New Mexico Judicial Branch directory of all sitting elected Bernalillo County Metropolitan Court Judges. Reads only judge names, leadership roles, and judicial division labels; excludes addresses, phones, and emails.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const ROLE_PREFIX_RE =
  /^((?:Chief|Presiding(?:\s+(?:Civil|Criminal|Specialty)\s+Division)?)\s+Judge)\s+(.+)$/iu;

/** Parses the Bernalillo County Metropolitan Court judges page into `DirectoryRow` entries. */
export function parseNmMetroJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  $('script, style, header, footer, nav').remove();
  const root =
    $('article.main-content').length > 0
      ? $('article.main-content').first()
      : $('article').length > 0
        ? $('article').last()
        : $('body');

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  root.find('h2, h3, h4').each((_, el) => {
    const raw = words(
      $(el)
        .text()
        .replace(/[\u200B-\u200D\uFEFF]/gu, ''),
    );
    if (!/\bJudge\b/iu.test(raw)) return;
    if (/^(?:Judges|Divisions)$/iu.test(raw)) return;
    if (isBlockedJudgeText(raw)) return;

    let role: string | null = null;
    let nameCandidate = raw;
    const roleMatch = ROLE_PREFIX_RE.exec(raw);
    if (roleMatch?.[1] && roleMatch[2]) {
      role = words(roleMatch[1]);
      nameCandidate = words(roleMatch[2]);
    } else {
      nameCandidate = words(raw.replace(/^Judge\s+/iu, ''));
    }

    const holder = parseJudgeName(nameCandidate);
    if (holder === null) {
      unread.push(raw);
      return;
    }

    const dedupKey = holder.full.toLowerCase();
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    // Check immediate card/container text for a clean "Judicial Division: <N>" label.
    const cardText = words($(el).parent().text());
    const divMatch = /Judicial\s+Division:\s*([A-Za-z0-9-]{1,12})\b/iu.exec(cardText);
    const seat = divMatch?.[1] ? `Division ${divMatch[1]}` : null;

    rows.push(
      directoryRow({
        directory: NM_METRO_JUDGES.key,
        unit: { state: 'NM', name: 'Bernalillo County', kind: 'county', county: null },
        officeTitle: 'Judge of the Bernalillo County Metropolitan Court',
        bodyName: 'Bernalillo County Metropolitan Court',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `Judge of the Bernalillo County Metropolitan Court${seat ? ` (${seat})` : ''}: ${holder.full}${role ? `, ${role}` : ''}`,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Fetches and parses the Bernalillo County Metropolitan Court judges directory. */
export async function readNmMetroJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? NM_METRO_JUDGES_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NM',
  });
  if (body.kind !== 'ok') {
    return readFailure(NM_METRO_JUDGES.key, body);
  }

  const parsed = parseNmMetroJudgesHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: NM_METRO_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: NM_METRO_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
