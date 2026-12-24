import type { ShellAccount } from '@/ui/components/account-menu';
import type { ThemeChoice } from '@/ui/theme';

/**
 * Whose shell it is. Only what a person can use is drawn: a visitor has no tab that would send them
 * to sign-in, and nothing but the mark is drawn until it is known who is here.
 */
export type ShellViewer =
  | { kind: 'unknown' }
  | {
      kind: 'visitor';
      /** True on the page that says how the numbers are made: its row is then the active one. */
      onMethodPage: boolean;
      /** Null while that page is not open: its row is then not drawn. */
      onHowWeCount: (() => void) | null;
      onSignUp: () => void;
      onLogIn: () => void;
    }
  | {
      kind: 'account';
      /** Null until the person's own record has loaded: the foot then holds Settings alone. */
      account: ShellAccount | null;
      themeChoice: ThemeChoice;
      /** True on a settings page: its row is then the active one. */
      inSettings: boolean;
      onSettings: () => void;
      onAppearance: () => void;
      onLogOut: () => void;
    };
