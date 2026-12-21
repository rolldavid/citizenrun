// Public current registers, distinct from filings and primary outcomes.
// Preserve only named principals, never a vice captain or contact fields.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { idahoReview } from '../id-precincts.ts';
import {
  countsOf,
  directoryRow,
  holderName,
  failureOf,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
} from './types.ts';

const sequence = (first: number, n: number) =>
  Array.from({ length: n }, (_, i) => String(first + i));
const ada = [
  [10, 6],
  [14, 17],
  [15, 20],
  [16, 19],
  [17, 19],
  [18, 20],
  [19, 25],
  [20, 20],
  [21, 20],
  [22, 21],
  [23, 10],
] as const;
export const idRegisters = [
  {
    key: 'id-ada-democrats',
    unit: 'Ada County Democratic Party',
    party: 'democratic',
    url: 'https://www.adademocrats.org/leadership',
    header: 'Precinct Captains and Vice Precinct Captains',
    title: 'Ada County Democrats',
    codes: ada.flatMap(([ld, n]) => sequence(ld * 100 + 1, n)),
  },
  {
    key: 'id-bonneville-republicans',
    unit: 'Bonneville County Republican Party',
    party: 'republican',
    url: 'https://www.bonnevillegop.com/members-contact',
    title: 'Executives & PCOs | Bonneville GOP',
    header: 'Precinct Committee Officers (PCOs)',
    codes: [...sequence(1, 28), ...sequence(37, 23)],
  },
  {
    key: 'id-ada-ld16',
    unit: 'Ada County Republican Party',
    party: 'republican',
    url: 'https://idahold16.com/',
    title: 'Idaho District 16: Supporting Republican Values and Candidates',
    header: 'Republican Precinct Committeemen 2026-2028',
    codes: sequence(1601, 19),
  },
] as const;
type Register = (typeof idRegisters)[number];
export const idRegister = (key: string) => idRegisters.find((s) => s.key === key);

export function idPartyFact(s: Register, seat: string, name: string, day: string) {
  const holder = holderName(name);
  if (
    !idahoReview(day) ||
    !s.codes.includes(seat) ||
    !holder?.first ||
    !holder.last ||
    holder.full !== name ||
    !/^(?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]+\))(?: (?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]+\)))*(?:, (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI))?$/u.test(
      name,
    ) ||
    /\b(?:vacan\w*|candidate|acting|former|retired|unknown|appointed|deputy|interim|open|unfilled|vice|partner|captain|assistant|chair|tbd|none|elect|pending|resigned|deceased|position|pcos?)\b/iu.test(
      name,
    )
  )
    return null;
  const label =
    s.key === 'id-ada-democrats'
      ? seat + ': ' + name
      : s.key === 'id-ada-ld16'
        ? seat + ' ' + name
        : name + ' … Precinct ' + seat;
  const row = directoryRow({
    directory: s.key,
    unit: { name: s.unit, state: 'ID', kind: null, county: null },
    holder,
    readOn: day,
    seat,
    officeTitle: 'Precinct Committeeman, Precinct ' + seat,
    party: s.party,
    quote: [s.header, label].join(' … '),
    sourceUrl: s.url,
  });
  return rowCarriesContact(row) ? null : row;
}

export function idPartyPage(s: Register, html: string, day: string) {
  const $ = load(html);
  if (
    !idahoReview(day) ||
    words($('title').text()) !== s.title ||
    $('h2,h3,h4').filter((_, e) => words($(e).text()) === s.header).length !== 1 ||
    $('a[href]')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
  )
    return null;
  const entries: Array<[string, string]> = [];
  if (s.key === 'id-ada-democrats') {
    for (const el of $('p').toArray()) {
      const first = words($(el).children('strong').first().text());
      const m = /^District (\d{2}) Precinct Captains$/u.exec(first);
      if (!m) continue;
      const block = $(el).clone();
      block.find('br').replaceWith('\n');
      const lines = block.text().split('\n').map(words).filter(Boolean);
      if (lines.shift() !== first) return null;
      for (const line of lines) {
        if (/^Vice:/iu.test(line)) continue;
        const record = /^(\d{4}):\s*(.*)$/u.exec(line);
        if (!record?.[1]) {
          // A district footnote or continuation is never a primary captain.
          // Hold its preceding label too if the line might qualify that row.
          if (!/^Part of District \d+ is in [A-Za-z]+ County\.?$/iu.test(line)) {
            const last = entries.at(-1);
            if (last) last[1] = '';
          }
          continue;
        }
        if (!record[1].startsWith(m[1] ?? '')) return null;
        entries.push([record[1], record[2] ?? '']);
      }
    }
  } else if (s.key === 'id-ada-ld16') {
    const block = $('h4')
      .filter((_, el) => words($(el).text()) === s.header)
      .next('div');
    for (const el of block.children('p').toArray()) {
      const m = /^(16\d{2})\s+(.+)$/u.exec(words($(el).text()));
      if (!m?.[1] || !m[2]) return null;
      entries.push([m[1], m[2]]);
    }
  } else {
    for (const p of $('p').toArray()) {
      const m = /^Precinct (\d+)$/u.exec(words($(p).text()));
      if (!m?.[1]) continue;
      const card = $(p).parent().parent().find('p');
      // A profile containing more than one possible name is unusable.
      const name = card.length === 2 && card.get(1) === p ? words(card.first().text()) : '';
      entries.push([m[1], name]);
    }
  }
  const labels = new Set(entries.map(([code]) => code));
  if (
    labels.size !== entries.length ||
    entries.length !== s.codes.length ||
    s.codes.some((code) => !labels.has(code))
  )
    return null;
  const rows = entries
    .map(([code, name]) => idPartyFact(s, code, name, day))
    .filter((r) => r !== null);
  const names = new Map<string, number>();
  for (const row of rows) {
    const id = row.holder && nameKey(row.holder.first, row.holder.last);
    if (id) names.set(id, 1 + (names.get(id) ?? 0));
  }
  return rows.filter(
    (r) => r.holder && names.get(nameKey(r.holder.first, r.holder.last) ?? '') === 1,
  );
}

export async function readIdParty(ctx: RunContext, s: Register): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!idahoReview(ctx.today)) return { kind: 'not_found', directory, url };
  const maxBytes = 1500000,
    parts: Uint8Array[] = [];
  let total = 0;
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'ID',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const b of body) {
        if (!(b instanceof Uint8Array) || (total += b.length) > maxBytes) return 'abort';
        parts.push(b);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(url, r));
  if (r.aborted || r.status !== 200 || r.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  const rows = idPartyPage(s, Buffer.concat(parts).toString('utf8'), ctx.today);
  if (!rows) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, s.codes.length - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
