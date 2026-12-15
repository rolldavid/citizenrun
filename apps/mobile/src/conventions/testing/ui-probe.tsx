import type { ComponentType, JSX } from 'react';
import { View } from 'react-native';

import type * as TextModule from '@/ui/components/text';

// C-Text writes neither its role nor its tone into the page, and takes no data attribute to pass
// on. The probe draws each C-Text inside a view that carries both: react-native-web writes a
// `dataSet` member as `data-<name>`, so the view reads `data-text-role` and `data-text-tone`. Mock
// the defining module, `@/ui/components/text`, never `@/ui`: the components import C-Text by its
// own path, and a mock of the barrel would reach none of them.

type ImportOriginal = <M>() => Promise<M>;

/** Data attributes for a probe's element; react-native-web writes them, React Native's types omit them. */
function marked(dataSet: Readonly<Record<string, string>>): object {
  return { dataSet };
}

/** A factory for `vi.mock('@/ui/components/text', probeText)`: C-Text, with its role and tone in the page. */
export async function probeText(importOriginal: ImportOriginal): Promise<typeof TextModule> {
  const actual = await importOriginal<typeof TextModule>();
  const Original = actual.Text;
  function ProbedText(props: TextModule.TextProps): JSX.Element {
    return (
      <View {...marked({ textRole: props.role, textTone: props.tone ?? 'primary' })}>
        <Original {...props} />
      </View>
    );
  }
  return { ...actual, Text: ProbedText };
}

/**
 * A factory for `vi.mock('@/ui/components/<kebab>', probeForbidden('<Name>'))`: the module, with
 * its component drawn inside an element marked `data-forbidden="<Name>"`.
 */
export function probeForbidden(
  name: string,
): (importOriginal: ImportOriginal) => Promise<Record<string, unknown>> {
  return async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    const found = actual[name] as ComponentType<object> | undefined;
    if (found === undefined) {
      throw new Error(`the module exports no ${name}`);
    }
    const Original: ComponentType<object> = found;
    function Forbidden(props: object): JSX.Element {
      return (
        <View {...marked({ forbidden: name })}>
          <Original {...props} />
        </View>
      );
    }
    return { ...actual, [name]: Forbidden };
  };
}

/** Every C-Text drawn under `root`, in document order, with its role, its tone and its text. */
export function textNodes(
  root: ParentNode,
): { el: HTMLElement; role: string; tone: string; text: string }[] {
  return [...root.querySelectorAll<HTMLElement>('[data-text-role]')].map((el) => ({
    el,
    role: el.getAttribute('data-text-role') ?? '',
    tone: el.getAttribute('data-text-tone') ?? '',
    text: el.textContent,
  }));
}
