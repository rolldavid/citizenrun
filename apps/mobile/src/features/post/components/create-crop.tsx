import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { CreateViewModel } from '@/features/post/view-models/create.types';
import { LazyCropper } from '@/ui/components/lazy-media-input';
import { MediaStrip } from '@/ui/components/media-strip';
import { space } from '@/ui/tokens';

import { presentStrip } from './present-create';
import { usePostT } from './use-post-t';

const STRIP: ViewStyle = { paddingTop: space.x4 };

/**
 * The cropper of the selected photo. Each photo has a cropper of its own, so what was moved under
 * one frame never shows under another, and a photo that is selected again starts from its crop.
 */
export function CropStage({
  vm,
  selectedId,
}: {
  vm: CreateViewModel;
  selectedId: string | null;
}): JSX.Element | null {
  const item = vm.media.find((each) => each.id === selectedId);
  if (item === undefined) {
    return null;
  }
  return (
    <LazyCropper
      key={item.id}
      image={{ uri: item.previewUri, width: item.width, height: item.height }}
      ratio={vm.ratio}
      initialCrop={item.crop}
      onRatioChange={vm.onRatioChange}
      onChange={(crop) => {
        vm.onCropChange(item.id, crop);
      }}
      testID="post.cropper"
    />
  );
}

/** The chosen photos under the cropper: one is selected, and the one button removes it. */
export function CropStrip({
  vm,
  selectedId,
  onSelect,
}: {
  vm: CreateViewModel;
  selectedId: string | null;
  onSelect: (id: string) => void;
}): JSX.Element | null {
  const { t } = usePostT();
  if (selectedId === null) {
    return null;
  }
  return (
    <View style={STRIP}>
      <MediaStrip
        {...presentStrip(vm.media, selectedId, t)}
        selectedId={selectedId}
        onSelect={onSelect}
        onRemove={vm.onRemoveMedia}
        onAdd={vm.onAddMore}
        testID="post.media-strip"
      />
    </View>
  );
}
