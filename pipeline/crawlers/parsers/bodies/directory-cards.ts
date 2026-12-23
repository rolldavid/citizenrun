// General-purpose HTML directory parsers for common government CMS layouts:
// - Drupal Views tables (`td.views-field-title`) and card lists (`.views-row`, `.field--name-field-*`)
// - CMS member cards across CivicEngage, Granicus, OpenCities, GovAccess, Laserfiche, WordPress
//   (Gutenberg, Divi, Beaver Builder), and Bootstrap grids.
// Every emitted quote and term quote is grounded against the page text and strictly rejects PII
// (email, phone, fax, street address) and non-sitting or staff rows. Pure.
import type { CheerioAPI } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { isQuoteGrounded } from '../../../extract/grounding.ts';
import type { TextKeys } from '../../../extract/grounding.ts';
import { words } from '../../../sources/state-local-rosters/types.ts';
import type { HolderName } from '../../../sources/state-local-rosters/types.ts';
import { termFromText } from './terms.ts';
import type { WrittenTerm } from './terms.ts';

type Selection = ReturnType<CheerioAPI>;

export type ParsedCardFound = {
  readonly family: 'table' | 'council_roster';
  readonly nameText: string;
  readonly titleText: string | null;
  readonly seatText: string | null;
  readonly term: WrittenTerm | null;
  readonly memberPage: string | null;
  readonly quote: string;
  readonly termQuote: string | null;
};

export type DirectoryCardDeps = {
  readonly memberName: (
    raw: string,
  ) => { readonly name: HolderName; readonly titles: readonly string[] } | null;
  readonly roleOfTitle: (title: string | null, seat: string | null) => string | null;
  readonly seatLabelOf: (text: string | null) => string | null;
  readonly seatKey: (label: string) => string | null;
  readonly linesOf: ($: CheerioAPI, el: Selection) => string[];
  readonly oneLine: ($: CheerioAPI, el: Selection) => string;
  readonly mainContentRoot: ($: CheerioAPI) => Selection;
  readonly memberPageOf: (el: Selection, pageUrl: string) => string | null;
  readonly atLargeLabel: string;
};

const EXCLUDED_ANCESTORS =
  'nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"],del,s';

