import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Checkbox } from './checkbox';
import { Chip } from './chip';
import { useLargerText } from './crowded-beside';
import { SearchField } from './search-field';
import { Skeleton } from './skeleton';
import { Text } from './text';

export type TagPickerProps = {
  query: string;
  onQueryChange: (value: string) => void;
  /** What the search found. The caller leaves out anyone who may not be tagged. */
  results: readonly {
    id: string;
    kind: 'office' | 'person' | 'user';
    /** A small C-OfficeTile or C-Avatar. */
    leading: ReactElement;
    title: string;
    subtitle: string | null;
  }[];
  status: 'idle' | 'loading' | 'ready' | 'empty';
  chosen: readonly { id: string; label: string }[];
  /** The most tags a post holds. */
  max: number;
  onToggle: (id: string) => void;
  /** Called in place of `onToggle` when one more tag would pass `max`. */
  onLimit: () => void;
  emptyText: string;
  /** The search field's hidden label and its placeholder: "Search offices and people". */
  searchLabel: string;
  testID: string;
};

/** How many row skeletons stand for a search that is running. */
const LOADING_ROWS = 3;

const CHOSEN: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  marginBottom: space.x3,
};
const RESULTS: ViewStyle = { marginTop: space.x3 };
// A row is as high as a list row: the checkbox keeps a step of room above and below its label.
const LABEL: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.listRowMin - space.x2 * 2,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };

/**
 * C-TagPicker: tagging offices, candidates and people on a post. The chosen tags stand at the top
 * as small chips, each with its own remove control; under them a search field, and under that what
 * the search found, one checkbox row each. Once `max` tags are chosen a press on another row tells
 * the caller and chooses nothing, so one tag too many never appears. Who may be tagged is the
 * caller's to decide: a row it does not pass is not drawn.
 */
export function TagPicker({
  query,
  onQueryChange,
  results,
  status,
  chosen,
  max,
  onToggle,
  onLimit,
  emptyText,
  searchLabel,
  testID,
}: TagPickerProps): JSX.Element {
  const { t } = useTranslation('common');
  const chosenIds = new Set(chosen.map((tag) => tag.id));
  const full = chosen.length >= max;
  const larger = useLargerText();

  return (
    <View>
      {chosen.length === 0 ? null : (
        <View style={CHOSEN}>
          {chosen.map((tag) => (
            <Chip
              key={tag.id}
              size="sm"
              onSurface={true}
              label={tag.label}
              removeLabel={t('ui.tagPicker.remove', { label: tag.label })}
              testID={`${testID}-chosen-${tag.id}`}
              onRemove={() => {
                onToggle(tag.id);
              }}
            />
          ))}
        </View>
      )}
      <SearchField
        label={searchLabel}
        labelHidden={true}
        placeholder={searchLabel}
        value={query}
        onChangeText={onQueryChange}
        busy={status === 'loading'}
        testID={`${testID}-search`}
      />
      {status === 'loading' ? (
        <View style={RESULTS}>
          {Array.from({ length: LOADING_ROWS }, (_, row) => (
            <Skeleton key={row} shape="row" />
          ))}
        </View>
      ) : null}
      {status === 'empty' ? (
        <View style={RESULTS}>
          <Text role="caption" tone="secondary">
            {emptyText}
          </Text>
        </View>
      ) : null}
      {status === 'ready' ? (
        <View style={RESULTS}>
          {results.map((result) => {
            const isChosen = chosenIds.has(result.id);
            return (
              // Rows are told apart by the room each keeps: no line is drawn between them (D-907).
              <View key={result.id}>
                <Checkbox
                  checked={isChosen}
                  position="end"
                  labelText={
                    result.subtitle === null ? result.title : `${result.title}. ${result.subtitle}`
                  }
                  label={
                    // The checkbox says the row's words; the row under it takes the press, so the
                    // words take none and are read once.
                    <View
                      style={LABEL}
                      pointerEvents="none"
                      aria-hidden={true}
                      accessibilityElementsHidden={true}
                      importantForAccessibility="no-hide-descendants"
                    >
                      {result.leading}
                      <View style={WORDS}>
                        <Text role="label">{result.title}</Text>
                        {result.subtitle === null ? null : (
                          // A person's office stays on one line, as in a list of people.
                          <Text
                            role="caption"
                            tone="secondary"
                            {...(result.kind === 'person' && !larger ? { numberOfLines: 1 } : {})}
                          >
                            {result.subtitle}
                          </Text>
                        )}
                      </View>
                    </View>
                  }
                  testID={`${testID}-${result.kind}`}
                  onChange={() => {
                    // One more than the most is never chosen: the caller is told instead.
                    if (!isChosen && full) {
                      onLimit();
                      return;
                    }
                    onToggle(result.id);
                  }}
                />
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
