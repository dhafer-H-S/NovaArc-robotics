import type { ITheme } from '@xterm/xterm';

const style = getComputedStyle(document.documentElement);
const cssVar = (token: string) => style.getPropertyValue(token) || undefined;

export function getTerminalTheme(overrides?: ITheme): ITheme {
  return {
    cursor: cssVar('--nova-arc-elements-terminal-cursorColor'),
    cursorAccent: cssVar('--nova-arc-elements-terminal-cursorColorAccent'),
    foreground: cssVar('--nova-arc-elements-terminal-textColor'),
    background: cssVar('--nova-arc-elements-terminal-backgroundColor'),
    selectionBackground: cssVar('--nova-arc-elements-terminal-selection-backgroundColor'),
    selectionForeground: cssVar('--nova-arc-elements-terminal-selection-textColor'),
    selectionInactiveBackground: cssVar('--nova-arc-elements-terminal-selection-backgroundColorInactive'),

    // ansi escape code colors
    black: cssVar('--nova-arc-elements-terminal-color-black'),
    red: cssVar('--nova-arc-elements-terminal-color-red'),
    green: cssVar('--nova-arc-elements-terminal-color-green'),
    yellow: cssVar('--nova-arc-elements-terminal-color-yellow'),
    blue: cssVar('--nova-arc-elements-terminal-color-blue'),
    magenta: cssVar('--nova-arc-elements-terminal-color-magenta'),
    cyan: cssVar('--nova-arc-elements-terminal-color-cyan'),
    white: cssVar('--nova-arc-elements-terminal-color-white'),
    brightBlack: cssVar('--nova-arc-elements-terminal-color-brightBlack'),
    brightRed: cssVar('--nova-arc-elements-terminal-color-brightRed'),
    brightGreen: cssVar('--nova-arc-elements-terminal-color-brightGreen'),
    brightYellow: cssVar('--nova-arc-elements-terminal-color-brightYellow'),
    brightBlue: cssVar('--nova-arc-elements-terminal-color-brightBlue'),
    brightMagenta: cssVar('--nova-arc-elements-terminal-color-brightMagenta'),
    brightCyan: cssVar('--nova-arc-elements-terminal-color-brightCyan'),
    brightWhite: cssVar('--nova-arc-elements-terminal-color-brightWhite'),

    ...overrides,
  };
}
