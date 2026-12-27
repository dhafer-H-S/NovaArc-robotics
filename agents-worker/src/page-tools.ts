import type { Page } from '@cloudflare/puppeteer';
import type { PageElement } from './llm';

/**
 * Tag every interactive element with a stable `data-nova-ref` index and return
 * the list. The agent then acts by ref (we click/type via the attribute), which
 * is far more reliable than pixel coordinates for non-computer-use models.
 */
export async function snapshotElements(page: Page): Promise<{ elements: PageElement[]; summary: string }> {
  return page.evaluate(() => {
    // The evaluate callback runs in the BROWSER context; the worker tsconfig has
    // no DOM lib, so DOM values are typed as `any` on purpose.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const g = globalThis as any;
    const doc = g.document;

    const SELECTOR =
      'a,button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[onclick],[contenteditable="true"]';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const nodes: any[] = Array.from(doc.querySelectorAll(SELECTOR));

    const elements: { ref: number; tag: string; role: string; text: string }[] = [];
    let ref = 0;

    for (const html of nodes) {
      const rect = html.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;

      const style = g.getComputedStyle(html);
      if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') continue;

      const viewportH = doc.documentElement.clientHeight || 800;
      if (rect.bottom < -50 || rect.top > viewportH + 800) continue;

      const tag = String(html.tagName || '').toLowerCase();
      const role = html.getAttribute('role') || tag;

      const label = String(
        html.getAttribute('aria-label') ||
          html.placeholder ||
          html.innerText ||
          html.getAttribute('value') ||
          html.getAttribute('title') ||
          html.getAttribute('name') ||
          '',
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);

      if (!label && tag !== 'input' && tag !== 'textarea' && tag !== 'select') continue;

      html.setAttribute('data-nova-ref', String(ref));
      elements.push({ ref, tag, role, text: label || `(${tag})` });
      ref++;

      if (ref >= 120) break;
    }

    const bodyText = String(doc.body?.innerText || '')
      .replace(/\s+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, 2500);
    const title = doc.title || '';
    const summary = `${title ? `Title: ${title}\n` : ''}${bodyText}`;

    return { elements, summary };
  });
}

/** Click the element previously tagged with the given ref. */
export async function clickRef(page: Page, ref: number): Promise<boolean> {
  const selector = `[data-nova-ref="${ref}"]`;
  try {
    await page.evaluate((sel: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const el = (globalThis as any).document.querySelector(sel);
      el?.scrollIntoView({ block: 'center', inline: 'center' });
    }, selector);
    await page.click(selector, { delay: 20 });
    return true;
  } catch {
    return false;
  }
}

/** Focus the input at ref and type text into it. */
export async function typeRef(page: Page, ref: number, text: string): Promise<boolean> {
  const selector = `[data-nova-ref="${ref}"]`;
  try {
    await page.click(selector, { delay: 20 });
    // Clear any existing value first.
    await page.evaluate((sel: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const el = (globalThis as any).document.querySelector(sel);
      if (el && 'value' in el) el.value = '';
    }, selector);
    await page.keyboard.type(text, { delay: 15 });
    return true;
  } catch {
    return false;
  }
}

/** Capture a JPEG screenshot as base64 (quality-capped for streaming). */
export async function screenshotB64(page: Page): Promise<string | null> {
  try {
    const buf = (await page.screenshot({ type: 'jpeg', quality: 55 })) as unknown as Uint8Array;
    let binary = '';
    for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]);
    return btoa(binary);
  } catch {
    return null;
  }
}
