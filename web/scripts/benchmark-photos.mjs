// Keeps the benchmark's real photos in the repository sealed: `encrypt` turns benchmark/plain/ into benchmark/photos/, `decrypt` the reverse.
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
// Stated, so a shortened tag is refused instead of being accepted as a weaker one.
const TAG_LENGTH = { authTagLength: TAG_BYTES };
/** What a sealed file's name ends with, after the photo's own name. */
export const SEALED_SUFFIX = '.enc';

/** A new key, as the line the key file holds. */
export function newKey() {
  return `${randomBytes(KEY_BYTES).toString('hex')}\n`;
}

/** The key a key file's text stands for; throws when it is not 32 bytes of hex. */
export function parseKey(text) {
  const key = Buffer.from(text.trim(), 'hex');
  if (key.length !== KEY_BYTES)
    throw new RangeError(`The key must be ${KEY_BYTES} bytes of hex.`);
  return key;
}

/** `plain` sealed with `key` as IV, tag, ciphertext; the IV follows from the content, so the same photo always seals to the same bytes. */
export function seal(key, plain) {
  const iv = createHmac('sha256', key)
    .update(plain)
    .digest()
    .subarray(0, IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, TAG_LENGTH);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

/** The bytes `seal` was given; throws when `sealed` was made with another key or changed since. */
export function open(key, sealed) {
  const iv = sealed.subarray(0, IV_BYTES);
  const tag = sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, iv, TAG_LENGTH).setAuthTag(
    tag,
  );
  return Buffer.concat([
    decipher.update(sealed.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]);
}

/** Every file under `directory`, as paths relative to it, sorted. */
function filesUnder(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort();
}

function writeInto(directory, name, bytes) {
  const target = join(directory, name);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
}

/** Seals every file under `plainDirectory` into `sealedDirectory`, keeping the folders; returns the names it wrote. */
export function encryptDirectory(key, { plainDirectory, sealedDirectory }) {
  return filesUnder(plainDirectory).map((name) => {
    const sealed = seal(key, readFileSync(join(plainDirectory, name)));
    writeInto(sealedDirectory, `${name}${SEALED_SUFFIX}`, sealed);
    return name;
  });
}

/** Opens every sealed file under `sealedDirectory` into `plainDirectory`, keeping the folders; returns the names it wrote. */
export function decryptDirectory(key, { plainDirectory, sealedDirectory }) {
  return filesUnder(sealedDirectory)
    .filter((name) => name.endsWith(SEALED_SUFFIX))
    .map((sealedName) => {
      const name = sealedName.slice(0, -SEALED_SUFFIX.length);
      const plain = open(key, readFileSync(join(sealedDirectory, sealedName)));
      writeInto(plainDirectory, name, plain);
      return name;
    });
}

const COMMANDS = { encrypt: encryptDirectory, decrypt: decryptDirectory };

// Run as `npm run benchmark:photos -- encrypt|decrypt`; imported, for its test, it only exports.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = COMMANDS[process.argv[2]];
  if (!command) {
    console.error('Usage: npm run benchmark:photos -- encrypt|decrypt');
    process.exit(1);
  }
  const benchmark = resolve(fileURLToPath(import.meta.url), '../../benchmark');
  const keyFile = join(benchmark, 'photos.key');
  if (!existsSync(keyFile)) writeFileSync(keyFile, newKey());
  const names = command(parseKey(readFileSync(keyFile, 'utf8')), {
    plainDirectory: join(benchmark, 'plain'),
    sealedDirectory: join(benchmark, 'photos'),
  });
  console.log(`${process.argv[2]}: ${names.length} files`);
}
