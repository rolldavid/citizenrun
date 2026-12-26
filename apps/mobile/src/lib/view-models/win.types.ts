import type {
  CampaignLinkView,
  FinanceReportView,
  OfficeWinLine,
  PersonPosition,
  PositionSummary,
  WinBallotPart,
  WinMoneyPart,
  WinPath,
  WinRecordPart,
  WinRecordTopic,
  WinResultPart,
  WinVotesPart,
} from '@citizenrun/shared';

import type { Proof } from './depth.types';

// "What it takes to win", the win line, position summaries, the run steps and obligations and the
// campaign links as raw values (D-943, D-945, D-948). The visual layer reads these shapes and never
// an API field name: win.ts is the one mapper from the API. No sentence is made here: the parts
// carry the facts the shared L-win-path templates render, as the API sends them.

/** The five parts of the block, in the API's order. */
export type WinPartKey = 'last_result' | 'votes_to_win' | 'money' | 'record' | 'ballot';

/** Where a part's value was read, and when: the API's WinProof, null when it names neither. */
export type WinSource = { sourceUrl: string | null; checkedAt: string | null };

/** An external link a part rests on, with its host for display. */
export type WinLinkView = { url: string; host: string };

type WinPartCommon = {
  /** A part the API sends `not_shown` (switched off or held) is dropped, never made unknown. */
  state: 'known' | 'unknown';
  source: WinSource | null;
  /** The office's own FieldMeta for the same value, where the API sends one: its marks. */
  proof: Proof | null;
  /** A second source disagrees (D-944). */
  conflict: boolean;
  /** An unknown part's "Where we look": the page the API names; null when it names none. */
  whereWeLook: string | null;
  links: readonly WinLinkView[];
};

/** One part with the facts the shared templates render its sentences from. */
export type WinPartView =
  | (WinPartCommon & { key: 'last_result'; facts: WinResultPart })
  | (WinPartCommon & { key: 'votes_to_win'; facts: WinVotesPart })
  | (WinPartCommon & { key: 'money'; facts: WinMoneyPart })
  | (WinPartCommon & { key: 'record'; facts: WinRecordPart })
  | (WinPartCommon & { key: 'ballot'; facts: WinBallotPart });

/** One sentence of the headline: the part it comes from, with that part's source. */
export type WinHeadlineEntry = {
  key: Exclude<WinPartKey, 'votes_to_win'>;
  source: WinSource | null;
  proof: Proof | null;
};

/** The block's facts: the path as sent (the templates' input), its headline and its shown parts. */
export type WinFacts = {
  path: WinPath;
  /** What the templates read of the office. */
  office: { seats: number; seatsKnown: boolean; title: string };
  /** In the headline's order; [] draws no headline. */
  headline: readonly WinHeadlineEntry[];
  /** In the API's order, without the parts it sends `not_shown`. */
  parts: readonly WinPartView[];
  /** The holder's record on each of the viewer's issues (the Impact panel); null when not shown. */
  holderRecord: readonly WinRecordTopic[] | null;
};

/** The card line: the API's line and the sources of its money and record clauses. */
export type WinLineView = {
  line: OfficeWinLine;
  seats: number;
  /** The money and record clauses' sources, for a canvas's sources sheet. */
  sources: readonly WinSource[];
};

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

/** One ballot-access step of an office, in L-run-steps' order. */
export type BallotStepView = {
  /** A step id of L-run-steps. */
  key: string;
  dueOn: string | null;
  feeCents: number | null;
  signatures: number | null;
  place: string | null;
  formUrl: string | null;
  proof: Proof | null;
};

/** A report a candidate must file after filing, with its source (T-finance_report_deadlines). */
export type ObligationView = {
  name: string;
  dueOn: string;
  periodStart: string | null;
  periodEnd: string | null;
  filedWith: FinanceReportView['filedWith'];
  agencyName: string | null;
  citation: string;
  /** Null where the address is kept back: the statute is known all the same. */
  sourceUrl: string | null;
  quote: string | null;
  /** The agency's calendar disagrees with the statute (D-944). */
  disputed: boolean;
  calendarSourceUrl: string | null;
  checkedAt: string;
  confidence: FinanceReportView['confidence'];
};

/** How to run: the steps, the office's run plan, and what is due after filing. */
export type RunDepth = {
  /** null: the API sends no ballot-access steps for the office. */
  steps: readonly BallotStepView[] | null;
  /** The office's run plan page; null when its state and type have none. */
  runPlanHref: string | null;
  /** null: none known, which draws nothing; a report is never said not to be due. */
  afterFiling: readonly ObligationView[] | null;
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
