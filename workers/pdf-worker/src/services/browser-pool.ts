import puppeteer, { Browser } from 'puppeteer';

let browserPromise: Promise<Browser> | null = null;

export async function getPuppeteerBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = puppeteer
      .launch({
        // Puppeteer v21 maps headless=true to chrome-headless-shell, which is
        // not installed in our dev/runtime setup. "new" uses regular Chrome.
        headless: 'new',
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      })
      .catch((error) => {
        browserPromise = null;
        throw error;
      });
  }

  return browserPromise;
}

export async function closePuppeteerBrowser(): Promise<void> {
  if (!browserPromise) {
    return;
  }

  const browser = await browserPromise;
  browserPromise = null;
  await browser.close();
}

export function resetPuppeteerBrowserForTests(): void {
  browserPromise = null;
}
