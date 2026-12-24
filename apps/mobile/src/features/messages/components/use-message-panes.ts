import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size } from '@/ui/tokens';

/**
 * How wide the list of conversations is beside the open one, or null where the two are screens of
 * their own: on a phone, and wherever the pane at the right would be too narrow to read in.
 */
export function useMessagePanes(): { list: number } | null {
  const layout = useBreakpoint();
  if (layout.breakpoint === 'compact') {
    return null;
  }
  const list = layout.breakpoint === 'expanded' ? size.messagesList : size.messagesListMedium;
  return layout.mainWidth - list >= size.besideMin ? { list } : null;
}
