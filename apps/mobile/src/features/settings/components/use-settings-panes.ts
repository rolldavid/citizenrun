import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

/** How the settings list and the page beside it stand: the list's width and the gap between them. */
export type SettingsPanes = { list: number; gap: number };

/**
 * The two panes of Settings, or null where the list and a page are screens of their own: on a
 * phone, and wherever the page beside the list would be too narrow to read in.
 */
export function useSettingsPanes(): SettingsPanes | null {
  const layout = useBreakpoint();
  if (layout.breakpoint === 'compact') {
    return null;
  }
  const panes =
    layout.breakpoint === 'expanded'
      ? { list: size.settingsList, gap: size.columnGap }
      : { list: size.settingsListMedium, gap: space.x6 };
  const rest = layout.mainWidth - panes.list - panes.gap - 2 * layout.gutter;
  return rest >= size.besideMin ? panes : null;
}
