// A directory may suggest a path. Only the unit's own live page supplies facts.
// Keep the terms and roster streams transient, including on challenges.
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import {
  namesUnit,
  safeHttpsUrl,
  type BodiesRegisters,
  type BodyUnitKind,
} from '../../crawl/bodies-discover.ts';
import { forbiddenPlatformOf } from '../../crawl/registry-schema.ts';
import { findTermsLink, screenTerms } from '../../crawl/terms-screen.ts';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import type { RunContext } from '../../lib/runner.ts';
import { failureOf, type FetchFailure, words } from './types.ts';

export type OfficialSite = {
  readonly key: string;
  readonly state: string;
  readonly unit: string;
  readonly name: string;
  readonly kind: BodyUnitKind;
  readonly url: string;
};
export type SiteRules = Pick<BodiesRegisters, 'termsDecisions' | 'excludedHosts'>;
const domain = (host: string) => host.replace(/^www\./u, '');
export type UnitRecord = Pick<
  BJurisdiction,
  'website' | 'census_active' | 'kind' | 'name' | 'state' | 'source_key'
>;
export function unitHosts(units: readonly UnitRecord[]) {
  const byHost = new Map<string, UnitRecord | null>();
  for (const u of units) {
    const url = u.website && URL.parse(u.website);
    if (!url) continue;
    const key = domain(url.hostname);
    byHost.set(key, byHost.has(key) ? null : u);
  }
  return byHost;
}
export function officialUnit(source: OfficialSite, hosts: ReadonlyMap<string, UnitRecord | null>) {
  const site = domain(new URL(source.url).hostname);
  const unit = hosts.get(site);
  if (
    !unit?.website ||
    unit.census_active !== true ||
    unit.kind !== source.kind ||
    unit.state !== source.state ||
    unit.source_key !== source.unit ||
    unit.name !== source.name
  )
    return null;
  return unit.website;
}

export async function officialPage(
  ctx: Pick<RunContext, 'fetcher'>,
  source: OfficialSite,
  website: string,
  rules: SiteRules,
) {
  const { state, url, kind, name } = source;
  const refused = { kind: 'refused', url, status: null } as const;
  const missing = { kind: 'not_found', url } as const;
  const host = domain(new URL(url).hostname);
  const allowed = (raw: string) => {
    const target = URL.parse(raw);
    return (
      !!target &&
      !target.port &&
      !target.search &&
      safeHttpsUrl(raw) === raw &&
      domain(target.hostname) === host &&
      !forbiddenPlatformOf(target.hostname) &&
      [host, 'www.' + host].every(
        (alias) => !rules.excludedHosts.has(alias) && rules.termsDecisions.get(alias) !== 'refuse',
      )
    );
  };
  const read = async (
    link: string,
  ): Promise<FetchFailure | { kind: 'page'; html: string; url: string }> => {
    if (!allowed(link)) return refused;
    const parts: Uint8Array[] = [];
    let contentType: string | null = null;
    const result = await ctx.fetcher.stream(
      {
        url: link,
        state,
        class: 'adapter',
        maxBytes: 2_000_000,
        transientStream: true,
        followRedirect: (next) => link !== url && allowed(next),
      },
      async (body, meta) => {
        contentType = meta.contentType;
        if (!/^text\/html\b/i.test(contentType ?? '')) return 'abort';
        for await (const part of body) {
          if (!(part instanceof Uint8Array)) return 'abort';
          parts.push(part);
        }
        return 'done';
      },
    );
    if (result.kind !== 'streamed') return failureOf(url, result);
    if (result.status !== 200 || result.aborted || !allowed(result.finalUrl))
      return { kind: 'fetch_error', url };
    return {
      kind: 'page',
      url: result.finalUrl,
      html: decodeHtml(Buffer.concat(parts), contentType),
    };
  };
  const home = await read(website);
  if (home.kind !== 'page') return home;
  if (!namesUnit(home.html, { kind, name })) return missing;
  const terms = findTermsLink(home.html, home.url);
  let checked = home;
  if (terms) {
    const policy = await read(terms);
    if (policy.kind !== 'page') return policy;
    if (policy.url === url) checked = policy;
    const text = words(extractHtmlText(policy.html));
    if (
      text.length < 50 ||
      screenTerms(text).held ||
      /(?:may not|not be|prohibit|prohibited|not permitted).{0,160}(?:cop(?:y|ied)|republis|reproduc|redistribut|automated)|non-commercial use only/iu.test(
        text,
      )
    )
      return refused;
  }
  const page = checked.url === url ? checked : await read(url);
  if (page.kind !== 'page') return page;
  if (page.url !== url || !namesUnit(page.html, { kind, name })) return missing;
  const extra = findTermsLink(page.html, page.url);
  if (extra && extra !== terms) return refused;
  return { ...page, terms: terms ?? null };
}

