import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import {
  X509Certificate, createHash, createPrivateKey, generateKeyPairSync, randomBytes, randomUUID, sign, timingSafeEqual,
} from 'node:crypto';
import { now } from '../time-source';

// Persistent trust for the FlightFabric phone app. The PC keeps one TLS
// identity that phones pin from the pairing code, plus the phones it has
// paired. Phone secrets are stored only as SHA-256 digests. The certificate is
// self-signed and is never a certificate authority: no phone's operating
// system is asked to trust it, so it cannot vouch for any other website.

export const PHONE_APP_MAX_DEVICES = 8;
const IDENTITY_FILE = 'identity.json';
const DEVICES_FILE = 'devices.json';
const PC_ID = /^[a-f0-9]{16}$/;
const DEVICE_ID = /^[a-f0-9]{32}$/;
const SECRET_HASH = /^[a-f0-9]{64}$/;
const LAST_SEEN_RESOLUTION_MS = 10 * 60 * 1000;

export type PhoneAppIdentity = {
  id: string;
  cert: string;
  key: string;
  // SHA-256 of the DER certificate, base64url. The pairing code carries it.
  fingerprint: string;
};
export type PhoneAppPlatform = 'android' | 'ios' | 'other';
export type PhoneAppDevice = {
  id: string;
  name: string;
  platform: PhoneAppPlatform;
  pairedAt: number;
  lastSeenAt: number;
};
type StoredDevice = PhoneAppDevice & { secretHash: string };
type StoredIdentity = { v: 1; id: string; cert: string; key?: string; protectedKey?: string };

// Minimal DER encoding for one self-signed certificate. Node's X509Certificate
// parses and verifies the result before it is used.
function der(tag: number, content: Buffer): Buffer {
  const length = content.length;
  const header = length < 0x80 ? [tag, length]
    : length < 0x100 ? [tag, 0x81, length]
      : length < 0x10000 ? [tag, 0x82, length >> 8, length & 0xff] : null;
  if (!header) throw new Error('Certificate field is too large.');
  return Buffer.concat([Buffer.from(header), content]);
}
const sequence = (...parts: Buffer[]) => der(0x30, Buffer.concat(parts));
const set = (...parts: Buffer[]) => der(0x31, Buffer.concat(parts));
const boolean = (value: boolean) => der(0x01, Buffer.from([value ? 0xff : 0]));
function objectId(value: string): Buffer {
  const [first, second, ...rest] = value.split('.').map(Number);
  const bytes = [first * 40 + second];
  for (const part of rest) {
    const encoded = [part & 0x7f];
    for (let remaining = Math.floor(part / 128); remaining > 0; remaining = Math.floor(remaining / 128)) {
      encoded.unshift((remaining & 0x7f) | 0x80);
    }
    bytes.push(...encoded);
  }
  return der(0x06, Buffer.from(bytes));
}
function unsignedInteger(bytes: Buffer): Buffer {
  let value = bytes;
  while (value.length > 1 && value[0] === 0 && value[1] < 0x80) value = value.subarray(1);
  if (value[0] >= 0x80) value = Buffer.concat([Buffer.from([0]), value]);
  return der(0x02, value);
}
function time(date: Date): Buffer {
  const compact = date.toISOString().slice(0, 19).replace(/[-:T]/g, '') + 'Z';
  const year = date.getUTCFullYear();
  return year >= 1950 && year < 2050
    ? der(0x17, Buffer.from(compact.slice(2), 'ascii'))
    : der(0x18, Buffer.from(compact, 'ascii'));
}