const NON_SITTING_OR_STAFF =
  /\b(?:clerk|staff|manager|administrator|attorney|counsel|solicitor|superintendent|(?:administrative|executive|office|staff|legal|board|council|committee|mayor'?s?)\s+assistant|assistant\s+to|assistant(?!\s+(?:secretary|treasurer|sec\.?|treas\.?)\b)|aide|coordinator|specialist|analyst|engineer|liaison|student|ex[- ]?officio|non-?voting|recording|executive\s+(?:director|secretary|assistant)|director\s+of|deputy\s+(?:clerk|director)|chief\s+(?:of\s+staff|executive|financial|operating|administrative)|accountant|auditor|bookkeeper|consultant|receptionist|inspector|planner|assessor|collector|emerit(?:us|a)|former|past|previous|retired|candidate|nominee|elect|interim|acting|vacan(?:t|cy)|open\s+seat|unfilled|resigned|deceased|alumni)\b/iu;

const REJECT_PAGE_OR_SECTION =
  /\b(?:youth|student|advisory|junior|shadow|planning|zoning|parks?|library|arts?|historic(?:al)?|ethics|appeals?|adjustment|housing|transit|airport|cemetery|redevelopment|authority|chamber|foundation|nonprofit|association|friends|alumni|booster|pta|pto|museum|staff|employees?|departments?|past|former|previous|retired|archives?|history|candidates?|elections?|nominees?|news|events?|calendar|meetings?|agendas?|minutes|contact)\b/iu;

const CONTACT_CLASS =
  /\b(?:email|e-mail|mail|phone|telephone|tel|fax|address|location|contact|social|twitter|facebook|linkedin|instagram|website)\b/i;

const CONTACT_LABEL =
  /^(?:e-?mail|phone|tel(?:ephone)?|fax|call|office\s+phone|cell|mobile|address|mailing\s+address|office\s+address|contact(?:\s+(?:us|me|office|info))?|send\s+(?:an?\s+)?e-?mail|website|bio|biography|profile|read\s+more|view\s+profile|learn\s+more)$/i;

const PARTY_LABEL =
  /^(?:party\s*:\s*)?(?:d|r|i|np|dem(?:ocrat(?:ic)?)?|rep(?:ublican)?|ind(?:ependent)?|non[- ]?partisan|unaffiliated|libertarian|green)$/i;

const DRUPAL_ROLE_CLASS =
  /views-field-field-(?:title|position|role|office|job|subtitle)|field--name-field-(?:title|position|role|office|job|subtitle)/i;
const DRUPAL_SEAT_CLASS =
  /views-field-field-(?:district|ward|seat|division|precinct|zone|area|jurisdiction|post|place|region)|field--name-field-(?:district|ward|seat|division|precinct|zone|area|jurisdiction|post|place|region)/i;
const DRUPAL_TERM_CLASS = /views-field-field-(?:term|expir)|field--name-field-(?:term|expir)/i;

const CMS_CARD_SELECTOR = [
  'article[class]',
  '.card',
  '.member-card',
  '.official-card',
  '.bio-card',
  '.profile-card',
  '.directory-card',
  '.staff-card',
  '.member',
  '.official',
  '.commissioner',
  '.council-member',
  '.councilmember',
  '.board-member',
  '.supervisor',
  '.trustee',
  '.alderman',
  '.bio',
  '.bio-item',
  '.official-item',
  '.member-item',
  '.et_pb_team_member',
  '.fl-module-callout',
  '.fl-col-content',
  '.oc-card',
  '.list-item-container',
  '.wp-block-column',
  '.wp-block-group',
  '.civicengage-card',
  '.govaccess-card',
  '.granicus-card',
].join(', ');

const CARD_NAME_SELECTOR = [
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  '.card-title',
  '.member-name',
  '.official-name',
  '.bio-name',
  '.et_pb_member_header',
  '.oc-card-title',
  '.views-field-title',
  '.field--name-title',
  '.name',
  'strong',
].join(', ');

const CARD_META_SELECTOR = [
  '.card-subtitle',
  '.member-title',
  '.member-role',
  '.official-title',
  '.official-role',
  '.position',
  '.role',
  '.title',
  '.district',
  '.ward',
  '.seat',
  '.division',
  '.precinct',
  '.term',
  '.et_pb_member_position',
  '.oc-card-subtitle',
  '.subtitle',
  '.meta',
  'p',
  'span',
  'div',
  'small',
].join(', ');

function hasContactAttr(el: Selection): boolean {
  const cls = el.attr('class') ?? '';
  const id = el.attr('id') ?? '';
  if (CONTACT_CLASS.test(cls) || CONTACT_CLASS.test(id)) {
    return true;
  }
  return (
    el.find('a[href^="mailto:"], a[href^="tel:"], a[href^="sms:"], a[href^="fax:"]').length > 0
  );
}

function isContactOrActionLine(text: string): boolean {
  const clean = words(text);
  return clean === '' || looksPersonal(clean) || CONTACT_LABEL.test(clean);
}

function lineIndex(lines: readonly string[], needle: string, from = 0): number {
  const want = words(needle);
  if (want === '') return -1;
  for (let i = from; i < lines.length; i += 1) {
    if ((lines[i] ?? '').includes(want)) return i;
  }
  return -1;
}

function cleanSpan(lines: readonly string[], from: number, to: number): string | null {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  if (lo < 0 || hi >= lines.length) return null;
  const part = lines.slice(lo, hi + 1);
  if (part.some((line) => looksPersonal(line))) return null;
  return part.join(' ');
}

function pageIsRejected($: CheerioAPI, root: Selection): boolean {
  const titleText = words($('title').text());
  if (
    titleText !== '' &&
    (REJECT_PAGE_OR_SECTION.test(titleText) || /\b(?:19|20)\d{2}\b/u.test(titleText))
  ) {
    return true;
  }
  const h1 = root
    .find('h1')
    .filter((_, h) => !$(h).closest(EXCLUDED_ANCESTORS).length)
    .first();
  if (h1.length > 0) {
    const h1Text = words(h1.text());
    if (REJECT_PAGE_OR_SECTION.test(h1Text) || /\b(?:19|20)\d{2}\b/u.test(h1Text)) {
      return true;
    }
  }
  return false;
}

/**
 * Strips inline party labels and extracts any inline term statement from parsed `memberName`
 * trailing pieces (`"Jane Doe | Seat B | Term Expires 2028"`).
 */
export function splitInlineMeta(
  titles: readonly string[],
  deps: Pick<DirectoryCardDeps, 'roleOfTitle' | 'seatLabelOf'>,
): { readonly titles: readonly string[]; readonly term: WrittenTerm | null } {
  const kept: string[] = [];
  let term: WrittenTerm | null = null;
  for (const raw of titles) {
    const clean = words(raw);
    if (clean === '' || looksPersonal(clean) || PARTY_LABEL.test(clean)) {
      continue;
    }
    const parsedTerm = termFromText(clean);
    if (parsedTerm !== null && deps.roleOfTitle(clean, deps.seatLabelOf(clean)) === null) {
      term ??= parsedTerm;
      continue;
    }
    kept.push(clean);
  }
  return { titles: kept, term };
}

function pickCleanLink(
  $: CheerioAPI,
  el: Selection,
  pageUrl: string,
  deps: DirectoryCardDeps,
): string | null {
  const links = el.is('a[href]') ? el : el.find('a[href]');
  for (const node of links.toArray()) {
    const a = $(node);
    const href = (a.attr('href') ?? '').trim();
    if (/^(?:mailto|tel|sms|javascript|fax):/i.test(href)) continue;
    const label = words(a.text());
    if (looksPersonal(label) || /^e-?mail\b/i.test(label)) continue;
    const resolved = deps.memberPageOf(a, pageUrl);
    if (resolved !== null) return resolved;
  }
  return null;
}

/**
 * Parses Drupal Views tables (`td.views-field-title`, optionally paired with sibling
 * `td.views-field-field-*` title/district/term cells) while strictly skipping contact columns.
 */
export function parseDrupalViewsTable(
  $: CheerioAPI,
  pageUrl: string,
  keys: TextKeys,
  deps: DirectoryCardDeps,
): ParsedCardFound[] {
  const root = deps.mainContentRoot($);
  if (pageIsRejected($, root)) return [];
  const out: ParsedCardFound[] = [];
  const seenNames = new Set<string>();
  const seenSeats = new Set<string>();

  root.find('table').each((_, tableNode) => {
    const table = $(tableNode);
    if (table.find('table').length > 0 || table.closest(EXCLUDED_ANCESTORS).length > 0) return;
    if (table.find('td.views-field-title, td.views-field-name').length === 0) return;

    const rows = table.find('tr').filter((__, tr) => $(tr).closest('table').is(table));
    rows.each((__, trNode) => {
      const tr = $(trNode);
      if (tr.closest(EXCLUDED_ANCESTORS).length > 0) return;
      const cellEls = tr
        .children('td, th')
        .filter((___, el) => !$(el).is('[aria-hidden="true"]'))
        .toArray()
        .map((el) => $(el));
      if (cellEls.length === 0) return;

      const titleIdx = cellEls.findIndex((cell) =>
        cell.is('td.views-field-title, td.views-field-name'),
      );
      if (titleIdx === -1) return;

      const cells = cellEls.map((el) => deps.oneLine($, el));
      const contactIndices = new Set<number>();
      cellEls.forEach((cell, idx) => {
        if (hasContactAttr(cell) || isContactOrActionLine(cells[idx] ?? '')) {
          if (idx !== titleIdx) contactIndices.add(idx);
        }
      });

      const rawTitleCell = cells[titleIdx] ?? '';
      if (
        rawTitleCell === '' ||
        looksPersonal(rawTitleCell) ||
        NON_SITTING_OR_STAFF.test(rawTitleCell)
      ) {
        return;
      }

      const roleIdx = cellEls.findIndex(
        (cell, idx) =>
          idx !== titleIdx &&
          !contactIndices.has(idx) &&
          DRUPAL_ROLE_CLASS.test(cell.attr('class') ?? '') &&
          (cells[idx] ?? '') !== '',
      );
      const seatIdx = cellEls.findIndex(
        (cell, idx) =>
          idx !== titleIdx &&
          !contactIndices.has(idx) &&
          DRUPAL_SEAT_CLASS.test(cell.attr('class') ?? '') &&
          (cells[idx] ?? '') !== '',
      );
      const termIdx = cellEls.findIndex(
        (cell, idx) =>
          idx !== titleIdx &&
          !contactIndices.has(idx) &&
          DRUPAL_TERM_CLASS.test(cell.attr('class') ?? '') &&
          (cells[idx] ?? '') !== '',
      );

      const canInclude = (idx: number): boolean => {
        if (idx < 0) return false;
        const lo = Math.min(titleIdx, idx);
        const hi = Math.max(titleIdx, idx);
        for (let i = lo; i <= hi; i += 1) {
          if (contactIndices.has(i)) return false;
        }
        return true;
      };

      const keptIndices = [titleIdx];
      const useRole = roleIdx !== -1 && canInclude(roleIdx);
      const useSeat = seatIdx !== -1 && canInclude(seatIdx);
      if (useRole) keptIndices.push(roleIdx);
      if (useSeat) keptIndices.push(seatIdx);
      const low = Math.min(...keptIndices);
      const high = Math.max(...keptIndices);
      const quote = cells.slice(low, high + 1).join(' | ');
      if (looksPersonal(quote) || !isQuoteGrounded(quote, keys)) return;

      const parsedName = deps.memberName(rawTitleCell);
      if (parsedName === null) return;
      const inlineMeta = splitInlineMeta(parsedName.titles, deps);
      const extraRole = useRole ? words(cells[roleIdx] ?? '') : null;
      const extraSeat = useSeat ? words(cells[seatIdx] ?? '') : null;
      const combinedTitles = [
        ...inlineMeta.titles,
        ...(extraRole && !PARTY_LABEL.test(extraRole) ? [extraRole] : []),
      ];
      if (combinedTitles.some((t) => NON_SITTING_OR_STAFF.test(t))) return;
      if (extraSeat !== null && NON_SITTING_OR_STAFF.test(extraSeat)) return;

      const titleJoined = combinedTitles.length > 0 ? combinedTitles.join(', ') : null;
      const seat = deps.seatLabelOf(extraSeat) ?? deps.seatLabelOf(titleJoined);
      if (deps.roleOfTitle(titleJoined, seat) === null) return;

      const nameKey = parsedName.name.full.toLowerCase();
      if (seenNames.has(nameKey)) return;
      const seatNorm = seat !== null && seat !== deps.atLargeLabel ? deps.seatKey(seat) : null;
      if (seatNorm !== null && seenSeats.has(seatNorm)) return;

      let term: WrittenTerm | null = inlineMeta.term;
      let termQuote: string | null = inlineMeta.term !== null ? quote : null;
      if (term === null && termIdx !== -1 && canInclude(termIdx)) {
        const parsedTerm = termFromText(cells[termIdx] ?? '');
        if (parsedTerm !== null) {
          const tLow = Math.min(low, termIdx);
          const tHigh = Math.max(high, termIdx);
          let clear = true;
          for (let i = tLow; i <= tHigh; i += 1) {
            if (contactIndices.has(i)) clear = false;
          }
          const candidate = clear
            ? cells.slice(tLow, tHigh + 1).join(' | ')
            : (cells[termIdx] ?? '');
          if (!looksPersonal(candidate) && isQuoteGrounded(candidate, keys)) {
            term = parsedTerm;
            termQuote = candidate;
          }
        }
      }

      const titleCellEl = cellEls[titleIdx];
      seenNames.add(nameKey);
      if (seatNorm !== null) seenSeats.add(seatNorm);
      out.push({
        family: 'table',
        nameText: rawTitleCell,
        titleText: extraRole,
        seatText: extraSeat,
        term,
        memberPage: titleCellEl === undefined ? null : pickCleanLink($, titleCellEl, pageUrl, deps),
        quote,
        termQuote,
      });
    });
  });

  return out;
}

function extractCardMember(
  $: CheerioAPI,
  card: Selection,
  pageUrl: string,
  keys: TextKeys,
  deps: DirectoryCardDeps,
  preferDrupalFields: boolean,
): ParsedCardFound | null {
  const lines = deps.linesOf($, card).map(words).filter(Boolean);
  if (lines.length === 0 || lines.length > 14) return null;

  // Identify the primary heading / name element inside the card.
  const nameSelector = preferDrupalFields
    ? '.views-field-title, .field--name-title, h2, h3, h4, h5, h6'
    : CARD_NAME_SELECTOR;
  const headingCandidates = card
    .find(nameSelector)
    .filter((_, el) => {
      const sel = $(el);
      if (sel.closest(EXCLUDED_ANCESTORS).length > 0 || hasContactAttr(sel)) return false;
      const text = deps.oneLine($, sel);
      return text !== '' && text.length <= 140 && !isContactOrActionLine(text);
    })
    .toArray();

  let primaryEl: Selection | null = null;
  let primaryText = '';
  for (const node of headingCandidates) {
    const sel = $(node);
    const text = deps.oneLine($, sel);
    if (deps.memberName(text) !== null || deps.roleOfTitle(text, deps.seatLabelOf(text)) !== null) {
      primaryEl = sel;
      primaryText = text;
      break;
    }
  }
  if (primaryEl === null) {
    const firstClean = lines.find((line) => !isContactOrActionLine(line)) ?? '';
    if (firstClean === '' || firstClean.length > 140) return null;
    primaryText = firstClean;
  }
  if (looksPersonal(primaryText) || NON_SITTING_OR_STAFF.test(primaryText)) return null;

  const primaryLineIdx = lineIndex(lines, primaryText);
  if (primaryLineIdx === -1) return null;

  // Collect clean candidate metadata lines from explicit CMS fields or adjacent card lines.
  const metaLines: { readonly text: string; readonly idx: number; readonly isSeat: boolean }[] = [];
  const seenMetaIdx = new Set<number>([primaryLineIdx]);

  if (preferDrupalFields) {
    card.find('[class*="views-field-field-"], [class*="field--name-field-"]').each((_, node) => {
      const sel = $(node);
      if (sel.closest(EXCLUDED_ANCESTORS).length > 0 || hasContactAttr(sel)) return;
      const cls = sel.attr('class') ?? '';
      const isRole = DRUPAL_ROLE_CLASS.test(cls);
      const isSeat = DRUPAL_SEAT_CLASS.test(cls);
      if (!isRole && !isSeat) return;
      const text = deps.oneLine($, sel);
      if (text === '' || isContactOrActionLine(text) || PARTY_LABEL.test(text)) return;
      const idx = lineIndex(lines, text);
      if (idx !== -1 && !seenMetaIdx.has(idx)) {
        seenMetaIdx.add(idx);
        metaLines.push({ text, idx, isSeat });
      }
    });
  } else {
    const primaryNode: unknown = primaryEl?.get(0) ?? null;
    card.find(CARD_META_SELECTOR).each((_, node) => {
      const sel = $(node);
      if (
        sel.closest(EXCLUDED_ANCESTORS).length > 0 ||
        hasContactAttr(sel) ||
        (primaryNode !== null &&
          (node === primaryNode ||
            sel
              .find('*')
              .toArray()
              .some((el) => (el as unknown) === primaryNode) ||
            sel
              .parents()
              .toArray()
              .some((el) => (el as unknown) === primaryNode)))
      ) {
        return;
      }
      // Leaf-like metadata elements only so wrappers don't merge contact blocks.
      if (sel.find('p,div,h2,h3,h4,h5,h6,ul,ol,table').length > 0) return;
      const text = deps.oneLine($, sel);
      if (
        text === '' ||
        text.length > 120 ||
        isContactOrActionLine(text) ||
        PARTY_LABEL.test(text)
      ) {
        return;
      }
      const idx = lineIndex(lines, text);
      if (idx !== -1 && !seenMetaIdx.has(idx)) {
        seenMetaIdx.add(idx);
        metaLines.push({ text, idx, isSeat: deps.seatLabelOf(text) !== null });
      }
    });
  }

  // Also allow immediate non-PII sibling lines after (or before) the primary line.
  for (const offset of [1, 2, -1]) {
    const idx = primaryLineIdx + offset;
    if (idx < 0 || idx >= lines.length || seenMetaIdx.has(idx)) continue;
    const text = lines[idx] ?? '';
    if (text === '' || text.length > 120 || isContactOrActionLine(text) || PARTY_LABEL.test(text)) {
      continue;
    }
    seenMetaIdx.add(idx);
    metaLines.push({ text, idx, isSeat: deps.seatLabelOf(text) !== null });
  }

  // Determine orientation: either primary holds the name (possibly with inline role/seat),
  // OR primary holds a seat/title and an adjacent meta line holds the person's name.
  let nameText = primaryText;
  let nameIdx = primaryLineIdx;
  let nameEl: Selection = primaryEl ?? card;
  let titleText: string | null = null;
  let seatText: string | null = null;
  const quoteIndices: number[] = [primaryLineIdx];

  const primaryParsed = deps.memberName(primaryText);
  if (primaryParsed !== null) {
    const inlineMeta = splitInlineMeta(primaryParsed.titles, deps);
    if (inlineMeta.titles.some((t) => NON_SITTING_OR_STAFF.test(t))) return null;
    for (const meta of metaLines.sort(
      (a, b) => Math.abs(a.idx - nameIdx) - Math.abs(b.idx - nameIdx),
    )) {
      if (NON_SITTING_OR_STAFF.test(meta.text)) {
        // Explicit staff/interim/former subtitle immediately disqualifies the card.
        if (Math.abs(meta.idx - nameIdx) <= 2) return null;
        continue;
      }
      if (
        termFromText(meta.text) !== null &&
        deps.roleOfTitle(meta.text, deps.seatLabelOf(meta.text)) === null
      ) {
        continue;
      }
      const metaSeat = deps.seatLabelOf(meta.text);
      const metaRole = deps.roleOfTitle(meta.text, metaSeat);
      if (metaRole === null) continue;
      const spanned = cleanSpan(
        lines,
        Math.min(...quoteIndices, meta.idx),
        Math.max(...quoteIndices, meta.idx),
      );
      if (spanned === null || spanned.length > 220) continue;
      if (metaSeat !== null && seatText === null && (meta.isSeat || titleText !== null)) {
        seatText = meta.text;
        quoteIndices.push(meta.idx);
      } else if (titleText === null) {
        titleText = meta.text;
        quoteIndices.push(meta.idx);
      } else if (metaSeat !== null && seatText === null) {
        seatText = meta.text;
        quoteIndices.push(meta.idx);
      }
    }
  } else {
    // Title-first card (`<h3>District 4</h3><p>Avery Quill</p>`).
    const primarySeat = deps.seatLabelOf(primaryText);
    if (deps.roleOfTitle(primaryText, primarySeat) === null) return null;
    const nameCandidate = metaLines.find(
      (meta) =>
        Math.abs(meta.idx - primaryLineIdx) <= 2 &&
        !NON_SITTING_OR_STAFF.test(meta.text) &&
        deps.memberName(meta.text) !== null &&
        cleanSpan(lines, primaryLineIdx, meta.idx) !== null,
    );
    if (nameCandidate === undefined) return null;
    nameText = nameCandidate.text;
    nameIdx = nameCandidate.idx;
    titleText = primaryText;
    seatText = primarySeat;
    quoteIndices.push(nameCandidate.idx);
    nameEl = card;
  }

  const finalNamed = deps.memberName(nameText);
  if (finalNamed === null) return null;
  const finalInline = splitInlineMeta(finalNamed.titles, deps);
  if (finalInline.titles.some((t) => NON_SITTING_OR_STAFF.test(t))) return null;

  const combinedTitleParts = [...finalInline.titles, ...(titleText !== null ? [titleText] : [])];
  const combinedTitle = combinedTitleParts.length > 0 ? combinedTitleParts.join(', ') : null;
  const resolvedSeat = deps.seatLabelOf(seatText) ?? deps.seatLabelOf(combinedTitle);
  if (deps.roleOfTitle(combinedTitle, resolvedSeat) === null) return null;

  const quote = cleanSpan(lines, Math.min(...quoteIndices), Math.max(...quoteIndices));
  if (quote === null || quote === '' || quote.length > 240 || !isQuoteGrounded(quote, keys)) {
    return null;
  }

  let term: WrittenTerm | null = finalInline.term;
  let termQuote: string | null = finalInline.term !== null ? quote : null;
  if (term === null) {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      if (looksPersonal(line)) continue;
      const parsedTerm = termFromText(line);
      if (parsedTerm === null) continue;
      const candidateQuote = cleanSpan(lines, nameIdx, i) ?? line;
      if (
        candidateQuote.length <= 260 &&
        !looksPersonal(candidateQuote) &&
        isQuoteGrounded(candidateQuote, keys)
      ) {
        term = parsedTerm;
        termQuote = candidateQuote;
        break;
      }
    }
  }

  return {
    family: 'council_roster',
    nameText,
    titleText,
    seatText,
    term,
    memberPage: pickCleanLink($, nameEl, pageUrl, deps) ?? pickCleanLink($, card, pageUrl, deps),
    quote,
    termQuote,
  };
}

function collectValidatedCards(
  $: CheerioAPI,
  root: Selection,
  selector: string,
  pageUrl: string,
  keys: TextKeys,
  deps: DirectoryCardDeps,
  preferDrupalFields: boolean,
): ParsedCardFound[] {
  const candidates = root.find(selector).toArray();
  if (candidates.length < 2) return [];

  const out: ParsedCardFound[] = [];
  const seenNames = new Set<string>();
  const seenSeats = new Set<string>();
  let rejectedSection = false;
  let rejectedLevel = 0;

  // Walk headings and candidate cards in document order so cards under excluded/past sections are skipped.
  const candidateSet = new Set<unknown>(candidates);
  for (const node of root.find(`h1, h2, h3, h4, ${selector}`).toArray()) {
    const el = $(node);
    if (el.closest(EXCLUDED_ANCESTORS).length > 0) continue;
    const tag = node.tagName.toLowerCase();
    if (/^h[1-4]$/.test(tag) && !candidateSet.has(node)) {
      // Only treat section headings OUTSIDE cards as section boundaries.
      if (el.parents(selector).length > 0) continue;
      const level = Number(tag.slice(1));
      const hText = words(el.text());
      if (rejectedSection && level <= rejectedLevel) {
        rejectedSection = false;
        rejectedLevel = 0;
      }
      if (REJECT_PAGE_OR_SECTION.test(hText) || /\b(?:19|20)\d{2}\b/u.test(hText)) {
        rejectedSection = true;
        rejectedLevel = level;
      }
      continue;
    }
    if (!candidateSet.has(node) || rejectedSection) continue;
    // Leaf cards only: skip outer containers that hold nested member cards or tables.
    const hasNestedCard = el
      .find(selector)
      .toArray()
      .some((desc) => $(desc).find(CARD_NAME_SELECTOR).length > 0 || $(desc).is('article'));
    if (hasNestedCard || el.find('table').length > 0) continue;

    const found = extractCardMember($, el, pageUrl, keys, deps, preferDrupalFields);
    if (found === null) continue;

    const named = deps.memberName(found.nameText);
    if (named === null) continue;
    const key = named.name.full.toLowerCase();
    if (seenNames.has(key)) continue;

    const inlineMeta = splitInlineMeta(named.titles, deps);
    const combined = [...inlineMeta.titles, ...(found.titleText ? [found.titleText] : [])].join(
      ', ',
    );
    const seat = deps.seatLabelOf(found.seatText) ?? deps.seatLabelOf(combined);
    const seatNorm = seat !== null && seat !== deps.atLargeLabel ? deps.seatKey(seat) : null;
    if (seatNorm !== null && seenSeats.has(seatNorm)) {
      // Duplicate numbered/lettered seat in the same card list is ambiguous (e.g. candidates or archive): fail closed.
      return [];
    }

    seenNames.add(key);
    if (seatNorm !== null) seenSeats.add(seatNorm);
    out.push(found);
  }

  return out.length >= 2 ? out : [];
}

/** Parses Drupal Views card lists (`.views-row`). */
export function parseDrupalViewsCards(
  $: CheerioAPI,
  pageUrl: string,
  keys: TextKeys,
  deps: DirectoryCardDeps,
): ParsedCardFound[] {
  const root = deps.mainContentRoot($);
  if (pageIsRejected($, root)) return [];
  return collectValidatedCards($, root, '.views-row', pageUrl, keys, deps, true);
}

/**
 * Parses repeated CMS member cards (CivicEngage, Granicus, OpenCities, GovAccess, Laserfiche,
 * WordPress Gutenberg/Divi/Beaver Builder, Bootstrap) pairing a heading/name with a role/seat.
 */
export function parseCmsDirectoryCards(
  $: CheerioAPI,
  pageUrl: string,
  keys: TextKeys,
  deps: DirectoryCardDeps,
): ParsedCardFound[] {
  const root = deps.mainContentRoot($);
  if (pageIsRejected($, root)) return [];
  return collectValidatedCards($, root, CMS_CARD_SELECTOR, pageUrl, keys, deps, false);
}
