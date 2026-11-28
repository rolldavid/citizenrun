import type { ColorToken } from '@/ui/tokens';

import type { GroupCardProps } from './group-card';
import type { InteractionPreviewState } from './pressable';
import { Text } from './text';

export const STATES = {
  lines: {
    children: (
      <>
        <Text role="bodyStrong">Sets the county tax roll.</Text>
        <Text role="body" tone="secondary">
          Hears appeals of a property assessment and certifies the roll each July.
        </Text>
      </>
    ),
  },
  oneLine: { children: <Text role="body">Confirm with your election office.</Text> },
} as const satisfies Readonly<Record<string, GroupCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
