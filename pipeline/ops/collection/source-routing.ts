// Ordered suggestions for eligible sources. They do not grant access or authorize spending.
import { z } from 'zod';
import type { Plan } from './engine.ts';

export const SourceChannelSchema = z.enum([
  'replay',
  'official-bulk',
  'official-api',
  'public-html',
  'pdf-text',
  'public-chromium',
  'scan-ocr',
  'owner-review',
  'paid-discovery-review',
]);
export type SourceChannel = z.infer<typeof SourceChannelSchema>;

const orders = {
  bulk: ['official-bulk', 'official-api', 'public-html', 'pdf-text'],
  api: ['official-api', 'official-bulk', 'public-html', 'pdf-text'],
  document: ['pdf-text', 'public-html'],
  page: ['public-html', 'pdf-text'],
} as const;
const bulk = new Set([
  'nonPlaceholder',
  'sized',
  'seatLabel',
  'electorate',
  'certifiedOutcome',
  'contestedMargin',
  'winnerLink',
  'primaryEvidence',
  'voteTarget',
  'nonEstimated',
  'fundingCycle',
]);
const api = new Set([
  'voteLinked',
  'yesNo',
  'issueLinked',
  'reviewedIssue',
  'schedule',
  'meetings',
]);
const documents = new Set([
  'paySignal',
  'citedPay',
  'unpaid',
  'benefits',
  'powers',
  'issues',
  'citedAuthority',
  'termLength',
  'termLimit',
  'partisan',
  'track',
  'filingBasics',
  'nearBasics',
  'eligibility',
  'filingDestination',
  'cutoffTime',
  'filingThreshold',
  'nearThreshold',
]);
const datasets = new Set([
  'contest-inventory',
  'seat-register',
  'district-map',
  'precinct-map',
  'registration-report',
  'scheduled-races',
  'allocation-table',
  'apportionment',
]);
const printed = new Set([
  'official-manual',
  'appointment-order',
  'oath-record',
  'party-rules',
  'organization-minutes',
]);

// Keep prerequisites in front even when the eventual field is a structured result.
export function sourceOrder(field: string, first: string) {
  if (printed.has(first)) return orders.document;
  if (datasets.has(first) || bulk.has(field)) return orders.bulk;
  if (api.has(field)) return orders.api;
  return documents.has(field) ? orders.document : orders.page;
}

export function sourceChannels(
  field: string,
  methods: readonly string[],
  exhausted = false,
): SourceChannel[] {
  const channels: SourceChannel[] = [
    'replay',
    ...sourceOrder(field, methods[0] ?? ''),
    'public-chromium',
    'scan-ocr',
    'owner-review',
  ];
  // Review only. An independent owner decision and budget are required before paid discovery.
  if (exhausted) channels.push('paid-discovery-review');
  return channels;
}

// Apply per source, never to an entire state. Render only a permitted public page and OCR
// only a permitted document. Neither is a fallback for access denial or a broken reader.
export function channelsForSource(
  channels: readonly SourceChannel[],
  access: Plan['access'][number]['kind'] | 'open',
): SourceChannel[] {
  if (access === 'open') return [...channels];
  if (access === 'owner-review') return ['owner-review'];
  return [];
}
