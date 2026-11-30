import type { ColorToken } from '@/ui/tokens';

import type { ChipRowProps } from './chip-row';
import type { InteractionPreviewState } from './pressable';

const select = (): void => undefined;

/** The plain chip that leads the row, then the 19 issues in their order, each under its short name. */
const CHIPS: ChipRowProps['chips'] = [
  { kind: 'plain', id: 'mine', label: 'My issues' },
  { kind: 'issue', id: 'rent-housing', issueId: 'rent-housing', label: 'Rent' },
  { kind: 'issue', id: 'utility-bills', issueId: 'utility-bills', label: 'Utility bills' },
  { kind: 'issue', id: 'data-centers-ai', issueId: 'data-centers-ai', label: 'Data centers' },
  { kind: 'issue', id: 'climate', issueId: 'climate', label: 'Climate' },
  {
    kind: 'issue',
    id: 'corporate-subsidies',
    issueId: 'corporate-subsidies',
    label: 'Corporate subsidies',
  },
  { kind: 'issue', id: 'property-taxes', issueId: 'property-taxes', label: 'Property taxes' },
  { kind: 'issue', id: 'wages-workers', issueId: 'wages-workers', label: 'Wages' },
  { kind: 'issue', id: 'policing-justice', issueId: 'policing-justice', label: 'Policing' },
  { kind: 'issue', id: 'healthcare', issueId: 'healthcare', label: 'Healthcare' },
  { kind: 'issue', id: 'medicare-for-all', issueId: 'medicare-for-all', label: 'Medicare for All' },
  { kind: 'issue', id: 'schools', issueId: 'schools', label: 'Schools' },
  { kind: 'issue', id: 'water-land', issueId: 'water-land', label: 'Water and land' },
  { kind: 'issue', id: 'transit', issueId: 'transit', label: 'Transit' },
  { kind: 'issue', id: 'voting-access', issueId: 'voting-access', label: 'Voting access' },
  {
    kind: 'issue',
    id: 'money-in-politics',
    issueId: 'money-in-politics',
    label: 'Money in politics',
  },
  { kind: 'issue', id: 'nominations', issueId: 'nominations', label: 'Nominations' },
  { kind: 'issue', id: 'public-money', issueId: 'public-money', label: 'Public money' },
  { kind: 'issue', id: 'defund-israel', issueId: 'defund-israel', label: 'Defunding Israel' },
  { kind: 'issue', id: 'foreign-wars', issueId: 'foreign-wars', label: 'Foreign wars' },
];

const SHARED = { chips: CHIPS, onSelect: select, moreLabel: 'More', label: 'Topics' } as const;

export const STATES = {
  myIssues: { ...SHARED, selectedId: 'mine', testID: 'gallery.chip-row-my-issues' },
  issueSelected: {
    ...SHARED,
    selectedId: 'wages-workers',
    testID: 'gallery.chip-row-issue-selected',
  },
  noneSelected: { ...SHARED, selectedId: null, testID: 'gallery.chip-row-none-selected' },
  // The last chip: on a wide screen the More chip holds it, and on a phone the row opens on it.
  selectedInMore: {
    ...SHARED,
    selectedId: 'foreign-wars',
    testID: 'gallery.chip-row-selected-in-more',
  },
} as const satisfies Readonly<Record<string, ChipRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
