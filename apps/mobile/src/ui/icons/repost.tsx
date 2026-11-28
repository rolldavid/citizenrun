import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const RepostIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M6.500 11V9.500A2.500 2.500 0 0 1 9 7h9M15.500 4.500 18 7l-2.500 2.500M17.500 13v1.500A2.500 2.500 0 0 1 15 17H6M8.500 19.500 6 17l2.500-2.500',
      filled: false,
    },
    props,
  );
