import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const PREFIX = 'scrypt';
const N = 16384;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;
const MAX_MEMORY = 64 * 1024 * 1024;

function deriveKey(password: string, salt: Buffer, keyLength: number, costN: number, blockSize: number, parallelism: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, { N: costN, r: blockSize, p: parallelism, maxmem: MAX_MEMORY }, (error, derivedKey) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derivedKey = await deriveKey(password, salt, KEY_LENGTH, N, R, P);
  return [PREFIX, N, R, P, salt.toString('base64url'), derivedKey.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== PREFIX) {
    throw new Error('密码哈希格式无效');
  }
  const costN = Number(parts[1]);
  const blockSize = Number(parts[2]);
  const parallelism = Number(parts[3]);
  if (
    !Number.isInteger(costN) || costN < 2 ||
    !Number.isInteger(blockSize) || blockSize < 1 ||
    !Number.isInteger(parallelism) || parallelism < 1
  ) {
    throw new Error('密码哈希参数无效');
  }
  const saltText = parts[4];
  const hashText = parts[5];
  if (saltText === undefined || hashText === undefined) {
    throw new Error('密码哈希格式无效');
  }
  const salt = Buffer.from(saltText, 'base64url');
  const expected = Buffer.from(hashText, 'base64url');
  if (salt.length === 0 || expected.length === 0) {
    throw new Error('密码哈希格式无效');
  }
  const actual = await deriveKey(password, salt, expected.length, costN, blockSize, parallelism);
  return timingSafeEqual(actual, expected);
}
