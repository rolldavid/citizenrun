import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ExternalIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M13 5h6v6M19 5l-8 8M17 14v3.500a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 5 17.500v-9A1.500 1.500 0 0 1 6.500 7H10',
      filled: false,
    },
    props,
  );
