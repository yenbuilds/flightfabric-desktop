'use strict';

const { VERSION: RELEASE_VERSION } = require('../update/update-manifest');

const MAX_EXTERNAL_URL_LENGTH = 2048;
const RELEASE_HOSTNAME = 'github.com';
const RELEASE_PATH_PREFIXES = [
  '/yenbuilds/flight-fabric/releases',
  '/yenbuilds/flightfabric-desktop/releases',
];

const WEBSITE_HOSTS = new Set([
  'flightfabric.com',
  'www.flightfabric.com',
  'docs.mobiflight.com',
]);

const FIXED_EXTERNAL_URLS = new Set([
  'https://leafletjs.com/',
  'https://www.openstreetmap.org/copyright',
]);

function isReleasePath(pathname) {
  const normalizedPath = pathname.toLowerCase();
  return RELEASE_PATH_PREFIXES.some((prefix) => normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`));
}

function resolveAllowedExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string'
      || !rawUrl
      || rawUrl !== rawUrl.trim()
      || rawUrl.length > MAX_EXTERNAL_URL_LENGTH) {
    return null;
  }

  try {
    const parsed = new URL(rawUrl);
    // Fenix runs its EFB/web MCDU on the same simulator PC. Permit only its
    // fixed loopback entry point; other HTTP URLs remain outside this policy.
    if (parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
      && parsed.port === '8083' && parsed.pathname === '/' && !parsed.username && !parsed.password
      && !parsed.search && !parsed.hash) return parsed.href;
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password || parsed.port) return null;
    const version = parsed.searchParams.get('version');
    if (RELEASE_VERSION.test(version) && parsed.href === `https://www.flightfabric.com/?version=${version}`) {
      return parsed.href;
    }
    if (WEBSITE_HOSTS.has(parsed.hostname)) {
      // The search and hash getters miss a trailing bare ? or #.
      return parsed.href === parsed.origin + parsed.pathname ? parsed.href : null;
    }
    if (parsed.search || parsed.hash) return null;

    if (FIXED_EXTERNAL_URLS.has(parsed.href)) return parsed.href;
    if (parsed.hostname === RELEASE_HOSTNAME && isReleasePath(parsed.pathname)) {
      return parsed.href;
    }
  } catch {
    // Invalid URLs fail closed.
  }

  return null;
}

module.exports = {
  resolveAllowedExternalUrl,
};
