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
  readonly joinSplitNameBoxes: (firstRaw: string, lastRaw: string) => string | null;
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
  /\b(?:clerk|staff|manager|administrator|attorney|counsel|solicitor|superintendent|(?:administrative|executive|office|staff|legal|board|council|committee|mayor'?s?)\s+assistant|assistant\s+to|assistant(?!\s+(?:secretary|treasurer|sec\.?|treas\.?)\b)|aide|coordinator|specialist|analyst|engineer|liaison|student|ex[- ]?officio|non-?voting|recording|executive\s+(?:director|secretary|assistant)|director\s+of(?!\s+(?:(?:the\s+)?board\b|(?:district|dist\.?|division|div\.?|ward|precinct|pct\.?|zone|area|seat|sub-?district|region)\b))|deputy\s+(?:clerk|director)|chief\s+(?:of\s+staff|executive|financial|operating|administrative)|accountant|auditor|bookkeeper|consultant|receptionist|inspector|planner|assessor|collector|emerit(?:us|a)|former|past|previous|retired|candidate|nominee|elect|interim|acting|vacan(?:t|cy)|open\s+seat|unfilled|resigned|deceased|alumni|zba|bor\s+(?:member|chair|alternate)|pc\s+board)\b/iu;

const REJECT_PAGE_OR_SECTION =
  /\b(?:youth|student|advisory|junior|shadow|planning|zoning|historic(?:al)?|ethics|appeals?|adjustment|redevelopment|chamber|foundation|nonprofit|association|friends|alumni|booster|pta|pto|museum|board\s+of\s+review|employees?|past|former|previous|retired|archives?|history|candidates?|elections?|nominees?|news|events?|calendar|agendas?|minutes)\b|\b(?:parks?(?:\s+(?:and|&)\s+recreation)?|library|arts?|housing|transit|airport|cemetery)\s+(?:advisory\s+)?(?:board|commission|committee|council|department|authority)\b/iu;

const REJECT_NON_GOVERNING_PAGE = /\b(?:staff|departments?|meetings?|contact)\b/iu;

const GOVERNING_TITLE_SIGNAL =
  /\b(?:(?:city|town|village|borough|township|county|common|municipal|metro(?:politan)?|parish)\s+(?:council|commission|board|legislature)|board\s+of\s+(?:commissioners|supervisors|trustees|directors|education|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|legislators|freeholders)|county\s+(?:commissioners|supervisors)|school\s+(?:board|committee)|select\s?board|township\s+committee|commissioners'?\s+court|fiscal\s+court|police\s+jury|borough\s+assembly|elected\s+officials|mayor\s*(?:&|and|\/)\s*council|council\s*members?|alder(?:m[ae]n|persons?)|directors|trustees)\b/iu;

const CONTACT_CLASS =
  /\b(?:email|e-mail|mail|phone|telephone|tel|fax|address|location|contact|social|twitter|facebook|linkedin|instagram|website)\b/i;

const CONTACT_LABEL =
  /^(?:e-?mail|phone|tel(?:ephone)?|fax|call|office\s+phone|cell|mobile|address|mailing\s+address|office\s+address|contact(?:\s+(?:us|me|office|info|(?:&|and)\s+bio(?:graphy)?))?|send\s+(?:an?\s+)?e-?mail|website|bio|biography|profile|read\s+more|view\s+profile|learn\s+more)$/i;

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
  '.person-card',
  '.board-card',
  '.council-card',
  '.commissioner-card',
  '.trustee-card',
  '.director-card',
  '.elected-official',
  '.member',
  '.official',
  '.commissioner',
  '.council-member',
  '.councilmember',
  '.board-member',
  '.supervisor',
  '.trustee',
  '.alderman',
  '.team-member',
  '.bio',
  '.bio-item',
  '.bioItem',
  '.official-item',
  '.official-entry',
  '.member-item',
  '.profile-item',
  '.people-item',
  '.directory-item',
  '.directoryItem',
  '.directory-entry',
  '.staff-item',
  '.staffItem',
  '.widgetItem',
  '.member-box',
  '.staff-box',
  '.bio-box',
  '.board-box',
  '.et_pb_team_member',
  '.et_pb_blurb',
  '.et_pb_toggle',
  '.elementor-column',
  '.e-con',
  '.elementor-widget-image-box',
  '.elementor-widget-icon-box',
  '.elementor-team-member',
  '.elementor-accordion-item',
  '.fl-module-callout',
  '.fl-col-content',
  '.fusion-person',
  '.tmm_member',
  '.oc-card',
  '.oc-list-item',
  '.list-item-container',
  '.list-item',
  '.bio-listing-item',
  '.wp-block-column',
  '.wp-block-group',
  '.wp-block-media-text',
  '.civicengage-card',
  '.cp-card',
  '.cp-staff-item',
  '.cp-directory-item',
  '.fr-view',
  '.rz-card',
  '.rz_card',
  'a.qlink',
  '.fusion-column-wrapper',
  '.staff-card__header',
  '[class*="profile-card"]',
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
  '.person-name',
  '.staff-name',
  '.staff-card__name',
  '[class*="__name"]',
  '.directory-name',
  '.widgetTitle',
  '.qlink-title',
  '.fusion-title-heading',
  '.et_pb_member_header',
  '.et_pb_module_header',
  '.et_pb_toggle_title',
  '.elementor-image-box-title',
  '.elementor-icon-box-title',
  '.elementor-tab-title',
  '.tmm_names',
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
  '.person-title',
  '.staff-title',
  '.staff-card__position',
  '[class*="__title"]',
  '[class*="__position"]',
  '.rz-business-desc',
  '.job-title',
  '.position',
  '.role',
  '.title',
  '.district',
  '.ward',
  '.seat',
  '.division',
  '.precinct',
  '.term',
  '.field',
  '.widgetDesc',
  '.et_pb_member_position',
  '.et_pb_blurb_description',
  '.et_pb_toggle_content',
  '.elementor-image-box-description',
  '.elementor-icon-box-description',
  '.elementor-tab-content',
  '.tmm_job',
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

function headingIsRejected(text: string): boolean {
  if (text === '') return false;
  if (REJECT_PAGE_OR_SECTION.test(text) || /\b(?:19|20)\d{2}\b/u.test(text)) {
    return true;
  }
  return REJECT_NON_GOVERNING_PAGE.test(text) && !GOVERNING_TITLE_SIGNAL.test(text);
}

function pageIsRejected($: CheerioAPI, root: Selection): boolean {
  const titleText = words($('title').text());
  if (headingIsRejected(titleText)) {
    return true;
  }
  const h1 = root
    .find('h1')
    .filter((_, h) => !$(h).closest(EXCLUDED_ANCESTORS).length)
    .first();
  if (h1.length > 0) {
    const h1Text = words(h1.text());
    if (headingIsRejected(h1Text)) {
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

      let nameCellText = rawTitleCell;
      let extraNameIdx = -1;
      if (
        deps.memberName(nameCellText) === null &&
        titleIdx + 1 < cells.length &&
        !contactIndices.has(titleIdx + 1)
      ) {
        const joined = deps.joinSplitNameBoxes(rawTitleCell, cells[titleIdx + 1] ?? '');
        if (joined !== null) {
          nameCellText = joined;
          extraNameIdx = titleIdx + 1;
        }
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
      if (extraNameIdx !== -1) keptIndices.push(extraNameIdx);
      const useRole = roleIdx !== -1 && roleIdx !== extraNameIdx && canInclude(roleIdx);
      const useSeat = seatIdx !== -1 && seatIdx !== extraNameIdx && canInclude(seatIdx);
      if (useRole) keptIndices.push(roleIdx);
      if (useSeat) keptIndices.push(seatIdx);
      const low = Math.min(...keptIndices);
      const high = Math.max(...keptIndices);
      const quote = cells.slice(low, high + 1).join(' | ');
      if (looksPersonal(quote) || !isQuoteGrounded(quote, keys)) return;

      const parsedName = deps.memberName(nameCellText);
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
        nameText: nameCellText,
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
  let splitLastIdx = -1;
  for (const node of headingCandidates) {
    const sel = $(node);
    const text = deps.oneLine($, sel);
    if (deps.memberName(text) !== null || deps.roleOfTitle(text, deps.seatLabelOf(text)) !== null) {
      primaryEl = sel;
      primaryText = text;
      break;
    }
    const idx = lineIndex(lines, text);
    if (idx !== -1 && idx + 1 < lines.length) {
      const joined = deps.joinSplitNameBoxes(text, lines[idx + 1] ?? '');
      if (joined !== null) {
        primaryEl = sel;
        primaryText = joined;
        splitLastIdx = idx + 1;
        break;
      }
    }
  }
  if (primaryEl === null) {
    const firstIdx = lines.findIndex((line) => !isContactOrActionLine(line));
    const firstClean = firstIdx === -1 ? '' : (lines[firstIdx] ?? '');
    if (firstClean === '' || firstClean.length > 140) return null;
    const joined =
      firstIdx + 1 < lines.length
        ? deps.joinSplitNameBoxes(firstClean, lines[firstIdx + 1] ?? '')
        : null;
    if (joined !== null) {
      primaryText = joined;
      splitLastIdx = firstIdx + 1;
    } else {
      primaryText = firstClean;
    }
  }
  if (looksPersonal(primaryText) || NON_SITTING_OR_STAFF.test(primaryText)) return null;

  const primaryLineIdx = splitLastIdx !== -1 ? splitLastIdx - 1 : lineIndex(lines, primaryText);
  if (primaryLineIdx === -1) return null;

  // Collect clean candidate metadata lines from explicit CMS fields or adjacent card lines.
  const metaLines: { readonly text: string; readonly idx: number; readonly isSeat: boolean }[] = [];
  const seenMetaIdx = new Set<number>(
    splitLastIdx !== -1 ? [primaryLineIdx, splitLastIdx] : [primaryLineIdx],
  );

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
  for (const offset of [1, 2, 3, -1]) {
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
  const quoteIndices: number[] =
    splitLastIdx !== -1 ? [primaryLineIdx, splitLastIdx] : [primaryLineIdx];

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
        titleText = meta.text
          .replace(/\s*[|•·]\s*[^|•·]+$/u, (tail) => (termFromText(tail) !== null ? '' : tail))
          .trim();
        quoteIndices.push(meta.idx);
      } else if (metaSeat !== null && seatText === null) {
        seatText = meta.text;
        quoteIndices.push(meta.idx);
      }
    }
  } else {
    // Title-first card (`<h3>District 4</h3><p>Avery Quill</p>` or split first/last boxes
    // `<h3>District 4</h3><div>Jordan K.</div><div>Vance</div>`).
    const primarySeat = deps.seatLabelOf(primaryText);
    if (deps.roleOfTitle(primaryText, primarySeat) === null) return null;
    let nameCandidate:
      { readonly text: string; readonly idx: number; readonly endIdx: number } | undefined;
    for (const meta of metaLines) {
      if (Math.abs(meta.idx - primaryLineIdx) > 2 || NON_SITTING_OR_STAFF.test(meta.text)) {
        continue;
      }
      if (
        meta.idx + 1 < lines.length &&
        meta.idx + 1 !== primaryLineIdx &&
        cleanSpan(
          lines,
          Math.min(primaryLineIdx, meta.idx),
          Math.max(primaryLineIdx, meta.idx + 1),
        ) !== null
      ) {
        const joined = deps.joinSplitNameBoxes(meta.text, lines[meta.idx + 1] ?? '');
        if (joined !== null) {
          nameCandidate = { text: joined, idx: meta.idx, endIdx: meta.idx + 1 };
          break;
        }
      }
      if (
        deps.memberName(meta.text) !== null &&
        cleanSpan(lines, primaryLineIdx, meta.idx) !== null
      ) {
        nameCandidate = { text: meta.text, idx: meta.idx, endIdx: meta.idx };
        break;
      }
    }
    if (nameCandidate === undefined) return null;
    nameText = nameCandidate.text;
    nameIdx = nameCandidate.idx;
    titleText = primaryText;
    seatText = primarySeat;
    quoteIndices.push(nameCandidate.idx);
    if (nameCandidate.endIdx !== nameCandidate.idx) {
      quoteIndices.push(nameCandidate.endIdx);
    }
    if (seatText === null) {
      const extraSeat = metaLines.find(
        (meta) =>
          meta.idx !== nameCandidate.idx &&
          meta.idx !== nameCandidate.endIdx &&
          Math.abs(meta.idx - nameCandidate.endIdx) <= 2 &&
          !NON_SITTING_OR_STAFF.test(meta.text) &&
          deps.seatLabelOf(meta.text) !== null &&
          cleanSpan(
            lines,
            Math.min(...quoteIndices, meta.idx),
            Math.max(...quoteIndices, meta.idx),
          ) !== null,
      );
      if (extraSeat !== undefined) {
        seatText = extraSeat.text;
        quoteIndices.push(extraSeat.idx);
      }
    }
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
      if (headingIsRejected(hText)) {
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

/** Parses Revize Business Directory cards (containers holding `.rz-business-desc`). */
function parseRevizeBusinessDirectoryCards(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
  deps: DirectoryCardDeps,
): ParsedCardFound[] {
  const descs = root.find('.rz-business-desc').toArray();
  if (descs.length < 2) return [];
  const out: ParsedCardFound[] = [];
  const seenNames = new Set<string>();
  const seenSeats = new Set<string>();
  const seenCards = new Set<unknown>();
  for (const descNode of descs) {
    const desc = $(descNode);
    if (desc.closest(EXCLUDED_ANCESTORS).length > 0) continue;
    const card = desc.parent();
    const rawCard = card.get(0);
    if (rawCard === undefined || seenCards.has(rawCard) || card.find('table').length > 0) continue;
    seenCards.add(rawCard);
    const found = extractCardMember($, card, pageUrl, keys, deps, false);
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
      return [];
    }
    seenNames.add(key);
    if (seatNorm !== null) seenSeats.add(seatNorm);
    out.push(found);
  }
  return out.length >= 2 ? out : [];
}

/**
 * Parses repeated CMS member cards (CivicEngage, Granicus, OpenCities, GovAccess, Laserfiche,
 * Revize, WordPress Gutenberg/Divi/Beaver Builder/Avada/Bricks, Bootstrap) pairing a heading/name
 * with a role/seat.
 */
export function parseCmsDirectoryCards(
  $: CheerioAPI,
  pageUrl: string,
  keys: TextKeys,
  deps: DirectoryCardDeps,
): ParsedCardFound[] {
  const root = deps.mainContentRoot($);
  if (pageIsRejected($, root)) return [];
  const revizeBiz = parseRevizeBusinessDirectoryCards($, root, pageUrl, keys, deps);
  if (revizeBiz.length >= 2) return revizeBiz;
  return collectValidatedCards($, root, CMS_CARD_SELECTOR, pageUrl, keys, deps, false);
}
