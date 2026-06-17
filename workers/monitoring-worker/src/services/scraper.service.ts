import * as crypto from 'crypto';

import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';

import { createLogger } from '../../../shared/src/logger';

import { UrlSafetyService } from './url-safety.service';

const logger = createLogger('monitoring-worker');

export interface NewsArticle {
  title: string;
  url: string;
  publishedAt: Date;
  source: string;
}

export interface RegulatoryUpdate {
  title: string;
  url: string;
  publishedAt: Date;
  jurisdiction: string;
}

export class ScraperService {
  constructor(private readonly urlSafety = new UrlSafetyService()) {}

  async scrapeWithPlaywright(url: string): Promise<string> {
    const safeUrl = await this.urlSafety.assertSafeHttpUrl(url);
    const playwright = await import('playwright');
    const browser = await playwright.chromium.launch({ headless: true });
    const page = await browser.newPage();

    // SSRF guard for the browser path: page.goto follows redirects by default,
    // so re-validate every main-frame navigation (the initial URL AND any redirect
    // hop) through UrlSafetyService and abort unsafe ones. Without this a safe URL
    // could 3xx-redirect to an internal/metadata address. Non-navigation requests
    // (sub-resources needed to render JS-heavy pages) are allowed through.
    await page.route('**/*', async (route) => {
      const request = route.request();
      if (!request.isNavigationRequest()) {
        await route.continue();
        return;
      }
      try {
        await this.urlSafety.assertSafeHttpUrl(request.url());
        await route.continue();
      } catch {
        await route.abort('blockedbyclient');
      }
    });

    try {
      await page.goto(safeUrl, { waitUntil: 'networkidle', timeout: 30000 });
      const content = await page.content();
      await browser.close();
      return content;
    } catch (error) {
      await browser.close();
      throw new Error(`Failed to scrape ${url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async scrapeWithCheerio(url: string): Promise<string> {
    const safeUrl = await this.urlSafety.assertSafeHttpUrl(url);
    const response = await fetch(safeUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > 2_000_000) {
      throw new Error('Response exceeds maximum monitoring scrape size');
    }

    const html = await response.text();
    if (html.length > 2_000_000) {
      throw new Error('Response exceeds maximum monitoring scrape size');
    }

    const $ = cheerio.load(html);
    
    $('script, style, nav, header, footer').remove();
    return $('body').text().trim();
  }

  async detectChanges(currentContent: string, previousHash: string | null): Promise<boolean> {
    if (!previousHash) {
      return true;
    }

    const currentHash = crypto
      .createHash('sha256')
      .update(currentContent)
      .digest('hex');

    return currentHash !== previousHash;
  }

  async searchNews(keywords: string[]): Promise<NewsArticle[]> {
    const articles: NewsArticle[] = [];

    for (const keyword of keywords) {
      try {
        const query = encodeURIComponent(keyword);
        const url = `https://news.google.com/rss/search?q=${query}&hl=en-US&gl=US&ceid=US:en`;

        const response = await fetch(url, {
          signal: AbortSignal.timeout(10000),
        });

        if (!response.ok) continue;

        const xml = await response.text();
        const $ = cheerio.load(xml, { xmlMode: true });

        $('item').each((_index: number, elem: AnyNode) => {
          const title = $(elem).find('title').text();
          const link = $(elem).find('link').text();
          const pubDate = $(elem).find('pubDate').text();

          if (title && link) {
            articles.push({
              title,
              url: link,
              publishedAt: pubDate ? new Date(pubDate) : new Date(),
              source: 'Google News',
            });
          }
        });
      } catch (error) {
        logger.error('Failed to search news for keyword', {
          keyword,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const oneDayAgo = new Date();
    oneDayAgo.setDate(oneDayAgo.getDate() - 1);

    return articles.filter((article) => article.publishedAt >= oneDayAgo);
  }

  async checkRegulatoryUpdates(jurisdiction: string): Promise<RegulatoryUpdate[]> {
    const updates: RegulatoryUpdate[] = [];

    try {
      const searchQuery = encodeURIComponent(`${jurisdiction} regulatory updates`);
      const url = `https://news.google.com/rss/search?q=${searchQuery}&hl=en-US&gl=US&ceid=US:en`;

      const response = await fetch(url, {
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        return updates;
      }

      const xml = await response.text();
      const $ = cheerio.load(xml, { xmlMode: true });

      $('item').each((_index: number, elem: AnyNode) => {
        const title = $(elem).find('title').text();
        const link = $(elem).find('link').text();
        const pubDate = $(elem).find('pubDate').text();

        if (title && link) {
          updates.push({
            title,
            url: link,
            publishedAt: pubDate ? new Date(pubDate) : new Date(),
            jurisdiction,
          });
        }
      });
    } catch (error) {
      logger.error('Failed to check regulatory updates', {
        jurisdiction,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return updates;
  }
}
