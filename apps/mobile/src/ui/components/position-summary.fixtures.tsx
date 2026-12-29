import type { ColorToken } from '@/ui/tokens';

import type { PositionSummaryProps } from './position-summary';
import type { InteractionPreviewState } from './pressable';

const noop = (): void => undefined;

// Everything here is invented: Carol Wynn of Fixture Wren County, her votes, her words and the
// pages they stand on.
const TEXT =
  'Carol Wynn has 7 recorded votes on Housing costs. Voted yes on Res. 2026-18, "A fixture board resolution", on Tue, Sep 15, 2026.';
const QUOTES = [
  {
    text: 'Rents here have outrun paychecks for a decade.',
    date: 'Thu, Oct 1, 2026',
    url: 'https://carolwynn.example/housing',
  },
  {
    text: 'I will not back a plan that moves renters out of the county.',
    date: null,
    url: 'https://wrencounty.example/board/minutes-2026-09',
  },
] as const;

const SUMMARY = {
  issue: { name: 'Housing costs', tile: { issueId: 'rent-housing' } },
  text: TEXT,
  mark: null,
  quotes: QUOTES,
  open: false,
  onToggle: noop,
  onOpenLink: noop,
} as const;

export const STATES = {
  // The summary, and the way to the person's own words.
  closed: {
    ...SUMMARY,
    testID: 'gallery.position-summary-closed',
  },
  // The person's own words, each in quotation marks with its day and a link to the whole of it.
  open: {
    ...SUMMARY,
    open: true,
    testID: 'gallery.position-summary-open',
  },
  // A model wrote it: one quiet line says so.
  marked: {
    ...SUMMARY,
    mark: 'Written by AI',
    testID: 'gallery.position-summary-marked',
  },
  // Nothing quoted: no button to open.
  noQuotes: {
    ...SUMMARY,
    quotes: [],
    testID: 'gallery.position-summary-no-quotes',
  },
  // A long issue name and a long summary, open: at large text every line wraps and none is cut.
  textScale: {
    ...SUMMARY,
    issue: { name: 'Property taxes and fair assessment', tile: { issueId: 'property-taxes' } },
    text: 'Carolina Wynn-Abernathy Featherstonehaugh has 12 recorded votes on Property taxes and fair assessment. Voted no on Res. 2026-31, "A fixture board resolution on the reassessment of commercial and residential property", on Tue, Sep 15, 2026.',
    open: true,
    testID: 'gallery.position-summary-text-scale',
  },
} as const satisfies Readonly<Record<string, PositionSummaryProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {
  // Inside a card, where a quote's block of the page's ground reads as a block.
  closed: 'surface',
  open: 'surface',
  marked: 'surface',
  noQuotes: 'surface',
  textScale: 'surface',
};