// Never carry a label through another officer. A name and its role must be
// within one card (including a list item or table row), or a single line.
// Reject ambiguous dates, stale and future panels, and subordinate positions.
export function officerCards(
  html: string,
  role: RegExp,
  opts: { readonly allowTermEnd?: boolean } = {},
) {
  const $ = load(html);
  $(
    'head script,script,style,nav,footer,header,aside,iframe,template,svg,[hidden],[aria-hidden=true],[role=navigation],noscript,form input,button',
  ).remove();
  const text = extractHtmlText($.html());
  const grounded = words(text);
  // A historic or future roster heading invalidates its entire group, even
  // if a separate member card does not repeat those dates.
  if (
    $('title,h1,h2,h3')
      .toArray()
      .some((h) =>
        /\b(?:19|20)\d{2}\b|\b(?:former|archived?|history|past|prior|incoming|elect|candidate)\b/iu.test(
          $(h).text(),
        ),
      )
  )
    return [];
  if (
    /\b(?:past|prior|historical|former|archived?|incoming|proposed)\s+(?:(?:township|borough)\s+)?(?:officials|board|members|officers|mayor|council)|\bas of\b|\blast (?:updated|revised)\b|\b(?:19|20)\d{2}\s*[-–—]\s*(?:19|20)\d{2}\b/iu.test(
      text,
    )
  )
    return [];
  const slots: string[][] = [];
  const forbidden = opts.allowTermEnd
    ? /\b(?:deputy|assistant|nonvoting|acting|interim|resigned|vacant|vacancy|former|past|candidate|elect|appointed|serving|retired|unfilled|pending|student|ex[ -]?officio|district|ward|precinct|since|begins?|starts?)\b/iu
    : /\b(?:deputy|assistant|nonvoting|acting|interim|resigned|vacant|vacancy|former|past|candidate|elect|appointed|term|expires?|serving|retired|unfilled|pending|student|ex[ -]?officio|district|ward|precinct|through|since|until|(?:19|20)\d{2})\b/iu;
  for (const el of $('body *').toArray()) {
    const node = $(el);
    const label = words(node.text());
    if (
      label.length > 135 ||
      !role.test(label) ||
      node
        .children()
        .toArray()
        .some((c) => role.test($(c).text()))
    )
      continue;
    let card = node;
    for (const parent of node.parents().toArray()) {
      if (parent.name === 'body' || parent.name === 'html') break;
      if ($(parent).text().length > 1600) break;
      const value = words(extractHtmlText($(parent).toString()));
      if (value.length > 450 || value.split(role).length > 2) break;
      card = $(parent);
    }
    const block = extractHtmlText(card.toString());
    if (!block || forbidden.test(block)) continue;
    const lines = block.split('\n');
    const idx = lines.findIndex((line) => role.test(line));
    const entry = lines[idx];
    if (!entry) continue;
    const options = [entry];
    const prev = lines[idx - 1],
      next = lines[idx + 1];
    if (prev) options.push(prev + ' ' + entry);
    if (next) options.push(entry + ' ' + next);
    slots.push(options.filter((line) => line.length <= 125 && grounded.includes(line)));
  }
  return slots;
}
