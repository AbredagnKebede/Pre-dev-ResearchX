import puppeteer, { Browser } from 'puppeteer';

let browserPromise: Promise<Browser> | null = null;

export async function getPuppeteerBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = puppeteer
      .launch({
        headless: true,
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
