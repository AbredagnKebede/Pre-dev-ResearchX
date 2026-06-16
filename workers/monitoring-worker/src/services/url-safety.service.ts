import { lookup } from 'dns/promises';
import { isIP } from 'net';

import { metrics } from '../../../shared/src/metrics';

const MAX_URL_LENGTH = 2048;

export class UrlSafetyService {
  async assertSafeHttpUrl(rawUrl: string): Promise<string> {
    if (rawUrl.length > MAX_URL_LENGTH) {
      metrics.increment('monitoring_ssrf_block_total', { reason: 'url_too_long' });
      throw new Error('URL exceeds maximum length');
    }

    const url = new URL(rawUrl);
    if (url.protocol !== 'https:') {
      metrics.increment('monitoring_ssrf_block_total', { reason: 'non_https' });
      throw new Error('Only HTTPS monitoring URLs are allowed');
    }

    if (!url.hostname || this.isBlockedHostname(url.hostname)) {
      metrics.increment('monitoring_ssrf_block_total', { reason: 'blocked_hostname' });
      throw new Error('Monitoring URL hostname is not allowed');
    }

    let records;
    try {
      records = await lookup(url.hostname, { all: true, verbatim: true });
    } catch (error) {
      metrics.increment('monitoring_ssrf_block_total', { reason: 'dns_unresolved' });
      throw new Error('Monitoring URL hostname did not resolve', { cause: error });
    }
    if (records.length === 0) {
      metrics.increment('monitoring_ssrf_block_total', { reason: 'dns_unresolved' });
      throw new Error('Monitoring URL hostname did not resolve');
    }

    for (const record of records) {
      if (this.isPrivateAddress(record.address)) {
        metrics.increment('monitoring_ssrf_block_total', { reason: 'private_address' });
        throw new Error('Monitoring URL resolved to a private or reserved address');
      }
    }

    url.hash = '';
    return url.toString();
  }

  private isBlockedHostname(hostname: string): boolean {
    const normalized = hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1');
    return (
      normalized === 'localhost' ||
      normalized.endsWith('.localhost') ||
      normalized === '0.0.0.0' ||
      normalized === '::1'
    );
  }

  private isPrivateAddress(address: string): boolean {
    const version = isIP(address);
    if (version === 4) {
      const parts = address.split('.').map((part) => Number(part));
      const [a = 0, b = 0] = parts;

      return (
        a === 10 ||
        a === 127 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 169 && b === 254) ||
        a === 0 ||
        a >= 224
      );
    }

    if (version === 6) {
      const normalized = address.toLowerCase();
      return (
        normalized === '::1' ||
        normalized.startsWith('fc') ||
        normalized.startsWith('fd') ||
        normalized.startsWith('fe80:') ||
        normalized === '::'
      );
    }

    return true;
  }
}
