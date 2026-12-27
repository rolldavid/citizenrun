// Streamline districts use an article's header for its member name. Never keep a
// site header, a profile without both labels, or a card outside the board list.
import type { CheerioAPI } from 'cheerio';

const INVISIBLE = new RegExp('\\u00AD|\\u200B|\\u200C|\\u200D|\\u2060|\\uFEFF', 'g');
const clean = (value: string) => value.replace(INVISIBLE, '').trim().replace(/\s+/gu, ' ');
const OTHER = 'nav,aside,footer,[role=navigation],[aria-hidden=true],[hidden],template';
const BOARD = /^board (?:members|of directors)$/i;
const SPECIAL_BOARD_HEADING =
  /^(?:(?:current|meet\s+(?:the|your|our))\s+)?(?:board\s+(?:members|of\s+(?:directors|trustees|commissioners))|directors|trustees|commissioners):?$/i;
const SPECIAL_REJECT_HEADING =
  /\b(?:metropolitan\s+district|nos?\.\s*\d|former|past|previous|retired|staff|employees?|advisory|student|youth|foundation|associations?|executive\s+board|candidates?|archives?|(?:19|20)\d{2})\b/i;
const STREAMLINE_ROLE_LABEL =
  /^(?:position|title|office|role|seat|division|district|zone|ward|area):?$/i;
const STREAMLINE_TERM_LABEL = /^(?:term|term\s+expires?|expires?|expiration):?$/i;
const STREAMLINE_CONTACT_LABEL =
  /^(?:e-?mail|phone|tel(?:ephone)?|fax|address|contact|website):?$/i;

export type StreamlineSpecialCard = {
  readonly header: ReturnType<CheerioAPI>;
  readonly name: string;
  readonly position: string;
  readonly seat: string | null;
  readonly term: string | null;
  readonly positionLabel: string;
  readonly termLabel: string | null;
};

export function streamlineCards($: CheerioAPI) {
  const heading = $('h1');
  const district = clean(heading.text());
  if (
    heading.length !== 1 ||
    !/^.+ metropolitan district$/i.test(district) ||
    heading.closest(OTHER).length ||
    $('h2').filter((_, h) => BOARD.test(clean($(h).text()))).length !== 1
  )
    return null;

  const cards = [];
  let board = false;
  for (const node of $('h2, h3, h4, h5, h6, article > a.inner > header').toArray()) {
    const header = $(node);
    if (header.closest(OTHER).length) continue;
    if (header.is('article > a.inner > header > h3')) continue;
    if (!header.is('header')) {
      board = header.is('h2') && BOARD.test(clean(header.text()));
      continue;
    }
    if (
      !board ||
      header.parents('header').length ||
      header.children().length !== 1 ||
      header.children('h3').length !== 1 ||
      header.find(OTHER).length
    )
      continue;
    const teaser = header.next('p.teaser');
    if (teaser.length !== 1 || teaser.is(OTHER) || teaser.find(OTHER).length) continue;
    const labels = teaser.children('strong');
    if (clean(labels.eq(0).text()) !== 'Position:' || clean(labels.eq(1).text()) !== 'Term:')
      continue;
    // Read the two text nodes immediately after the labels. Later fields may be contacts.
    const position = labels.get(0)?.nextSibling;
    const term = labels.get(1)?.nextSibling;
    if (
      position?.nodeType !== 3 ||
      !('data' in position) ||
      term?.nodeType !== 3 ||
      !('data' in term) ||
      !$(position).next().is('br') ||
      !$(term).next().is('br')
    )
      continue;
    cards.push({
      header,
      name: clean(header.children('h3').text()),
      position: clean(position.data),
      term: clean(term.data),
    });
  }
  return { district, cards };
}

/**
 * Extracts Streamline board-of-directors cards on non-metropolitan special district pages
 * (water, fire, sanitation, healthcare, community services, recreation, conservation, utility).
 * Strictly excludes metropolitan districts and multi-district boards, and drops contact fields.
 */
