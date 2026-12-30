/**
 * Endings of files that a device can run, or that carry a script which runs as they are opened. The
 * service never sees a file of a private chat, so the device that saves one asks first.
 */
const RUNS: ReadonlySet<string> = new Set(
  (
    'exe msi msix appx com scr pif cpl bat cmd ps1 psm1 vbs vbe wsf wsh hta lnk reg inf dll sys jar jnlp ' +
    'app dmg pkg mpkg command workflow scpt terminal sh bash zsh csh ksh run deb rpm appimage snap ' +
    'flatpak desktop apk aab xapk ipa js mjs cjs jse py pyw rb pl php lua ' +
    'docm dotm xlsm xltm xlam pptm potm ppam ppsm iso img vhd html htm xhtml shtml mht mhtml svg svgz ' +
    'url webloc'
  ).split(' '),
);

// What is drawn as nothing or turns the direction of text (the rule of the names in discussions).
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** The name of a file as it may be shown: in the order its letters have, on one line, with no path. */
export function shownFileName(name: string): string {
  const last = name.split(/[/\\]/u).at(-1) ?? '';
  return last
    .replace(/[^\S\uFEFF]+/gu, ' ')
    .replace(HIDDEN, '')
    .trim();
}

/** Whether a file is a program or a script, by the end of its name. */
export function asksBeforeSaving(name: string): boolean {
  // Some systems leave out spaces and dots at the end of a name, and run what is before them.
  const plain = shownFileName(name).replace(/[. ]+$/u, '');
  const dot = plain.lastIndexOf('.');
  return (
    dot !== -1 &&
    RUNS.has(
      plain
        .slice(dot + 1)
        .trim()
        .toLowerCase(),
    )
  );
}
