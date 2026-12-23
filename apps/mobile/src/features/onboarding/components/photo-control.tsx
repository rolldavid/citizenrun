import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OnboardingPhotoViewModel } from '@/features/onboarding/view-models/photo.types';
import { Avatar } from '@/ui/components/avatar';
import { Icon } from '@/ui/components/icon';
import { Progress } from '@/ui/components/progress';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

export type PhotoControlProps = { photo: OnboardingPhotoViewModel['photo'] };

const DISC: ViewStyle = { alignSelf: 'center', marginVertical: space.x2 };
const EMPTY: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: 'center',
  justifyContent: 'center',
};
const UPLOAD: ViewStyle = { marginTop: space.x3, gap: space.x1 };

/**
 * The photo step's control: the photo as others will see it, large and in the middle, or the disc it
 * will fill with a camera on it. While a photo is sent, how much of it has gone.
 */
export function PhotoControl({ photo }: PhotoControlProps): JSX.Element {
  const { t } = useTranslation(['onboarding']);
  const previewUri = photo.status === 'none' ? null : photo.previewUri;
  return (
    <View>
      <View style={DISC}>
        {/* The person has no name yet: the disc says nothing to a screen reader. */}
        <Avatar
          size="candidate"
          wide={true}
          image={previewUri === null ? null : { key: previewUri, url: previewUri }}
          name={null}
          handle={null}
          decorative={true}
        />
        {previewUri === null ? (
          <View style={EMPTY} pointerEvents="none">
            <Icon name="camera" tone="onHero" />
          </View>
        ) : null}
      </View>
      {photo.status === 'uploading' ? (
        <View style={UPLOAD}>
          <Progress
            kind="amount"
            value={photo.sentBytes}
            max={photo.totalBytes}
            label={t('onboarding:photo.uploading')}
          />
          <Text role="caption" tone="secondary" align="center" hidden={true}>
            {t('onboarding:photo.uploading')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
