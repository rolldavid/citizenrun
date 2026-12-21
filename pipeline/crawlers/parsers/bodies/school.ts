// Complete current lists on a verified school board page. Every name belongs
// to one contiguous district roster, with no borrowing titles or dates.
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { isQuoteGrounded, type TextKeys } from '../../../extract/grounding.ts';
import { holderName } from '../../../sources/state-local-rosters/types.ts';
import type { BodyMember } from './members.ts';
import { termFromText, WRITTEN_DATE, writtenDate } from './terms.ts';

const heading =
  /^(?:(?:current|20\d\d|meet (?:the|your|our)) )?(?:school board(?: of directors)?|board of (?:education|school directors|school trustees|trustees|directors)|governing board|school committee|boe|board members|school board (?:trustees|directors)|board (?:trustees|directors)|(?:school board|board of (?:education|school directors|school trustees|trustees|directors)|governing board|school committee|boe) members):?$/i;
const status =
  /\b(?:foundation|parent teacher|pta|pto|athletic\w*|booster\w*|alumni|student|(?<!school )committee\w*|subcommittee\w*|campaign|appointed|advisory|histor\w*|minutes|archiv\w*|emeritus|election results?|officers?[- ]elect|elect|former|previous|past|proposed|retiring|nominees?|candidate\w*|resign\w*|retired|vacan\w*|open seat|interim|deceased|unfilled|honorary|student (?:board |school board )?(?:members?|representative)|ex[- ]?officio|non[- ]?voting|division [0-9]|trustee area|electoral area|region \w+|ward \w+|precinct \w+|zone \w+|seat \w+|district [0-9]\s*[:–-])\b/i;
const rejected =
  /\b(?:board|council|commission|directory|government|office|class|meeting\w*|staff|athletic\w*|transportation|services|director|president|secretary|chair\w*|superintendent|leadership|legal|administrat\w*|about|us|student|member\w*|districts?|school\w*|program\w*|education|trustee|contact|academy|parent|high|committee|agenda\w*|public|current|term|years?|position|applications?|communications?|polic\w*|report|profile|finance|facilities|treasurer|counsel|principal|vice|bio|minutes|support|candidates?|employees?|calendar|elected|appointed|representative|resources|executive|library|information|website|welcome|community|links?|department|page|county|area|regional|township|events?|action|notice|clerk|union|center|financial|email|phone|address|read|more|click|here|all|officer\w*|zone|region|seat|division|assistant|interested|learning|governance|acting|newly|open|vacancy|trustees|schoolhouse|roster|vacancies)\b/i;
const role =
  '(?:(?:school board|governing board|school committee|board(?: of (?:education|trustees|directors))?|boe) )?(?:(?:vice[ -])?(?:president|chair(?:man|woman|person)?)|member|director|trustee|secretary|treasurer)|school (?:trustee|director)';
const position = new RegExp('^(?:' + role + ')$', 'i');
const suffix = new RegExp('^(.+?)(?:, | [–—-] | )(' + role + ')$', 'i');
const parenthetical = new RegExp('^(.+?) \\((' + role + ')\\)$', 'i');
const prefix = new RegExp('^(' + role + ')(?:: | [–—-] | )(.+)$', 'i');
const expiry = new RegExp(
  '^(?:(?:current )?term (?:expires?|expiration(?: date)?|ends?|ending)|expires):? ' +
    WRITTEN_DATE +
    '$',
  'i',
);
const tableHeader =
  /^(?:(?:school |governing )?board members?|school committee members?|trustees?|directors?) \| (?:current )?term (?:expires?|ends?|expiration)$/i;
const HONORIFIC = /^(?:Mr|Mrs|Ms|Mx|Dr|Rev|Hon|Prof)\.? /u;
const end =
  /^(?:(?:school )?board (?:of education )?(?:meetings?|policies|agendas?|minutes|contact|documents?|resources|committees?|calendar|goals|schedule|information|members? contact|packets|links|news)|contact|meetings?|minutes|agendas?|policies|quick links|related links|find us|stay connected|useful links|district office|administration|back to top|copyright|our mission|regular meetings|the (?:school )?board (?:of education )?meets)\b/i;

