import { memo, useEffect, useState } from 'react';
import { bundledLanguages, codeToHtml, isSpecialLang, type BundledLanguage, type SpecialLanguage } from 'shiki';
import { classNames } from '~/utils/classNames';
import { createScopedLogger } from '~/utils/logger';

import styles from './CodeBlock.module.scss';

const logger = createScopedLogger('CodeBlock');

interface CodeBlockProps {
  className?: string;
  code: string;
  language?: BundledLanguage | SpecialLanguage;
  theme?: 'light-plus' | 'dark-plus';
  disableCopy?: boolean;
}

export const CodeBlock = memo(
  ({ className, code, language = 'plaintext', theme = 'dark-plus', disableCopy = false }: CodeBlockProps) => {
    const [html, setHTML] = useState<string | undefined>(undefined);
    const [copied, setCopied] = useState(false);

    const copyToClipboard = () => {
      if (copied) {
        return;
      }

      navigator.clipboard.writeText(code);

      setCopied(true);

      setTimeout(() => {
        setCopied(false);
      }, 2000);
    };

    useEffect(() => {
      // Fall back to plaintext for any language not in the bundle (advanced builds emit
      // many file types — Dockerfile, cmake, xml, msg, launch — and an unknown lang makes
      // shiki throw a ShikiError that would crash the streamed message render).
      const safeLang: BundledLanguage | SpecialLanguage =
        language && (isSpecialLang(language) || language in bundledLanguages) ? language : 'plaintext';

      if (safeLang !== language) {
        logger.warn(`Unsupported language '${language}', rendering as plaintext`);
      }

      logger.trace(`Language = ${safeLang}`);

      const processCode = async () => {
        try {
          setHTML(await codeToHtml(code, { lang: safeLang, theme }));
        } catch {
          // Last-resort fallback: never let highlighting crash the surrounding message.
          setHTML(await codeToHtml(code, { lang: 'plaintext', theme }).catch(() => undefined));
        }
      };

      processCode();
    }, [code, language, theme]);

    return (
      <div className={classNames('relative group text-left', className)}>
        <div
          className={classNames(
            styles.CopyButtonContainer,
            'bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor absolute top-[10px] right-[10px] rounded-md z-10 text-lg flex items-center justify-center opacity-0 group-hover:opacity-100',
            {
              'rounded-l-0 opacity-100': copied,
            },
          )}
        >
          {!disableCopy && (
            <button
              className={classNames(
                'flex items-center bg-transparent p-[6px] justify-center text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary before:bg-novaArc-elements-background-depth-3 before:rounded-l-md before:text-novaArc-elements-textSecondary before:border-r before:border-novaArc-elements-borderColor',
                {
                  'before:opacity-0': !copied,
                  'before:opacity-100': copied,
                },
              )}
              title="Copy Code"
              onClick={() => copyToClipboard()}
            >
              <div className="i-ph:clipboard-text-duotone"></div>
            </button>
          )}
        </div>
        <div dangerouslySetInnerHTML={{ __html: html ?? '' }}></div>
      </div>
    );
  },
);
