import { Suspense } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { Button } from './button';
import { Icon } from './icon';
import { MediaImage } from './media-tap-layer';
import { Pressable } from './pressable';

export type MediaStripProps = {
  /** The chosen photos, in the order chosen; `label` names each: "Photo 2 of 4". */
  items: readonly { id: string; uri: string; label: string }[];
  selectedId: string;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  /** Null when no more may be added: the add cell is not drawn. */
  onAdd: (() => void) | null;
  addLabel: string;
  /** Names the one remove button, for the selected photo: "Remove photo 2". */
  removeLabel: string;
  testID: string;
};

// The room a focus ring takes round a cell: the scroller would cut it at its edge otherwise.
const RING = rule.focus + rule.focusGap;
const SCROLLER: ViewStyle = { margin: -RING };
const ROW: ViewStyle = { flexDirection: 'row', gap: space.x2, padding: RING };
const CELL: ViewStyle = {
  width: size.target,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.small,
  overflow: 'hidden',
};
const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const PHOTO = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
// Inside the cell's own edge, so the strip keeps its measure when the choice moves.
const CHOSEN: ViewStyle = { ...FILL, borderWidth: rule.focus, borderRadius: radius.small };
const REMOVE: ViewStyle = { marginTop: space.x2, alignItems: 'flex-start' };

/**
 * C-MediaStrip: the row of chosen photos under the cropper. Square thumbnails in the order chosen,
 * the selected one outlined in the brand color inside its own edge, then a cell that adds more
 * while more may be added. Nothing is drawn over a photo: the one remove button stands under the
 * strip and removes the selected photo. The order is the order chosen; nothing is dragged.
 */
export function MediaStrip({
  items,
  selectedId,
  onSelect,
  onRemove,
  onAdd,
  addLabel,
  removeLabel,
  testID,
}: MediaStripProps): JSX.Element {
  const theme = useTheme();
  const well = { backgroundColor: theme.color.well };
  return (
    <View>
      <ScrollView
        horizontal={true}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={SCROLLER}
      >
        <View role="list" style={ROW}>
          {items.map((item) => {
            const selected = item.id === selectedId;
            return (
              <View key={item.id} role="listitem">
                <Pressable
                  role="button"
                  label={item.label}
                  state={{ selected }}
                  radius={radius.small}
                  testID={`${testID}-${item.id}`}
                  onPress={() => {
                    onSelect(item.id);
                  }}
                >
                  {/* Until the photo is drawn the cell is the well, as a photo that loads is. */}
                  <View style={[CELL, well]}>
                    <View
                      style={FILL}
                      aria-hidden={true}
                      accessibilityElementsHidden={true}
                      importantForAccessibility="no-hide-descendants"
                    >
                      <Suspense fallback={null}>
                        <MediaImage
                          source={{ uri: item.uri }}
                          recyclingKey={item.id}
                          contentFit="cover"
                          alt=""
                          accessibilityLabel=""
                          style={PHOTO}
                        />
                      </Suspense>
                    </View>
                    {selected ? (
                      <View
                        style={[CHOSEN, { borderColor: theme.color.brand }]}
                        pointerEvents="none"
                      />
                    ) : null}
                  </View>
                </Pressable>
              </View>
            );
          })}
          {onAdd === null ? null : (
            <View role="listitem">
              <Pressable
                role="button"
                label={addLabel}
                radius={radius.small}
                hover="fill"
                testID={`${testID}-add`}
                onPress={onAdd}
              >
                <View style={[CELL, well]}>
                  <Icon name="plus" size="medium" />
                </View>
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>
      <View style={REMOVE}>
        <Button
          variant="quiet"
          size="sm"
          label={removeLabel}
          testID={`${testID}-remove`}
          onPress={() => {
            onRemove(selectedId);
          }}
        />
      </View>
    </View>
  );
}
