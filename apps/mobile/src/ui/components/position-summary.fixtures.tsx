import type { ColorToken } from '@/ui/tokens';

import type { PositionSummaryProps } from './position-summary';
import type { InteractionPreviewState } from './pressable';

const noop = (): void => undefined;

// Everything here is invented: Carol Wynn of Fixture Wren County, her votes, her words and the
// pages they stand on.
const TEXT =
  'Carol Wynn has 7 recorded votes on Housing costs. Voted yes on Res. 2026-18, "A fixture board resolution", on Tue, Sep 15, 2026.';
const BASIS = 'Based on 6 votes and 2 statements.';
const QUOTES = [
  {
    text: 'Rents here have outrun paychecks for a decade.',
    meta: 'Statement, Thu, Oct 1, 2026',
    url: 'https://carolwynn.example/housing',
    host: 'carolwynn.example',
  },
  {
    text: 'I will not back a plan that moves renters out of the county.',
    meta: 'Statement',
    url: 'https://wrencounty.example/board/minutes-2026-09',
    host: 'wrencounty.example',
  },
] as const;

const SUMMARY = {
  issue: { name: 'Housing costs', tile: { issueId: 'rent-housing' } },
  text: TEXT,
  basis: BASIS,
  quotes: QUOTES,
  open: false,
  onToggle: noop,
  onOpenLink: noop,
} as const;

export const STATES = {
  // A model wrote the summary: the provenance line says so, and nothing else differs.
  model: {
    ...SUMMARY,
    provenance: 'Summarized by an AI model from the record. Medium confidence.',
    testID: 'gallery.position-summary-model',
  },
  // A fixed rule wrote it: the same frame and the same lines.
  template: {
    ...SUMMARY,
    provenance: 'Written from the record by a fixed rule.',
    testID: 'gallery.position-summary-template',
  },
  // The words it rests on, each in quotation marks with what it is and its page.
  open: {
    ...SUMMARY,
    provenance: 'Summarized by an AI model from the record. Medium confidence.',
    open: true,
    testID: 'gallery.position-summary-open',
  },
  // Nothing quoted: no button to open.
  noQuotes: {
    ...SUMMARY,
    basis: 'Based on 6 votes.',
    quotes: [],
    provenance: 'Written from the record by a fixed rule.',
    testID: 'gallery.position-summary-no-quotes',
  },
  // A long issue name and a long summary, open: at large text every line wraps and none is cut.
  textScale: {
    ...SUMMARY,
    issue: { name: 'Property taxes and fair assessment', tile: { issueId: 'property-taxes' } },
    text: 'Carolina Wynn-Abernathy Featherstonehaugh has 12 recorded votes on Property taxes and fair assessment. Voted no on Res. 2026-31, "A fixture board resolution on the reassessment of commercial and residential property", on Tue, Sep 15, 2026.',
    basis: 'Based on 12 votes, 3 bills, and 2 statements.',
    provenance: 'Summarized by an AI model from the record. Medium confidence.',
    open: true,
    testID: 'gallery.position-summary-text-scale',
  },
} as const satisfies Readonly<Record<string, PositionSummaryProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {
  // Inside a card, where a quote's block of the page's ground reads as a block.
  model: 'surface',
  template: 'surface',
  open: 'surface',
  noQuotes: 'surface',
  textScale: 'surface',
};
