import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const DocIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M7 3.500h7l4 4V19a1.500 1.500 0 0 1-1.500 1.500h-9.500A1.500 1.500 0 0 1 5.500 19V5A1.500 1.500 0 0 1 7 3.500zM14 3.500V8h4M9 12.500h6M9 16h4',
      filled: false,
    },
    props,
  );
