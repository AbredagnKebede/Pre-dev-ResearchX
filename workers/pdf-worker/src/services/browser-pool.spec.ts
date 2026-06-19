const browserMock = {
  close: jest.fn().mockResolvedValue(undefined),
};

const launchMock = jest.fn().mockResolvedValue(browserMock);

jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: launchMock,
  },
}));

import {
  closePuppeteerBrowser,
  getPuppeteerBrowser,
  resetPuppeteerBrowserForTests,
} from './browser-pool';

describe('browser pool', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetPuppeteerBrowserForTests();
  });

  it('reuses a single browser instance across calls', async () => {
    const first = await getPuppeteerBrowser();
    const second = await getPuppeteerBrowser();

    expect(first).toBe(second);
    expect(launchMock).toHaveBeenCalledTimes(1);
    expect(launchMock).toHaveBeenCalledWith({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
  });

  it('closes and clears the pooled browser', async () => {
    await getPuppeteerBrowser();
    await closePuppeteerBrowser();
    await getPuppeteerBrowser();

    expect(browserMock.close).toHaveBeenCalledTimes(1);
    expect(launchMock).toHaveBeenCalledTimes(2);
  });

  it('is a no-op when closing with no pooled browser', async () => {
    await expect(closePuppeteerBrowser()).resolves.toBeUndefined();
    expect(browserMock.close).not.toHaveBeenCalled();
  });

  it('clears failed launches so a later call can retry', async () => {
    launchMock
      .mockRejectedValueOnce(new Error('chrome unavailable'))
      .mockResolvedValueOnce(browserMock);

    await expect(getPuppeteerBrowser()).rejects.toThrow('chrome unavailable');
    await expect(getPuppeteerBrowser()).resolves.toBe(browserMock);

    expect(launchMock).toHaveBeenCalledTimes(2);
  });
});