function createCertificate(pcId: string, at: number): { cert: string; key: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const name = sequence(set(sequence(objectId('2.5.4.3'), der(0x0c, Buffer.from(`FlightFabric PC ${pcId}`, 'utf8')))));
  const algorithm = sequence(objectId('1.2.840.10045.4.3.2'));
  const serial = randomBytes(16);
  serial[0] &= 0x7f;
  const extensions = der(0xa3, sequence(
    sequence(objectId('2.5.29.19'), boolean(true), der(0x04, sequence())),
    sequence(objectId('2.5.29.15'), boolean(true), der(0x04, Buffer.from([0x03, 0x02, 0x07, 0x80]))),
    sequence(objectId('2.5.29.37'), der(0x04, sequence(objectId('1.3.6.1.5.5.7.3.1')))),
  ));
  const toBeSigned = sequence(
    der(0xa0, unsignedInteger(Buffer.from([2]))),
    unsignedInteger(serial),
    algorithm,
    name,
    // RFC 5280 99991231235959Z: the phone pins this certificate, so it has no
    // renewal date. Replacing it requires pairing each phone again.
    sequence(time(new Date(at - 86400000)), time(new Date(Date.UTC(9999, 11, 31, 23, 59, 59)))),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensions,
  );
  const signature = sign('sha256', toBeSigned, privateKey);
  const certificate = sequence(toBeSigned, algorithm, der(0x03, Buffer.concat([Buffer.from([0]), signature])));
  const lines = certificate.toString('base64').match(/.{1,64}/g) || [];
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  };
}

// The standalone backend runs outside Electron. Send the key over a pipe to
// Windows DPAPI, never through process arguments, environment variables or logs.
function windowsKey(value: string, protect: boolean, systemRoot = 'C:\\Windows', signal?: AbortSignal): Promise<string> {
  if (!/^[A-Za-z]:[\\/]/.test(systemRoot)) throw new Error('Windows system directory is unavailable.');
  const program = path.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const transform = protect
    ? '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($v),$null,$scope))'
    : '[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($v),$null,$scope))';
  const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); "
    + '$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser; [Console]::Write(' + transform + ')';
  return new Promise((resolve, reject) => {
    const child = execFile(program, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { signal, windowsHide: true, timeout: 15000, maxBuffer: 65536, encoding: 'utf8' }, (error, result) => {
        if (error || !result) reject(new Error('Windows could not unlock or protect the phone app key.'));
        else resolve(result);
      });
    child.stdin?.on('error', () => reject(new Error('Windows key protection is unavailable.')));
    child.stdin?.end(value);
  });
}

// Write a complete file under a temporary name, then rename it into place, or
// link it only when no file exists yet so a concurrent first run keeps one winner.
function publish(file: string, record: unknown, replace: boolean) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx', flush: true });
    if (replace) fs.renameSync(temporary, file);
    else {
      try { fs.linkSync(temporary, file); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
  } finally { fs.rmSync(temporary, { force: true }); }
}

function parseIdentity(text: string): StoredIdentity {
  const record = JSON.parse(text);
  if (!record || record.v !== 1 || !PC_ID.test(record.id) || typeof record.cert !== 'string'
      || (typeof record.key !== 'string' && typeof record.protectedKey !== 'string')) {
    throw new Error('Invalid phone app identity.');
  }
  return record;
}

export async function loadPhoneAppIdentity(directory: string, options: {
  signal?: AbortSignal; windowsSystemRoot?: string;
} = {}): Promise<PhoneAppIdentity> {
  const { signal, windowsSystemRoot } = options;
  signal?.throwIfAborted();
  const file = path.join(directory, IDENTITY_FILE);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  let record: StoredIdentity;
  try {
    record = parseIdentity(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error('The phone app identity could not be read. Reset phone pairing on the PC.');
    }
    const id = randomBytes(8).toString('hex');
    const created = createCertificate(id, now());
    const key = process.platform === 'win32'
      ? { protectedKey: await windowsKey(created.key, true, windowsSystemRoot, signal) }
      : { key: created.key };
    signal?.throwIfAborted();
    publish(file, { v: 1, id, cert: created.cert, ...key }, false);
    // Another start may have published its identity first. Always use the winner.
    record = parseIdentity(fs.readFileSync(file, 'utf8'));
  }
  const key = record.protectedKey
    ? await windowsKey(record.protectedKey, false, windowsSystemRoot, signal)
    : record.key;
  signal?.throwIfAborted();
  const certificate = new X509Certificate(record.cert);
  if (!key || certificate.ca || !certificate.verify(certificate.publicKey)
      || !certificate.checkPrivateKey(createPrivateKey(key))) {
    throw new Error('The phone app identity is damaged. Reset phone pairing on the PC.');
  }
  return {
    id: record.id,
    cert: record.cert,
    key,
    fingerprint: createHash('sha256').update(certificate.raw).digest('base64url'),
  };
}

