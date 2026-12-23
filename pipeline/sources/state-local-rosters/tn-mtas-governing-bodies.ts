// Tennessee Municipal Governing Bodies (City Councils, Boards of Aldermen, and Boards
// of Commissioners) from the University of Tennessee Municipal Technical Advisory Service
// (MTAS) directory (`https://www.mtas.tennessee.edu/governing_body`).
//
// Reads only card-front names and positions (`.card-profile__name`, `.card-profile__position`)
// across paginated views, skipping plain Mayor cards (handled by `tn-mtas-mayors`) and
// ignoring modal `<dialog>` contact details. Every emitted row passes `cleanRows`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { TN_MTAS_ORIGIN, nextMtasPageUrl } from './tn-mtas-mayors.ts';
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

export const TN_MTAS_GOVERNING_BODIES_URL = `${TN_MTAS_ORIGIN}/governing_body`;

export const TN_MTAS_GOVERNING_BODIES: DirectorySource = {
  key: 'tn-mtas-governing-bodies',
  state: 'TN',
  name: 'Tennessee MTAS Municipal Governing Bodies Directory',
  publisher: 'University of Tennessee Municipal Technical Advisory Service',
  url: TN_MTAS_GOVERNING_BODIES_URL,
  hosts: ['www.mtas.tennessee.edu'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.mtas.tennessee.edu/disclaimer',
    sentence:
      'State university public service directory; the disclaimer and privacy statement state no restriction on automated reading or reuse of public municipal listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'role', 'holder', 'selection'],
  notes:
    'Sitting elected Tennessee municipal councilmembers, aldermen, vice mayors, and commissioners from UT MTAS; plain mayors are handled by tn-mtas-mayors and modal contact details are never parsed.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PAGES = 30;

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|elect|none|n\/a|unknown|recorder|manager|administrator|clerk|attorney|treasurer|director)\b/iu;

const HONORIFIC_PREFIX =
  /^(?:Hon\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Alderman|Council(?:member|man|woman)|Commissioner)\s+/iu;

type ClassifiedRole = {
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
  readonly role: string | null;
};

/** Classifies a Tennessee municipal governing-body position string; returns null for plain Mayor or non-legislative roles. */
export function classifyTnMtasBodyRole(rawRole: string): ClassifiedRole | null {
  const role = words(rawRole);
  if (role === '' || NON_INCUMBENT.test(role)) return null;
  // Plain Mayor is covered by tn-mtas-mayors to avoid duplication.
  if (/^(?:City\s+|Town\s+|Metro\s+)?Mayor$/iu.test(role)) return null;

  const seatMatch = /\b(District\s+\d+|Ward\s+\d+|Position\s+\d+|Seat\s+\d+|At[-\s]Large)\b/iu.exec(
    role,
  );
  const seat = seatMatch?.[1]
    ? words(seatMatch[1]).replace(/\bat[-\s]large\b/iu, 'At-Large')
    : null;

  if (/\bVice\s+Mayor\b/iu.test(role) || /\bMayor\s+Pro[-\s]?Tem\b/iu.test(role)) {
    const bodyName = /\bAlderm/iu.test(role)
      ? 'Board of Aldermen'
      : /\bCommission/iu.test(role)
        ? 'Board of Commissioners'
        : 'City Council';
    const leaderRole = /\bMayor\s+Pro[-\s]?Tem\b/iu.test(role) ? 'Mayor Pro Tem' : 'Vice Mayor';
    return { officeTitle: bodyName, bodyName, seat, role: leaderRole };
  }
  if (/\bAlderm(?:an|en|woman|person)\b/iu.test(role)) {
    return { officeTitle: 'Board of Aldermen', bodyName: 'Board of Aldermen', seat, role: null };
  }
  if (/\bCouncil(?:member|man|woman|person|\s+member|\s+rep(?:resentative)?)\b/iu.test(role)) {
    return { officeTitle: 'City Council', bodyName: 'City Council', seat, role: null };
  }
  if (/\bCommissioner\b/iu.test(role)) {
    return {
      officeTitle: 'Board of Commissioners',
      bodyName: 'Board of Commissioners',
      seat,
      role: null,
    };
  }
  if (/\bBoard\s+Member\b/iu.test(role)) {
    return { officeTitle: 'Board of Aldermen', bodyName: 'Board of Aldermen', seat, role: null };
  }
  return null;
}

/** Parses one paginated MTAS Governing Body HTML view into `DirectoryRow` entries. */
export function parseTnMtasGoverningBodyPage(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
  readonly nextUrl: string | null;
} | null {
  const $ = load(html);
  const sections = $('div.aggregate__items.official-items');
  if (sections.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  sections.each((_, section) => {
    const cityHeading = words($(section).children('h2').first().text());
    if (cityHeading === '') return;

    $(section)
      .find('.card-profile')
      .each((__, card) => {
        const nameRaw = words($(card).find('.card-profile__name').first().text());
        const posRaw = words($(card).find('.card-profile__position').first().text());
        if (nameRaw === '' || posRaw === '') {
          unread += 1;
          return;
        }

        const rolePart = words(posRaw.split(',')[0] ?? '');
        const classified = classifyTnMtasBodyRole(rolePart);
        if (classified === null) return;

        const stripped = words(nameRaw.replace(HONORIFIC_PREFIX, ''));
        if (stripped === '' || NON_INCUMBENT.test(stripped)) {
          unread += 1;
          return;
        }

        const holder = holderName(stripped);
        if (
          holder === null ||
          holder.first === null ||
          holder.last === null ||
          hasUnsafeComma(stripped, holder)
        ) {
          unread += 1;
          return;
        }

        rawRows.push(
          directoryRow({
            directory: TN_MTAS_GOVERNING_BODIES.key,
            unit: { state: 'TN', name: cityHeading, kind: 'municipality', county: null },
            officeTitle: classified.officeTitle,
            bodyName: classified.bodyName,
            seat: classified.seat,
            role: classified.role,
            holder,
            selection: 'elected',
            sourceUrl: opts.sourceUrl,
            quote: `${cityHeading} | ${posRaw} | ${holder.full}`,
            readOn: opts.readOn,
          }),
        );
      });
  });

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unread,
    nextUrl: nextMtasPageUrl(html, opts.sourceUrl),
  };
}

/** Fetches and parses all pages of sitting Tennessee municipal governing body members from UT MTAS. */
export async function readTnMtasGoverningBodies(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TN_MTAS_GOVERNING_BODIES.key;
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const visited = new Set<string>();
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;
  let nextUrl: string | null = TN_MTAS_GOVERNING_BODIES_URL;

  for (let page = 0; page < MAX_PAGES && nextUrl !== null; page += 1) {
    if (visited.has(nextUrl)) break;
    visited.add(nextUrl);

    const file = await fetchBody(ctx, nextUrl, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'TN',
    });
    if (file.kind !== 'ok') {
      if (documents === 0) return readFailure(directory, file);
      break;
    }

    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseTnMtasGoverningBodyPage(html, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      if (documents === 1) return { kind: 'format', directory, url: file.finalUrl };
      break;
    }

    droppedContact += parsed.droppedContact;
    unread += parsed.unread;
    for (const row of parsed.rows) {
      const key = `${row.unit.name.toLowerCase()}|${(row.holder?.full ?? '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
    nextUrl = parsed.nextUrl;
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: TN_MTAS_GOVERNING_BODIES_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
