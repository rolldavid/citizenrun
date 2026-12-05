import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { ConfidenceBadge } from '@/ui/components/confidence-badge';
import { SourceLink } from '@/ui/components/source-link';
import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { sourceDomain, sourceLine } from '@/ui/present';
import type { SourceProof } from '@/ui/present';
import { space } from '@/ui/tokens';

import type { PresentCtx } from './present-run-plan';

type SheetSourceProps = {
  /** The proof of the value; null when nobody knows where it comes from. */
  proof: SourceProof | null;
  t: TFunction;
  ctx: PresentCtx;
  /** Opens the link outside the app. */
  onOpenSource: (url: string) => void;
  testID: string;
};

const LINE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
  rowGap: space.x1,
  paddingVertical: space.x2,
};
const WORDS: ViewStyle = { flexShrink: 1 };

/** "Source not known yet." with the unknown tag, where a value has no proof to show. */
export function SourceUnknown({ t }: { t: TFunction }): JSX.Element {
  return (
    <View style={LINE}>
      <View style={WORDS}>
        <Text role="caption" tone="secondary">
          {t('run:steps.sourceNotKnown')}
        </Text>
      </View>
      <Tag variant="unknown" />
    </View>
  );
}

/**
 * The source row inside one of the plan's sheets. It opens its link outside the app: no sources
 * sheet is laid over a sheet. A proof with no link to open is the same line, and no target.
 */
export function SheetSource({
  proof,
  t,
  ctx,
  onOpenSource,
  testID,
}: SheetSourceProps): JSX.Element {
  if (proof === null) {
    return <SourceUnknown t={t} />;
  }
  const text = sourceLine(proof, t, ctx);
  const url = sourceDomain(proof.sourceUrl) === null ? null : proof.sourceUrl;
  if (url === null) {
    return (
      <View style={LINE} testID={testID}>
        <ConfidenceBadge kind="confidence" level={proof.confidence} />
        <View style={WORDS}>
          <Text role="meta" tone="secondary" selectable={true}>
            {text}
          </Text>
        </View>
      </View>
    );
  }
  return (
    <SourceLink
      confidence={proof.confidence}
      text={text}
      onPress={() => {
        onOpenSource(url);
      }}
      testID={testID}
    />
  );
}