// Phones pinned the removed certificate, so their pairing goes with it.
export function resetPhoneAppTrust(directory: string) {
  fs.rmSync(path.join(directory, IDENTITY_FILE), { force: true });
  fs.rmSync(path.join(directory, DEVICES_FILE), { force: true });
}

const digest = (secret: string) => createHash('sha256').update(secret, 'utf8').digest('hex');

function validDevice(value: unknown): value is StoredDevice {
  const device = value as StoredDevice;
  return Boolean(device) && DEVICE_ID.test(device.id) && SECRET_HASH.test(device.secretHash)
    && typeof device.name === 'string' && device.name.length > 0 && device.name.length <= 40
    && ['android', 'ios', 'other'].includes(device.platform)
    && Number.isFinite(device.pairedAt) && Number.isFinite(device.lastSeenAt);
}

export function createPhoneAppDeviceStore(directory: string, pcId: string) {
  const file = path.join(directory, DEVICES_FILE);
  let devices: StoredDevice[] = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    // A record written for another identity belongs to phones that pinned it.
    if (parsed?.v === 1 && parsed.pc === pcId && Array.isArray(parsed.devices)) {
      devices = parsed.devices.filter(validDevice).slice(0, PHONE_APP_MAX_DEVICES);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Paired phones could not be read.');
  }
  function save(next: StoredDevice[]) {
    publish(file, { v: 1, pc: pcId, devices: next }, true);
    devices = next;
  }
  return {
    list(): PhoneAppDevice[] {
      return devices.map(({ id, name, platform, pairedAt, lastSeenAt }) => ({ id, name, platform, pairedAt, lastSeenAt }));
    },
    has: (id: string) => devices.some(device => device.id === id),
    add(name: string, platform: PhoneAppPlatform, replaceId?: string): { id: string; secret: string } | null {
      const retained = devices.filter(device => device.id !== replaceId);
      if (retained.length >= PHONE_APP_MAX_DEVICES) return null;
      const id = randomBytes(16).toString('hex');
      const secret = randomBytes(32).toString('base64url');
      const at = now();
      save([...retained, { id, name, platform, secretHash: digest(secret), pairedAt: at, lastSeenAt: at }]);
      return { id, secret };
    },
    authenticate(id: unknown, secret: unknown): boolean {
      const device = typeof id === 'string' ? devices.find(entry => entry.id === id) : undefined;
      if (!device || typeof secret !== 'string' || secret.length < 16 || secret.length > 128) return false;
      return timingSafeEqual(Buffer.from(digest(secret), 'hex'), Buffer.from(device.secretHash, 'hex'));
    },
    // Recorded at coarse resolution so reconnects do not rewrite the file.
    touch(id: string) {
      const at = now();
      const device = devices.find(entry => entry.id === id);
      if (!device || at - device.lastSeenAt < LAST_SEEN_RESOLUTION_MS) return;
      save(devices.map(entry => entry.id === id ? { ...entry, lastSeenAt: at } : entry));
    },
    remove(id: string): boolean {
      if (!devices.some(device => device.id === id)) return false;
      save(devices.filter(device => device.id !== id));
      return true;
    },
  };
}
