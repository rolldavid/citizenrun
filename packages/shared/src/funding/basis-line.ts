// The basis line of a committee's place on a topic's list (INV-74): its matching term, or its own
// or its connected organisation's published words, with the site and the date they were read.
// Pure: no clock, no environment, no logging.
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';

/** Why a committee is on a topic's list, as the reviewed placement stores it. */
export type TopicPlacementBasis =
  | { basis: 'name'; term: string }
  | { basis: 'own_statement'; quote: string; quoteUrl: string; readOn: string }
  | {
      basis: 'connected_org_statement';
      organization: string;
      quote: string;
      quoteUrl: string;
      readOn: string;
    };

/** The lower-case host of a quote's page; throws `RangeError` for a value that is not a URL. */
function siteOf(quoteUrl: string): string {
  try {
    return new URL(quoteUrl).host.toLowerCase();
  } catch {
    throw new RangeError('a basis quote needs a page URL');
  }
}

/** money.basis_name, money.basis_own_statement or money.basis_connected_org, built with line(). */
export function basisLine(p: TopicPlacementBasis): RenderedLine {
  switch (p.basis) {
    case 'name':
      return line('money.basis_name', { term: p.term });
    case 'own_statement':
      return line('money.basis_own_statement', {
        quote: p.quote,
        site: siteOf(p.quoteUrl),
        readOn: p.readOn,
      });
    case 'connected_org_statement':
      return line('money.basis_connected_org', {
        organization: p.organization,
        quote: p.quote,
        site: siteOf(p.quoteUrl),
        readOn: p.readOn,
      });
  }
}

/** The stored columns of an `entity_topic_links` row that the basis reads. */
export type TopicPlacementRow = {
  status: string;
  basis: string | null;
  term: string | null;
  quote: string | null;
  quoteUrl: string | null;
  quoteReadOn: string | null;
  connectedOrgName: string | null;
};

function broken(basis: string | null): RangeError {
  return new RangeError(`a listed placement's ${basis ?? 'missing'} basis lacks a stored column`);
}

/**
 * The placement's basis from the stored columns of entity_topic_links, or null for a row that is
 * not listed. Throws `RangeError` for a listed row whose basis columns break the shape the bundle
 * gate checks.
 */
export function basisOf(row: TopicPlacementRow): TopicPlacementBasis | null {
  if (row.status !== 'listed') {
    return null;
  }
  switch (row.basis) {
    case 'name':
      if (row.term === null) {
        throw broken(row.basis);
      }
      return { basis: 'name', term: row.term };
    case 'own_statement':
      if (row.quote === null || row.quoteUrl === null || row.quoteReadOn === null) {
        throw broken(row.basis);
      }
      return {
        basis: 'own_statement',
        quote: row.quote,
        quoteUrl: row.quoteUrl,
        readOn: row.quoteReadOn,
      };
    case 'connected_org_statement':
      if (
        row.quote === null ||
        row.quoteUrl === null ||
        row.quoteReadOn === null ||
        row.connectedOrgName === null
      ) {
        throw broken(row.basis);
      }
      return {
        basis: 'connected_org_statement',
        organization: row.connectedOrgName,
        quote: row.quote,
        quoteUrl: row.quoteUrl,
        readOn: row.quoteReadOn,
      };
    case null:
    default:
      throw broken(row.basis);
  }
}
