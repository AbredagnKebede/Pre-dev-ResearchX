import { ScraperService } from './scraper.service';

jest.mock('playwright', () => ({
  chromium: {
    launch: jest.fn(),
  },
}));

describe('ScraperService', () => {
  const safety = {
    assertSafeHttpUrl: jest.fn(),
  };

  beforeEach(() => {
    safety.assertSafeHttpUrl.mockReset().mockResolvedValue('https://safe.example/');
    global.fetch = jest.fn() as any;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('checks URL safety before Cheerio fetch and blocks redirects', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      headers: { get: jest.fn().mockReturnValue('100') },
      text: jest.fn().mockResolvedValue('<body><nav>skip</nav><main>Hello</main></body>'),
    });

    const result = await new ScraperService(safety as any).scrapeWithCheerio(
      'https://unsafe-input.example',
    );

    expect(safety.assertSafeHttpUrl).toHaveBeenCalledWith('https://unsafe-input.example');
    expect(global.fetch).toHaveBeenCalledWith(
      'https://safe.example/',
      expect.objectContaining({ redirect: 'error' }),
    );
    expect(result).toBe('Hello');
  });

  it('throws before parsing when content-length exceeds the scrape limit', async () => {
    const text = jest.fn();
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      headers: { get: jest.fn().mockReturnValue('2000001') },
      text,
    });

    await expect(
      new ScraperService(safety as any).scrapeWithCheerio('https://example.com'),
    ).rejects.toThrow(/maximum monitoring scrape size/i);
    expect(text).not.toHaveBeenCalled();
  });

  it('throws on non-OK Cheerio responses', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Server Error',
      headers: { get: jest.fn() },
      text: jest.fn(),
    });

    await expect(
      new ScraperService(safety as any).scrapeWithCheerio('https://example.com'),
    ).rejects.toThrow('HTTP 500: Server Error');
  });

  it('parses Cheerio responses when content-length is absent', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      headers: { get: jest.fn().mockReturnValue(null) },
      text: jest.fn().mockResolvedValue('<body>Text only</body>'),
    });

    await expect(
      new ScraperService(safety as any).scrapeWithCheerio('https://example.com'),
    ).resolves.toBe('Text only');
  });

  it('throws after body read when actual response exceeds the scrape limit', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      headers: { get: jest.fn().mockReturnValue('0') },
      text: jest.fn().mockResolvedValue('x'.repeat(2_000_001)),
    });

    await expect(
      new ScraperService(safety as any).scrapeWithCheerio('https://example.com'),
    ).rejects.toThrow(/maximum monitoring scrape size/i);
  });

  it('checks URL safety before Playwright navigation and closes browser', async () => {
    const playwright = await import('playwright');
    const close = jest.fn().mockResolvedValue(undefined);
    const page = {
      goto: jest.fn().mockResolvedValue(undefined),
      content: jest.fn().mockResolvedValue('<html>dynamic</html>'),
      route: jest.fn().mockResolvedValue(undefined),
    };
    (playwright.chromium.launch as jest.Mock).mockResolvedValue({
      newPage: jest.fn().mockResolvedValue(page),
      close,
    });

    const result = await new ScraperService(safety as any).scrapeWithPlaywright(
      'https://input.example',
    );

    expect(safety.assertSafeHttpUrl).toHaveBeenCalledWith('https://input.example');
    expect(page.goto).toHaveBeenCalledWith(
      'https://safe.example/',
      expect.objectContaining({ waitUntil: 'networkidle' }),
    );
    expect(close).toHaveBeenCalled();
    expect(result).toBe('<html>dynamic</html>');
  });

  it('wraps Playwright navigation failures and still closes the browser', async () => {
    const playwright = await import('playwright');
    const close = jest.fn().mockResolvedValue(undefined);
    const page = {
      goto: jest.fn().mockRejectedValue(new Error('timeout')),
      content: jest.fn(),
      route: jest.fn().mockResolvedValue(undefined),
    };
    (playwright.chromium.launch as jest.Mock).mockResolvedValue({
      newPage: jest.fn().mockResolvedValue(page),
      close,
    });

    await expect(
      new ScraperService(safety as any).scrapeWithPlaywright('https://input.example'),
    ).rejects.toThrow('Failed to scrape https://input.example: timeout');
    expect(close).toHaveBeenCalled();
  });

  it('wraps non-Error Playwright failures', async () => {
    const playwright = await import('playwright');
    const close = jest.fn().mockResolvedValue(undefined);
    const page = {
      goto: jest.fn().mockRejectedValue('timeout-string'),
      content: jest.fn(),
      route: jest.fn().mockResolvedValue(undefined),
    };
    (playwright.chromium.launch as jest.Mock).mockResolvedValue({
      newPage: jest.fn().mockResolvedValue(page),
      close,
    });

    await expect(
      new ScraperService(safety as any).scrapeWithPlaywright('https://input.example'),
    ).rejects.toThrow('timeout-string');
  });

  describe('Playwright SSRF redirect guard', () => {
    async function captureRouteHandler(): Promise<(route: any) => Promise<void>> {
      const playwright = await import('playwright');
      const page = {
        goto: jest.fn().mockResolvedValue(undefined),
        content: jest.fn().mockResolvedValue('<html></html>'),
        route: jest.fn().mockResolvedValue(undefined),
      };
      (playwright.chromium.launch as jest.Mock).mockResolvedValue({
        newPage: jest.fn().mockResolvedValue(page),
        close: jest.fn().mockResolvedValue(undefined),
      });

      await new ScraperService(safety as any).scrapeWithPlaywright('https://input.example');
      return page.route.mock.calls[0][1] as (route: any) => Promise<void>;
    }

    function makeRoute(url: string, isNavigation: boolean) {
      const continueFn = jest.fn().mockResolvedValue(undefined);
      const abortFn = jest.fn().mockResolvedValue(undefined);
      const route = {
        request: () => ({ isNavigationRequest: () => isNavigation, url: () => url }),
        continue: continueFn,
        abort: abortFn,
      };
      return { route, continueFn, abortFn };
    }

    it('aborts a navigation that redirects to an unsafe (internal) URL', async () => {
      const handler = await captureRouteHandler();
      safety.assertSafeHttpUrl.mockReset().mockRejectedValue(new Error('private address'));
      const { route, continueFn, abortFn } = makeRoute(
        'https://169.254.169.254/latest/meta-data',
        true,
      );

      await handler(route);

      expect(abortFn).toHaveBeenCalledWith('blockedbyclient');
      expect(continueFn).not.toHaveBeenCalled();
    });

    it('allows a navigation that re-validates as safe', async () => {
      const handler = await captureRouteHandler();
      safety.assertSafeHttpUrl.mockReset().mockResolvedValue('https://safe.example/page');
      const { route, continueFn, abortFn } = makeRoute('https://safe.example/page', true);

      await handler(route);

      expect(continueFn).toHaveBeenCalled();
      expect(abortFn).not.toHaveBeenCalled();
    });

    it('allows non-navigation sub-resource requests without re-validation', async () => {
      const handler = await captureRouteHandler();
      safety.assertSafeHttpUrl.mockReset();
      const { route, continueFn } = makeRoute('https://cdn.example/app.js', false);

      await handler(route);

      expect(continueFn).toHaveBeenCalled();
      expect(safety.assertSafeHttpUrl).not.toHaveBeenCalled();
    });
  });

  it('detects initial and changed content hashes', async () => {
    const service = new ScraperService(safety as any);
    await expect(service.detectChanges('content', null)).resolves.toBe(true);
    await expect(service.detectChanges('content', 'different-hash')).resolves.toBe(true);
  });

  it('can be constructed with the default URL safety service', () => {
    expect(new ScraperService()).toBeInstanceOf(ScraperService);
  });

  it('parses only recent news articles and ignores failed news fetches', async () => {
    const recentDate = new Date();
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        text: jest.fn().mockResolvedValue(`
          <rss><channel><item>
            <title>Recent</title>
            <link>https://news.example/recent</link>
            <pubDate>${recentDate.toUTCString()}</pubDate>
          </item></channel></rss>
        `),
      })
      .mockResolvedValueOnce({ ok: false, text: jest.fn() });

    const articles = await new ScraperService(safety as any).searchNews(['AI', 'ignored']);

    expect(articles).toEqual([
      expect.objectContaining({
        title: 'Recent',
        url: 'https://news.example/recent',
        source: 'Google News',
      }),
    ]);
  });

  it('uses the current date when news RSS omits pubDate', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      text: jest.fn().mockResolvedValue(`
        <rss><channel><item>
          <title>No date</title>
          <link>https://news.example/no-date</link>
        </item></channel></rss>
      `),
    });

    await expect(new ScraperService(safety as any).searchNews(['AI'])).resolves.toEqual([
      expect.objectContaining({ title: 'No date' }),
    ]);
  });

  it('continues news search when one keyword fetch throws', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const recentDate = new Date();
    (global.fetch as jest.Mock)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({
        ok: true,
        text: jest.fn().mockResolvedValue(`
          <rss><channel><item>
            <title>Recovered</title>
            <link>https://news.example/recovered</link>
            <pubDate>${recentDate.toUTCString()}</pubDate>
          </item></channel></rss>
        `),
      });

    const articles = await new ScraperService(safety as any).searchNews(['bad', 'AI']);

    expect(articles).toEqual([
      expect.objectContaining({ title: 'Recovered' }),
    ]);
  });

  it('parses regulatory RSS updates and returns empty for non-OK responses', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        text: jest.fn().mockResolvedValue(`
          <rss><channel><item>
            <title>Regulatory update</title>
            <link>https://reg.example/update</link>
          </item></channel></rss>
        `),
      })
      .mockResolvedValueOnce({ ok: false, text: jest.fn() });

    const service = new ScraperService(safety as any);

    await expect(service.checkRegulatoryUpdates('EU')).resolves.toEqual([
      expect.objectContaining({
        title: 'Regulatory update',
        jurisdiction: 'EU',
      }),
    ]);
    await expect(service.checkRegulatoryUpdates('US')).resolves.toEqual([]);
  });

  it('uses the current date when regulatory RSS omits pubDate', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      text: jest.fn().mockResolvedValue(`
        <rss><channel><item>
          <title>No regulatory date</title>
          <link>https://reg.example/no-date</link>
        </item></channel></rss>
      `),
    });

    await expect(
      new ScraperService(safety as any).checkRegulatoryUpdates('EU'),
    ).resolves.toEqual([expect.objectContaining({ title: 'No regulatory date' })]);
  });

  it('returns empty regulatory updates when fetch throws', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    (global.fetch as jest.Mock).mockRejectedValue(new Error('network'));

    await expect(
      new ScraperService(safety as any).checkRegulatoryUpdates('EU'),
    ).resolves.toEqual([]);
  });
});
