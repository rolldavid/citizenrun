import { render, screen } from '@testing-library/react';
import { View } from 'react-native';
import { describe, expect, it } from 'vitest';

import { noSnippet } from './web-attrs';

describe('noSnippet', () => {
  it('answers the nosnippet data set', () => {
    expect(noSnippet()).toStrictEqual({ dataSet: { nosnippet: '' } });
  });

  it('renders the attribute on the web', () => {
    render(<View testID="probe.held" {...noSnippet()} />);
    const view = screen.getByTestId('probe.held');
    expect(view.hasAttribute('data-nosnippet')).toBe(true);
    expect(view.getAttribute('data-nosnippet')).toBe('');
  });
});
