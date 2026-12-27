import { globSync } from 'fast-glob';
import fs from 'node:fs/promises';
import { basename } from 'node:path';
import { defineConfig, presetIcons, presetUno, transformerDirectives } from 'unocss';

const iconPaths = globSync('./icons/*.svg');

const collectionName = 'nova-arc';

/**
 * Accent palette source hexes. Kept literal so the alpha palette can be
 * generated below and so variables.scss can seed the default --nova-accent-*
 * RGB triplets. The accent utilities themselves resolve from those CSS
 * variables (see ACCENT_COLORS), so the whole accent can be re-themed at
 * runtime — the under-15 "kids" theme swaps the triplets under
 * `html[data-kids='true']`.
 */
const ACCENT_HEX = {
  DEFAULT: '#A855F7',
  50: '#FAF5FF',
  100: '#F3E8FF',
  200: '#E9D5FF',
  300: '#D8B4FE',
  400: '#C084FC',
  500: '#A855F7',
  600: '#9333EA',
  700: '#7C3AED',
  800: '#6D28D9',
  900: '#4C1D95',
  950: '#3B0764',
};

/** Accent shade resolved from a CSS variable so it can be swapped per theme. */
function accentVar(shade: string): string {
  return `rgb(var(--nova-accent-${shade}) / <alpha-value>)`;
}

const ACCENT_COLORS = {
  DEFAULT: accentVar('500'),
  50: accentVar('50'),
  100: accentVar('100'),
  200: accentVar('200'),
  300: accentVar('300'),
  400: accentVar('400'),
  500: accentVar('500'),
  600: accentVar('600'),
  700: accentVar('700'),
  800: accentVar('800'),
  900: accentVar('900'),
  950: accentVar('950'),
};

const customIconCollection = iconPaths.reduce(
  (acc, iconPath) => {
    const [iconName] = basename(iconPath).split('.');

    acc[collectionName] ??= {};
    acc[collectionName][iconName] = async () => fs.readFile(iconPath, 'utf8');

    return acc;
  },
  {} as Record<string, Record<string, () => Promise<string>>>,
);

const BASE_COLORS = {
  white: '#FFFFFF',
  gray: {
    50: '#FAFAFA',
    100: '#F5F5F5',
    200: '#E5E5E5',
    300: '#D4D4D4',
    400: '#A3A3A3',
    500: '#737373',
    600: '#525252',
    700: '#404040',
    800: '#262626',
    900: '#171717',
    950: '#0A0A0A',
  },
  accent: ACCENT_COLORS,
  green: {
    50: '#F0FDF4',
    100: '#DCFCE7',
    200: '#BBF7D0',
    300: '#86EFAC',
    400: '#4ADE80',
    500: '#22C55E',
    600: '#16A34A',
    700: '#15803D',
    800: '#166534',
    900: '#14532D',
    950: '#052E16',
  },
  orange: {
    50: '#FFFAEB',
    100: '#FEEFC7',
    200: '#FEDF89',
    300: '#FEC84B',
    400: '#FDB022',
    500: '#F79009',
    600: '#DC6803',
    700: '#B54708',
    800: '#93370D',
    900: '#792E0D',
  },
  red: {
    50: '#FEF2F2',
    100: '#FEE2E2',
    200: '#FECACA',
    300: '#FCA5A5',
    400: '#F87171',
    500: '#EF4444',
    600: '#DC2626',
    700: '#B91C1C',
    800: '#991B1B',
    900: '#7F1D1D',
    950: '#450A0A',
  },
};

const COLOR_PRIMITIVES = {
  ...BASE_COLORS,
  alpha: {
    white: generateAlphaPalette(BASE_COLORS.white),
    gray: generateAlphaPalette(BASE_COLORS.gray[900]),
    red: generateAlphaPalette(BASE_COLORS.red[500]),
    accent: generateAlphaPalette(ACCENT_HEX[500]),
  },
};

