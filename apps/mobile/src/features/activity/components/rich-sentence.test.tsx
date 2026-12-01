import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { Text } from '@/ui/components/text';
import { typography } from '@/ui/typography';

import { NAME_END, NAME_START, RichSentence, markName, splitMarked } from './rich-sentence';

const DECLARED =
  "\uE000@test_ames\uE001 says they're running for \uE000Fixture County Treasurer\uE001. Not verified.";

describe('RichSentence', () => {
  it('marks names strong', () => {
    const parts = splitMarked(DECLARED);
    expect(parts).toEqual([
      { text: '@test_ames', strong: true },
      { text: " says they're running for ", strong: false },
      { text: 'Fixture County Treasurer', strong: true },
      { text: '. Not verified.', strong: false },
    ]);

    renderWithProviders(
      <Text role="body" testID="probe.sentence">
        <RichSentence parts={parts} />
      </Text>,
    );
    const sentence = screen.getByTestId('probe.sentence');
    // The whole sentence reads as written, with no marker left in it.
    expect(sentence.textContent).toBe(
      "@test_ames says they're running for Fixture County Treasurer. Not verified.",
    );
    expect(sentence.style.fontFamily).toBe(typography.body.style.fontFamily);
    // Only the two names are nested, in the strong face and the sentence's own color.
    const nested = [...sentence.querySelectorAll<HTMLElement>('*')];
    expect(nested.map((name) => name.textContent)).toEqual([
      '@test_ames',
      'Fixture County Treasurer',
    ]);
    for (const name of nested) {
      expect(name.style.fontFamily).toBe(typography.bodyStrong.style.fontFamily);
      expect(name.style.color).toBe(sentence.style.color);
    }
  });

  it('no names', () => {
    const plain = 'Your data export is ready. Download it from Settings within 24 hours.';
    expect(splitMarked(plain)).toEqual([{ text: plain, strong: false }]);
    expect(splitMarked('')).toEqual([]);

    const view = renderWithProviders(
      <Text role="body" testID="probe.sentence">
        <RichSentence parts={splitMarked(plain)} />
      </Text>,
    );
    const sentence = screen.getByTestId('probe.sentence');
    expect(sentence.textContent).toBe(plain);
    expect(sentence.querySelectorAll('*')).toHaveLength(0);
    // No part draws nothing.
    view.rerender(
      <Text role="body" testID="probe.sentence">
        <RichSentence parts={[]} />
      </Text>,
    );
    expect(screen.getByTestId('probe.sentence').textContent).toBe('');
  });

  it('markers inside a value are removed', () => {
    expect(markName('a\uE000b')).toBe('\uE000ab\uE001');
    expect(markName(`${NAME_END}Fixture${NAME_START} Office${NAME_END}`)).toBe(
      `${NAME_START}Fixture Office${NAME_END}`,
    );
    // A value that held a marker is still one name in its sentence.
    expect(splitMarked(`Filing for ${markName('Fixture\uE001 Office')} closes.`)).toEqual([
      { text: 'Filing for ', strong: false },
      { text: 'Fixture Office', strong: true },
      { text: ' closes.', strong: false },
    ]);
  });

  it('a name at either end, and names side by side', () => {
    expect(splitMarked(`${markName('@test_ames')} and ${markName('@test_bell')}`)).toEqual([
      { text: '@test_ames', strong: true },
      { text: ' and ', strong: false },
      { text: '@test_bell', strong: true },
    ]);
    // An empty name leaves no part.
    expect(splitMarked(`Filing for ${markName('')}.`)).toEqual([
      { text: 'Filing for .', strong: false },
    ]);
    // A marker with no partner leaves no marker in a part.
    expect(splitMarked(`one${NAME_END}two`)).toEqual([{ text: 'onetwo', strong: false }]);
    expect(splitMarked(`one${NAME_START}two`)).toEqual([
      { text: 'one', strong: false },
      { text: 'two', strong: true },
    ]);
  });
});
