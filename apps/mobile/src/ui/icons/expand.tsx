import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ExpandIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M14 4.500h5.500V10M19.500 4.500 13.500 10.500M10 19.500H4.500V14M4.500 19.500l6-6',
      filled: false,
    },
    props,
  );
