import type { CampaignLinkView, PersonPosition, PositionSummary } from '@citizenrun/shared';

// A person's position summaries and campaign links as raw values (D-943, D-945, D-948). The visual layer
// reads these shapes and never an API field name: win.ts is the one mapper from the API.

/** One of the viewer's issues, as their picks hold it. */
export type ViewerIssue = { issueId: string; starred: boolean };

/**
 * A person's position on one of the viewer's issues. A model summary's sentences are drawn as sent,
 * never edited; a template entry's facts are what L-win-path's record sentences are rendered from.
 */
export type PositionView = {
  issueId: string;
  topicName: string;
  starred: boolean;
  method: 'model' | 'template';
  /** `model` only. */
  summary: PositionSummary | null;
  /** Always sent; a template entry's sentence input. */
  facts: PersonPosition['facts'];
  basis: PersonPosition['basis'];
  /** The words the summary or the template quotes, each with its page. */
  quotes: readonly { text: string; sourceUrl: string }[];
  /** When a model summary was made; null for a template entry. */
  generatedAt: string | null;
  recordHref: string;
};

/** One of a campaign's own links, with where it was read. */
export type SupportLink = {
  url: string;
  host: string;
  sourceKind: CampaignLinkView['sourceKind'];
  sourceUrl: string;
  checkedAt: string;
  /** null: the check was not allowed. */
  reachable: boolean | null;
};

/** A campaign's site and its official donation and volunteer pages (D-948). */
export type SupportLinks = {
  site: SupportLink | null;
  donate: SupportLink | null;
  volunteer: SupportLink | null;
};
