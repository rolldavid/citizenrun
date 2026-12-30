import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { EmptyState } from '@/ui/components/empty-state';
import { Skeleton } from '@/ui/components/skeleton';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { CampaignsViewModel } from '../view-models/campaigns.types';

import { CampaignRowWaiting } from './campaign-row-waiting';
import { HEAD, HEAD_WIDE, ROW_ROOM, WAITING_ROWS } from './campaigns-head-shape';
import { CampaignsTitle } from './campaigns-title';
import { errorSentence, useCampaignsT } from './use-campaigns-t';

const PAGE: ViewStyle = { flex: 1, minHeight: 0, overflow: 'hidden' };
const CONTROLS: ViewStyle = { height: size.target, justifyContent: 'center' };
const KINDS: ViewStyle = { width: size.target * 5, maxWidth: '100%' };
const FAILED: ViewStyle = { paddingTop: space.x4 };

/**
 * The page before what draws its list has arrived: its title, and blocks where the search, the kinds
 * and the rows will stand. Code that could not be fetched is said, with a way to try again.
 */
export function CampaignsWaiting({
  exploreHref,
  onRetry,
}: Pick<CampaignsViewModel, 'exploreHref'> & { onRetry: (() => void) | null }): JSX.Element {
  const t = useCampaignsT();
  const compact = useBreakpoint().breakpoint === 'compact';
  return (
    <View style={PAGE}>
      <View style={compact ? HEAD : HEAD_WIDE}>
        <CampaignsTitle exploreHref={exploreHref} />
        {onRetry === null ? (
          <>
            <Skeleton shape="block" height={size.input} />
            <View style={CONTROLS}>
              <View style={KINDS}>
                <Skeleton shape="block" height={size.segmented} />
              </View>
            </View>
          </>
        ) : null}
      </View>
      {onRetry === null ? (
        WAITING_ROWS.map((key) => (
          <View key={key} style={ROW_ROOM}>
            <CampaignRowWaiting />
          </View>
        ))
      ) : (
        <View style={FAILED}>
          <EmptyState
            kind="error"
            title={t('common:states.errorTitle')}
            body={errorSentence(null, t)}
            action={{
              label: t('common:ui.retry'),
              onPress: onRetry,
              testID: 'campaigns.retry',
            }}
          />
        </View>
      )}
    </View>
  );
}
