import type { ColorToken } from '@/ui/tokens';

import type { MethodSectionProps } from './method-section';
import { MethodTable } from './method-table';
import { STATES as TABLES } from './method-table.fixtures';
import type { InteractionPreviewState } from './pressable';
import { Text } from './text';

export const STATES = {
  // Statements, one paragraph each.
  prose: {
    anchor: 'money',
    title: 'What Funding shows',
    children: [
      <Text key="kinds" role="body" selectable={true}>
        Funding lists money that committees gave, passed on or spent, each row with the filing it
        comes from. Rows of different kinds are never added together.
      </Text>,
      <Text key="limits" role="body" selectable={true}>
        It does not show why anyone voted as they did.
      </Text>,
    ],
    testID: 'gallery.method-section-prose',
  },
  // A sentence over a table of published numbers.
  table: {
    anchor: 'platforms',
    title: 'Payment platforms',
    children: [
      <Text key="intro" role="body" selectable={true}>
        A payment platform passes on contributions that individuals earmark for a campaign.
      </Text>,
      <MethodTable
        key="platforms"
        {...TABLES.withLinks}
        testID="gallery.method-section-table-platforms"
      />,
    ],
    testID: 'gallery.method-section-table',
  },
} as const satisfies Readonly<Record<string, MethodSectionProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
