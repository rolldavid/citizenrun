import { setBackgroundColorAsync } from 'expo-system-ui';
import { createContext, useContext, useEffect, useMemo } from 'react';
import type { JSX, ReactNode } from 'react';
import { useColorScheme, View } from 'react-native';

import { head } from '@/platform/head';

import { StatusBar } from './status-bar';
import { color, gradient, isIssueId, issue, shadow } from './tokens';
import type { ShadowLayer, ShadowName, ThemeColors, ThemeGradients, ThemeName } from './tokens';

export type ThemeChoice = 'system' | 'light' | 'dark';

export type Theme = {
  name: ThemeName;
  color: ThemeColors;
  /** The gradients and shadows of this theme (gradient[name], shadow[name]); glow and elevation do not change with it. */
  gradient: ThemeGradients;
  shadow: Readonly<Record<ShadowName, readonly ShadowLayer[]>>;
  /** The color of an issue in this theme, or null for an id this build does not know. */
  issue(id: string): { fill: string } | null;
  /** Multiplies type sizes and line heights in C-Text. 1 everywhere except the dev routes. */
  textScale: number;
};

export type ThemeProviderProps = {
  /** The person's stored choice. The root layout reads and saves it through the storage platform module. */
  choice: ThemeChoice;
  /** Dev routes only: a text-scale override, from the query parameter textScale. */
  textScale?: number;
  children: ReactNode;
};

const ThemeContext = createContext<Theme | null>(null);

function themeOf(name: ThemeName, textScale: number): Theme {
  return {
    name,
    color: color[name],
    gradient: gradient[name],
    shadow: shadow[name],
    issue: (id) => (isIssueId(id) ? { fill: issue[id][name] } : null),
    textScale,
  };
}

/** Sets the color behind the root view. Where the system refuses, it keeps its own: nothing depends on it. */
async function paintSystemBackground(ground: string): Promise<void> {
  try {
    await setBackgroundColorAsync(ground);
  } catch {
    // dropped
  }
}

/**
 * Publishes the theme and paints the ground under its children: the root view, the status bar, the
 * system background and, on the web, the theme-color meta tag follow it. A theme change is a cut.
 * The innermost provider wins.
 */
export function ThemeProvider({
  choice,
  textScale = 1,
  children,
}: ThemeProviderProps): JSX.Element {
  // The only call of useColorScheme in the app. No scheme, or one that is not dark, is light.
  const system = useColorScheme();
  const name: ThemeName = choice === 'system' ? (system === 'dark' ? 'dark' : 'light') : choice;
  const theme = useMemo<Theme>(() => themeOf(name, textScale), [name, textScale]);
  const ground = theme.color.bg;

  useEffect(() => {
    void paintSystemBackground(ground);
  }, [ground]);

  return (
    <ThemeContext.Provider value={theme}>
      <StatusBar style={name === 'light' ? 'dark' : 'light'} />
      <head.ThemeColor color={ground} text={theme.color.text} />
      <View style={{ flex: 1, backgroundColor: ground }}>{children}</View>
    </ThemeContext.Provider>
  );
}

/**
 * Gives its children the dark theme, whatever the person chose: for a part of the app that is dark in
 * both themes. What they open over themselves is dark too. The window, the status bar, the browser's
 * theme color and the stored choice stay as they are.
 */
export function DarkScope({ children }: { children: ReactNode }): JSX.Element {
  const { textScale } = useTheme();
  const theme = useMemo<Theme>(() => themeOf('dark', textScale), [textScale]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

/** The theme of the nearest ThemeProvider or DarkScope. */
export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (theme === null) {
    throw new Error('useTheme needs a ThemeProvider');
  }
  return theme;
}
