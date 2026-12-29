import { lookup, type LookupAddress } from 'node:dns';
import { get } from 'node:https';
import { BlockList, isIPv6, type LookupFunction } from 'node:net';
import { AppError } from '../errors.ts';

export type FetchJson = (link: string, signal: AbortSignal) => Promise<unknown>;

const allowedHosts = [
  'boards-api.greenhouse.io',
  'api.lever.co',
  'api.ashbyhq.com',
];
const timeoutMs = 30_000;
// The largest boards hold over a thousand openings with full descriptions.
const maxBytes = 30 * 1024 * 1024;

const notPublic = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  notPublic.addSubnet(address, prefix, 'ipv4');
}
// Only 2000::/3 is public. Inside it, 6to4 and Teredo can hold an IPv4 address.
const publicIPv6 = new BlockList();
publicIPv6.addSubnet('2000::', 3, 'ipv6');
notPublic.addSubnet('2001::', 32, 'ipv6');
notPublic.addSubnet('2002::', 16, 'ipv6');

export const isPublicAddress = (address: string) =>
  isIPv6(address)
    ? publicIPv6.check(address, 'ipv6') && !notPublic.check(address, 'ipv6')
    : !notPublic.check(address, 'ipv4');

/**
 * Checks the addresses that the connection really uses, so a name cannot
 * resolve to a public address first and to a private one afterwards.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    if (!addresses.every(({ address }) => isPublicAddress(address))) {
      return callback(new Error(`${hostname} is a private address.`), '');
    }
    if (options.all) return callback(null, addresses);
    const [first] = addresses as [LookupAddress];
    callback(null, first.address, first.family);
  });
};

/** Only the three job feeds, over HTTPS on the normal port. */
export function assertFeedUrl(link: string) {
  const url = URL.canParse(link) ? new URL(link) : undefined;
  if (
    url?.protocol !== 'https:' ||
    !allowedHosts.includes(url.hostname) ||
    url.port ||
    url.username ||
    url.password
  ) {
    throw new AppError(400, 'URL_NOT_ALLOWED', 'JobPilot cannot read this.');
  }
  return url;
}

const failed = (message: string) => new AppError(502, 'FEED_FAILED', message);

/** Reads JSON from a public job feed. Redirects are refused, not followed. */
export const fetchPublicJson: FetchJson = (link, signal) =>
  new Promise((resolve, reject) => {
    const url = assertFeedUrl(link);
    const options = {
      lookup: publicLookup,
      headers: { accept: 'application/json' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    };
    const request = get(url, options, (response) => {
      const { statusCode } = response;
      if (statusCode !== 200) {
        request.destroy();
        return reject(
          failed(
            statusCode === 404
              ? 'No public job board has this name.'
              : `The job board answered with status ${statusCode}.`,
          ),
        );
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          request.destroy();
          return reject(failed('The job board sent too much data.'));
        }
        chunks.push(chunk);
      });
      response.on('error', () => reject(failed('The connection broke off.')));
      response.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(failed('The job board sent no valid JSON.'));
        }
      });
    });
    request.on('error', (error) =>
      reject(
        failed(
          error.name === 'TimeoutError' || options.signal.aborted
            ? 'The job board took too long to answer.'
            : `Could not reach the job board: ${error.message.slice(0, 200)}`,
        ),
      ),
    );
  });
