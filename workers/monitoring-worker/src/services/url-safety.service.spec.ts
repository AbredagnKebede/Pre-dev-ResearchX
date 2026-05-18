import { lookup } from 'dns/promises';
import { UrlSafetyService } from './url-safety.service';

jest.mock('dns/promises', () => ({
  lookup: jest.fn(),
}));

const mockedLookup = lookup as jest.MockedFunction<typeof lookup>;

describe('UrlSafetyService', () => {
  let service: UrlSafetyService;

  beforeEach(() => {
    service = new UrlSafetyService();
    mockedLookup.mockReset();
  });

  it('accepts public HTTPS hosts', async () => {
    mockedLookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }] as any);

    await expect(service.assertSafeHttpUrl('https://example.com/path')).resolves.toBe(
      'https://example.com/path',
    );
  });

  it('normalizes away URL fragments after safety checks', async () => {
    mockedLookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }] as any);

    await expect(service.assertSafeHttpUrl('https://example.com/path#secret')).resolves.toBe(
      'https://example.com/path',
    );
  });

  it.each([
    ['http://example.com'],
    ['https://localhost'],
    ['https://app.localhost'],
    ['https://0.0.0.0'],
    ['https://[::1]'],
  ])('rejects unsafe local or non-HTTPS URL %s', async (url) => {
    await expect(service.assertSafeHttpUrl(url)).rejects.toThrow(/https|host|private|local/i);
  });

  it.each([
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.1.1',
    '127.0.0.1',
    '224.0.0.1',
  ])('rejects private IPv4 address %s after DNS lookup', async (address) => {
    mockedLookup.mockResolvedValue([{ address, family: 4 }] as any);

    await expect(service.assertSafeHttpUrl('https://example.com')).rejects.toThrow(
      /private or reserved/i,
    );
  });

  it.each(['::1', 'fc00::1', 'fd12:3456::1', 'fe80::1'])(
    'rejects private IPv6 address %s after DNS lookup',
    async (address) => {
      mockedLookup.mockResolvedValue([{ address, family: 6 }] as any);

      await expect(service.assertSafeHttpUrl('https://example.com')).rejects.toThrow(
        /private or reserved/i,
      );
    },
  );

  it('rejects oversized URLs before DNS resolution', async () => {
    await expect(
      service.assertSafeHttpUrl(`https://example.com/${'a'.repeat(4097)}`),
    ).rejects.toThrow(/maximum length/i);
    expect(mockedLookup).not.toHaveBeenCalled();
  });

  it('rejects unresolved DNS names', async () => {
    mockedLookup.mockRejectedValue(new Error('ENOTFOUND'));

    await expect(service.assertSafeHttpUrl('https://missing.example')).rejects.toThrow(
      /resolve/i,
    );
  });

  it('rejects DNS records that are not valid IP addresses', async () => {
    mockedLookup.mockResolvedValue([{ address: 'not-an-ip', family: 4 }] as any);

    await expect(service.assertSafeHttpUrl('https://example.com')).rejects.toThrow(
      /private or reserved/i,
    );
  });
});