export function streamlineSpecialDistrictCards($: CheerioAPI): {
  readonly cards: readonly StreamlineSpecialCard[];
} | null {
  const titleText = clean($('title').first().text());
  const h1Text = clean(
    $('h1')
      .filter((_, el) => $(el).closest(OTHER).length === 0)
      .first()
      .text(),
  );
  if (
    (titleText !== '' && SPECIAL_REJECT_HEADING.test(titleText)) ||
    (h1Text !== '' && SPECIAL_REJECT_HEADING.test(h1Text))
  ) {
    return null;
  }

  const boardHeadings = $('h1, h2').filter((_, h) => {
    const el = $(h);
    return el.closest(OTHER).length === 0 && SPECIAL_BOARD_HEADING.test(clean(el.text()));
  });
  if (boardHeadings.length === 0) return null;

  const cards: StreamlineSpecialCard[] = [];
  let inBoard = false;
  let boardIntroArticle: unknown = null;
  for (const node of $(
    'h1, h2, h3, h4, h5, h6, article > a.inner > header, article > header',
  ).toArray()) {
    const el = $(node);
    if (el.closest(OTHER).length > 0) continue;
    if (el.is('article > a.inner > header > h3, article > header > h3')) continue;
    if (!el.is('header')) {
      const headingText = clean(el.text());
      if (SPECIAL_REJECT_HEADING.test(headingText)) {
        inBoard = false;
        boardIntroArticle = null;
      } else if (el.is('h1, h2') && SPECIAL_BOARD_HEADING.test(headingText)) {
        inBoard = true;
        boardIntroArticle = el.closest('article').get(0) ?? null;
      } else if (el.is('h1, h2')) {
        const sameIntroArticle =
          inBoard &&
          boardIntroArticle !== null &&
          el.closest('article').get(0) === boardIntroArticle;
        if (!sameIntroArticle) {
          inBoard = false;
          boardIntroArticle = null;
        }
      }
      continue;
    }
    if (
      !inBoard ||
      el.parents('header').length > 0 ||
      el.children().length !== 1 ||
      el.children('h3').length !== 1 ||
      el.find(OTHER).length > 0
    ) {
      continue;
    }
    const teaser = el.next('p.teaser, div.teaser');
    if (teaser.length !== 1 || teaser.is(OTHER) || teaser.find(OTHER).length > 0) continue;
    const labels = teaser.children('strong').toArray();
    let position: string | null = null;
    let positionLabel: string | null = null;
    let seat: string | null = null;
    let term: string | null = null;
    let termLabel: string | null = null;
    for (const labelNode of labels) {
      const labelText = clean($(labelNode).text());
      if (STREAMLINE_CONTACT_LABEL.test(labelText)) break;
      const next = labelNode.nextSibling;
      if (next?.nodeType !== 3 || !('data' in next)) continue;
      const value = clean(next.data);
      if (value === '') continue;
      if (STREAMLINE_ROLE_LABEL.test(labelText)) {
        if (/^(?:seat|division|district|zone|ward|area):?$/i.test(labelText)) {
          seat ??= `${labelText.replace(/:$/, '')} ${value}`;
        } else if (/^position:?$/i.test(labelText)) {
          const posNum = /^(\d{1,2}[A-Z]?)(?:\s|$)/.exec(value);
          if (posNum?.[1] !== undefined) {
            seat ??= `Position ${posNum[1]}`;
          }
        }
        if (position === null) {
          position = value;
          positionLabel = labelText;
        }
      } else if (STREAMLINE_TERM_LABEL.test(labelText) && term === null) {
        term = value;
        termLabel = labelText;
      }
    }
    const name = clean(el.children('h3').text());
    if (name === '' || position === null || positionLabel === null) continue;
    cards.push({
      header: el,
      name,
      position,
      seat,
      term,
      positionLabel,
      termLabel,
    });
  }
  return cards.length >= 2 ? { cards } : null;
}