export default defineConfig({
  shortcuts: {
    'nova-arc-ease-cubic-bezier': 'ease-[cubic-bezier(0.4,0,0.2,1)]',
    'transition-theme': 'transition-[background-color,border-color,color] duration-150 nova-arc-ease-cubic-bezier',
    kdb: 'bg-novaArc-elements-code-background text-novaArc-elements-code-text py-1 px-1.5 rounded-md',
    'max-w-chat': 'max-w-[var(--chat-max-width)]',
  },
  rules: [
    /**
     * This shorthand doesn't exist in Tailwind and we overwrite it to avoid
     * any conflicts with minified CSS classes.
     */
    ['b', {}],
  ],
  theme: {
    colors: {
      ...COLOR_PRIMITIVES,
      novaArc: {
        elements: {
          borderColor: 'var(--nova-arc-elements-borderColor)',
          borderColorActive: 'var(--nova-arc-elements-borderColorActive)',
          background: {
            depth: {
              1: 'var(--nova-arc-elements-bg-depth-1)',
              2: 'var(--nova-arc-elements-bg-depth-2)',
              3: 'var(--nova-arc-elements-bg-depth-3)',
              4: 'var(--nova-arc-elements-bg-depth-4)',
            },
          },
          textPrimary: 'var(--nova-arc-elements-textPrimary)',
          textSecondary: 'var(--nova-arc-elements-textSecondary)',
          textTertiary: 'var(--nova-arc-elements-textTertiary)',
          code: {
            background: 'var(--nova-arc-elements-code-background)',
            text: 'var(--nova-arc-elements-code-text)',
          },
          button: {
            primary: {
              background: 'var(--nova-arc-elements-button-primary-background)',
              backgroundHover: 'var(--nova-arc-elements-button-primary-backgroundHover)',
              text: 'var(--nova-arc-elements-button-primary-text)',
            },
            secondary: {
              background: 'var(--nova-arc-elements-button-secondary-background)',
              backgroundHover: 'var(--nova-arc-elements-button-secondary-backgroundHover)',
              text: 'var(--nova-arc-elements-button-secondary-text)',
            },
            danger: {
              background: 'var(--nova-arc-elements-button-danger-background)',
              backgroundHover: 'var(--nova-arc-elements-button-danger-backgroundHover)',
              text: 'var(--nova-arc-elements-button-danger-text)',
            },
          },
          item: {
            contentDefault: 'var(--nova-arc-elements-item-contentDefault)',
            contentActive: 'var(--nova-arc-elements-item-contentActive)',
            contentAccent: 'var(--nova-arc-elements-item-contentAccent)',
            contentDanger: 'var(--nova-arc-elements-item-contentDanger)',
            backgroundDefault: 'var(--nova-arc-elements-item-backgroundDefault)',
            backgroundActive: 'var(--nova-arc-elements-item-backgroundActive)',
            backgroundAccent: 'var(--nova-arc-elements-item-backgroundAccent)',
            backgroundDanger: 'var(--nova-arc-elements-item-backgroundDanger)',
          },
          actions: {
            background: 'var(--nova-arc-elements-actions-background)',
            code: {
              background: 'var(--nova-arc-elements-actions-code-background)',
            },
          },
          artifacts: {
            background: 'var(--nova-arc-elements-artifacts-background)',
            backgroundHover: 'var(--nova-arc-elements-artifacts-backgroundHover)',
            borderColor: 'var(--nova-arc-elements-artifacts-borderColor)',
            inlineCode: {
              background: 'var(--nova-arc-elements-artifacts-inlineCode-background)',
              text: 'var(--nova-arc-elements-artifacts-inlineCode-text)',
            },
          },
          messages: {
            background: 'var(--nova-arc-elements-messages-background)',
            linkColor: 'var(--nova-arc-elements-messages-linkColor)',
            code: {
              background: 'var(--nova-arc-elements-messages-code-background)',
            },
            inlineCode: {
              background: 'var(--nova-arc-elements-messages-inlineCode-background)',
              text: 'var(--nova-arc-elements-messages-inlineCode-text)',
            },
          },
          icon: {
            success: 'var(--nova-arc-elements-icon-success)',
            error: 'var(--nova-arc-elements-icon-error)',
            primary: 'var(--nova-arc-elements-icon-primary)',
            secondary: 'var(--nova-arc-elements-icon-secondary)',
            tertiary: 'var(--nova-arc-elements-icon-tertiary)',
          },
          preview: {
            addressBar: {
              background: 'var(--nova-arc-elements-preview-addressBar-background)',
              backgroundHover: 'var(--nova-arc-elements-preview-addressBar-backgroundHover)',
              backgroundActive: 'var(--nova-arc-elements-preview-addressBar-backgroundActive)',
              text: 'var(--nova-arc-elements-preview-addressBar-text)',
              textActive: 'var(--nova-arc-elements-preview-addressBar-textActive)',
            },
          },
          terminals: {
            background: 'var(--nova-arc-elements-terminals-background)',
            buttonBackground: 'var(--nova-arc-elements-terminals-buttonBackground)',
          },
          dividerColor: 'var(--nova-arc-elements-dividerColor)',
          loader: {
            background: 'var(--nova-arc-elements-loader-background)',
            progress: 'var(--nova-arc-elements-loader-progress)',
          },
          prompt: {
            background: 'var(--nova-arc-elements-prompt-background)',
          },
          sidebar: {
            dropdownShadow: 'var(--nova-arc-elements-sidebar-dropdownShadow)',
            buttonBackgroundDefault: 'var(--nova-arc-elements-sidebar-buttonBackgroundDefault)',
            buttonBackgroundHover: 'var(--nova-arc-elements-sidebar-buttonBackgroundHover)',
            buttonText: 'var(--nova-arc-elements-sidebar-buttonText)',
          },
          cta: {
            background: 'var(--nova-arc-elements-cta-background)',
            text: 'var(--nova-arc-elements-cta-text)',
          },
        },
      },
    },
  },
  transformers: [transformerDirectives()],
  presets: [
    presetUno({
      dark: {
        light: '[data-theme="light"]',
        dark: '[data-theme="dark"]',
      },
    }),
    presetIcons({
      warn: true,
      collections: {
        ...customIconCollection,
      },
    }),
  ],
});

/**
 * Generates an alpha palette for a given hex color.
 *
 * @param hex - The hex color code (without alpha) to generate the palette from.
 * @returns An object where keys are opacity percentages and values are hex colors with alpha.
 *
 * Example:
 *
 * ```
 * {
 *   '1': '#FFFFFF03',
 *   '2': '#FFFFFF05',
 *   '3': '#FFFFFF08',
 * }
 * ```
 */
function generateAlphaPalette(hex: string) {
  return [1, 2, 3, 4, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].reduce(
    (acc, opacity) => {
      const alpha = Math.round((opacity / 100) * 255)
        .toString(16)
        .padStart(2, '0');

      acc[opacity] = `${hex}${alpha}`;

      return acc;
    },
    {} as Record<number, string>,
  );
}
