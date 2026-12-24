import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ChevronUpIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M5 14.500l7-7 7 7',
      filled: false,
    },
    props,
  );
