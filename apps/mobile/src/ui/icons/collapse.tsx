import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const CollapseIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M19.500 10H14V4.500M14 10l6-6M4.500 14H10v5.500M10 14l-6 6',
      filled: false,
    },
    props,
  );