function named(v: string) {
  if (
    !v ||
    v.length > 90 ||
    status.test(v) ||
    rejected.test(v) ||
    !/^[\p{Lu}][\p{L}. ’'"“”,-]+$/u.test(v)
  )
    return null;
  if (v.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/u.test(v)) return null;
  const h = holderName(v);
  return h?.first && h.last && h.full === v ? h : null;
}

function parse(
  lines: string[],
  anchor: number,
  seats: number,
  today: string,
  keys: TextKeys,
): BodyMember[] {
  const label = lines[anchor] ?? '';
  const explicit = /members/i.test(label);
  const table = tableHeader.test(label);
  const out: BodyMember[] = [];
  const keysSeen = new Set<string>();
  const layouts = new Set<string>();
  const officers = new Set<string>();
  let at = anchor + 1,
    chair = 0,
    vice = 0,
    terms = 0;
  for (let i = 0; i < seats; i++) {
    const start = at;
    let line = lines[at++] ?? '',
      expires: string | null = null;
    if (table) {
      const cols = line.split(' | ');
      if (cols.length !== 2 || !cols[0] || !cols[1]) return [];
      expires = writtenDate(cols[1]);
      if (!expires) return [];
      line = cols[0];
    }
    let who = line,
      title: string | null = null;
    if (line.length > 160) return [];
    const after = suffix.exec(line) ?? parenthetical.exec(line),
      before = prefix.exec(line);
    if (position.test(line) && !table) {
      layouts.add('above');
      title = line;
      who = lines[at++] ?? '';
    } else if (after?.[1] && after[2]) {
      layouts.add('after');
      who = after[1];
      title = after[2];
    } else if (before?.[1] && before[2]) {
      layouts.add('before');
      title = before[1];
      who = before[2];
    } else if (!table && position.test(lines[at] ?? '')) {
      layouts.add('below');
      title = lines[at++] ?? null;
    }
    if (layouts.size > 1) return [];
    const h = named(who.replace(HONORIFIC, '')),
      k = h && nameKey(h.first, h.last);
    if (!h || !k || keysSeen.has(k)) return [];
    keysSeen.add(k);
    // A secretary or treasurer may be staff. Never include that title,
    // or a bare name, without a board membership heading.
    if ((!title || /secretary|treasurer/i.test(title)) && !explicit && !table) return [];
    if (title && /secretary|treasurer/i.test(title)) {
      const officer = title.toLowerCase().split(' ').at(-1) ?? '';
      if (officers.has(officer)) return [];
      officers.add(officer);
    }
    if (title && /president|chair/i.test(title)) {
      if (/vice/i.test(title)) vice++;
      else chair++;
    }
    const next = lines[at] ?? '';
    if (!table && expiry.test(next)) {
      expires = termFromText(next)?.end ?? null;
      if (!expires) return [];
      at++;
    }
    if (expires) {
      if (
        expires <= today.slice(0, expires.length) ||
        Number(expires.slice(0, 4)) > Number(today.slice(0, 4)) + 6
      )
        return [];
      terms++;
    }
    const quote = lines.slice(start, at).join(' ');
    if (looksPersonal(quote) || !isQuoteGrounded(quote, keys)) return [];
    out.push({
      family: 'school_board',
      name: h,
      role: 'member',
      title,
      seat: null,
      termStart: null,
      termEnd: expires,
      quote,
      termQuote: expires ? quote : null,
      memberPage: null,
    });
  }
  if (chair !== 1 || vice !== 1 || (terms && terms !== seats)) return [];
  const tail = lines[at];
  if (tail && !end.test(tail)) return [];
  // Include the membership heading and the entire contact-free list as
  // evidence. In isolation a president or secretary can belong to staff.
  const proof = lines.slice(anchor, at).join(' ');
  if (proof.length > 900 || looksPersonal(proof) || !isQuoteGrounded(proof, keys)) return [];
  return out.map((r) => ({
    ...r,
    quote: proof,
    ...(table ? { termQuote: proof } : {}),
  }));
}

// Districts also publish contact cards rather than a list under a single
// heading. Require an explicit board title in every individual quote. A link
// caption is only a delimiter, never a name, a source URL or evidence.
function boardCards(lines: string[], seats: number, today: string, keys: TextKeys): BodyMember[] {
  const titles = lines.flatMap((line, i) =>
    /^(?:(?:school |governing )?board(?: of education)?|school committee) (?:president|vice[ -]president|chair(?:man|woman|person)?|vice[ -]chair(?:man|woman|person)?|member|trustee|director)$/i.test(
      line,
    )
      ? [i]
      : [],
  );
  const first = titles[0];
  if (!first || titles.length !== seats) return [];
  const scope = lines.slice(Math.max(0, first - 4), first - 1);
  if (
    scope.some(
      (v) =>
        status.test(v) ||
        /\b(?:19|20)\d{2}\b/.test(v.replaceAll(today.slice(0, 4), '')) ||
        position.test(v),
    )
  )
    return [];
  const seen = new Set<string>();
  const members: BodyMember[] = [];
  let president = 0,
    vice = 0;
  let at = first - 1;
  let contact: boolean | undefined;
  for (const i of titles) {
    if (i !== at + 1) return [];
    const raw = lines[at] ?? '',
      title = lines[i] ?? '';
    const name = named(raw.replace(HONORIFIC, ''));
    if (!name) return [];
    const id = nameKey(name.first, name.last);
    const quote = raw + ' ' + title;
    if (!id || seen.has(id) || looksPersonal(quote) || !isQuoteGrounded(quote, keys)) return [];
    seen.add(id);
    if (/vice/i.test(title)) vice++;
    else if (/president|chair/i.test(title)) president++;
    at = i + 1;
    const caption = lines[at] ?? '';
    const hasContact =
      /^e-?mail$/i.test(caption) || caption === 'Email ' + raw || caption === 'Email ' + name.full;
    if (contact !== undefined && contact !== hasContact) return [];
    contact = hasContact;
    if (hasContact) at++;
    members.push({
      family: 'school_board',
      name,
      role: 'member',
      title,
      seat: null,
      termStart: null,
      termEnd: null,
      quote,
      termQuote: null,
      memberPage: null,
    });
  }
  const next = lines[at];
  if (
    president !== 1 ||
    vice !== 1 ||
    (next &&
      !end.test(next) &&
      !/^(?:school board|governing board|school committee|board of education|(?:20\d\d )?board of education meetings)$/i.test(
        next,
      ))
  )
    return [];
  return members;
}

// A membership heading and one sibling element per person. Some districts put a
// separate office directory directly after the members, in the same container.
// Only a complete run of voting titles qualifies. Neither the trailing staff
// cards nor any contact field supplies a name, role, link or evidence.
function membershipPanel(
  lines: string[],
  seats: number,
  today: string,
  keys: TextKeys,
  html: string,
): BodyMember[] {
  const anchors = lines.flatMap((s, i) =>
    /^(?:(?:school |governing )?board|school committee|board of (?:education|trustees|directors)) members$/i.test(
      s,
    )
      ? [i]
      : [],
  );
  const start = anchors[0];
  if (anchors.length !== 1 || start === undefined) return [];
  const label = lines[start] ?? '';
  const cards = lines.slice(start + 1, start + 1 + 3 * seats);
  if (cards.length !== 3 * seats || !cards[2]?.includes('@')) return [];
  const $ = load(html);
  const headings = $('h1,h2,h3,h4,h5,h6').filter((_, el) => $(el).text().trim() === label);
  if (headings.length !== 1) return [];
  if (
    lines
      .slice(0, start)
      .some(
        (line) =>
          position.test(line) ||
          /\b(?:vacan\w*|open seat|former members?|interim|elected members?)\b/i.test(line),
      )
  )
    return [];
  const scope = lines.slice(Math.max(0, start - 3), start);
  for (const text of scope) {
    if (
      /^(?:Minutes|School Board Newsletter Archives)$/i.test(text) &&
      $('a')
        .toArray()
        .some((a) => $(a).text().trim() === text)
    )
      continue;
    if (status.test(text) || /\b(?:19|20)\d{2}\b/.test(text.replaceAll(today.slice(0, 4), '')))
      return [];
  }
  const compact = (s: string) => s.normalize('NFC').replace(/\s+/g, '');
  const header = headings.siblings().length ? headings : headings.parent();
  const container = header.parent();
  if (
    container.find('[aria-hidden="true"],[hidden],.hidden,.d-none,del,s,strike').length ||
    container
      .find('[style]')
      .toArray()
      .some((el) =>
        /(?:display:\s*none|visibility:\s*hidden|line-through)/i.test($(el).attr('style') ?? ''),
      )
  )
    return [];
  const siblings = container.children().toArray();
  if (
    header.index() !== 0 ||
    compact(header.text()) !== compact(label) ||
    siblings.length < seats + 1 ||
    siblings.length > seats + 6
  )
    return [];
  const contact = /^[^@\s<>,;]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
  const seen = new Set<string>();
  const members: BodyMember[] = [];
  for (let i = 0; i < seats; i++) {
    const cell = siblings[i + 1];
    const [raw = '', title = '', delimiter = ''] = cards.slice(i * 3, i * 3 + 3);
    const role =
      i === 0
        ? /^(?:(?:school |governing )?board |school committee )?(?:president|chair(?:man|woman|person)?)$/i
        : i === 1
          ? /^(?:(?:school |governing )?board |school committee )?vice[- ](?:president|chair(?:man|woman|person)?)$/i
          : /^(?:(?:school |governing )?board (?:member|trustee|director)|school committee member)$/i;
    if (
      !cell ||
      !role.test(title) ||
      !contact.test(delimiter) ||
      compact($(cell).text()) !== compact(raw + title + delimiter)
    )
      return [];
    const name = named(raw.replace(HONORIFIC, ''));
    const id = name && nameKey(name.first, name.last);
    const quote = (i === 0 ? label + ' ' : '') + raw + ' ' + title;
    if (!name || !id || seen.has(id) || looksPersonal(quote) || !isQuoteGrounded(quote, keys))
      return [];
    seen.add(id);
    members.push({
      family: 'school_board',
      name,
      role: 'member',
      title,
      seat: null,
      termStart: null,
      termEnd: null,
      quote,
      termQuote: null,
      memberPage: null,
    });
  }
  let at = start + 1 + cards.length;
  const staff = new Set<string>();
  function staffNameId(who: string) {
    const parsed = named(who);
    return parsed ? (nameKey(parsed.first, parsed.last) ?? '') : '';
  }
  for (const cell of siblings.slice(seats + 1)) {
    const who = lines[at++] ?? '',
      title = lines[at++] ?? '';
    const delimiter = contact.test(lines[at] ?? '') ? (lines[at++] ?? '') : '';
    if (
      !who ||
      status.test(who) ||
      position.test(who) ||
      /[0-9@]/.test(who) ||
      seen.has(staffNameId(who)) ||
      !/^(?:board secretary|solicitor|superintendent|treasurer|tax collector)$/i.test(title) ||
      staff.has(title.toLowerCase()) ||
      compact($(cell).text()) !== compact(who + title + delimiter)
    )
      return [];
    staff.add(title.toLowerCase());
  }
  if (lines.length !== at) return [];
  return members;
}

export function schoolList(
  text: string,
  keys: TextKeys,
  seats: number,
  today: string,
  html: string,
): BodyMember[] {
  if (text.length > 100000 || seats < 3 || seats > 15 || !/(?:president|chair)/i.test(text))
    return [];
  const lines = text.split('\n');
  const accepted: BodyMember[][] = [];
  for (let i = 0; i < lines.length; i++) {
    const label = lines[i] ?? '';
    if (!heading.test(label) && !tableHeader.test(label)) continue;
    const scope = lines.slice(Math.max(0, i - 3), i + 1);
    if (
      scope.some(
        (v) => status.test(v) || /\b(?:19|20)\d{2}\b/.test(v.replaceAll(today.slice(0, 4), '')),
      )
    )
      continue;
    const list = parse(lines, i, seats, today, keys);
    if (list.length) accepted.push(list);
  }
  const labelledCards = !accepted.length;
  if (labelledCards) {
    const cards = boardCards(lines, seats, today, keys);
    if (cards.length) accepted.push(cards);
    else {
      const panel = membershipPanel(lines, seats, today, keys, html);
      if (panel.length) accepted.push(panel);
    }
  }
  const roster = accepted[0];
  if (accepted.length !== 1 || !roster) return [];
  const $ = load(html);
  // Reject archived or hidden member lists, including markup the generic
  // text reader can legitimately retain for other types of evidence.
  const title = $('title,h1')
    .toArray()
    .map((e) => $(e).text())
    .join(' ');
  if (
    labelledCards &&
    ($('main').length > 1 ||
      !/\b(?:school board|governing board|school committee|board of (?:education|school directors|school trustees|trustees|directors)|boe|board members)\b/i.test(
        title + ' ' + text,
      ))
  )
    return [];
  if (status.test(title) || /\b(?:19|20)\d{2}\b/.test(title.replaceAll(today.slice(0, 4), '')))
    return [];
  const excluded = $('del,s,strike,[hidden],.hidden,.d-none')
    .add(
      $('[style]').filter((_, e) =>
        /(?:display:\s*none|visibility:\s*hidden|line-through)/i.test($(e).attr('style') ?? ''),
      ),
    )
    .text()
    .replace(/\s+/g, ' ')
    .normalize('NFC');
  if (roster.some((r) => excluded.includes(r.name.full))) return [];
  return roster;
}
