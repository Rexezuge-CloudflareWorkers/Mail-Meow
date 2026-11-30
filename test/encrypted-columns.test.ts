import { EncryptedDAO, decryptSecret } from '@rexezuge/d1';
import type { D1Queryable, EncryptedEnvelope } from '@rexezuge/d1';
import { createMemoryD1 } from '@rexezuge/testing';
import { describe, expect, it } from 'vitest';
import { OAuth2AccessTokenCacheDAO } from '@mail-meow/backend-data/dao';

/**
 * Ciphertext already in D1 and KV must keep decrypting after the move to the kit's
 * `EncryptedDAO` / `encryptSecret`.
 *
 * `LEGACY` was produced by the repo's previous `encryptData` (the local AES-GCM
 * helper deleted in the SDK adoption: base64 key of 32 bytes, 12-byte IV,
 * `ciphertext || tag` as standard base64) with a fixed key and IV, recovered from
 * git history. The kit's envelope is the same bytes under the names `ciphertext`
 * and `iv`, so no row needs a migration; this test is what proves it, and
 * `test/integration/api/CredentialEnvelope.int.test.ts` proves it again against a
 * real D1.
 */
const LEGACY = {
  key: 'AwoRGB8mLTQ7QklQV15lbHN6gYiPlp2kq7K5wMfO1dw=',
  plain: '{"clientId":"client-123","clientSecret":"secret-xyz","refreshToken":"refresh-abc"}',
  encrypted:
    '63kFgRwrTwHeXxpVM0tyaX2YQX+tLCzUI2OsxJ73KRdIEbbw+MVmjHVoNyS/pAGrhrg5KZ1o0Op6DUh4uqXkKyO8tVr++ogT5xIqS/hoiodBXEgnQDkKANJ7dbjsZSA9SVY=',
  iv: 'BRAbJjE8R1JdaHN+',
};

class ProbeDAO extends EncryptedDAO {
  public openLegacy(envelope: EncryptedEnvelope): Promise<string> {
    return this.open(envelope);
  }

  public sealJsonValue(value: unknown): Promise<EncryptedEnvelope> {
    return this.sealJson(value);
  }
}

describe('legacy ciphertext under the kit envelope', () => {
  it('decrypts a value written by the previous encryptData', async () => {
    await expect(decryptSecret({ ciphertext: LEGACY.encrypted, iv: LEGACY.iv }, LEGACY.key)).resolves.toBe(LEGACY.plain);
  });

  it('reads the same column pair through EncryptedDAO.open', async () => {
    const dao = new ProbeDAO(createMemoryD1().asD1<D1Queryable>(), LEGACY.key);
    await expect(dao.openLegacy({ ciphertext: LEGACY.encrypted, iv: LEGACY.iv })).resolves.toBe(LEGACY.plain);
  });

  it('writes an envelope the same key reads back, with a fresh 12-byte IV each time', async () => {
    const dao = new ProbeDAO(createMemoryD1().asD1<D1Queryable>(), LEGACY.key);
    const first = await dao.sealJsonValue({ a: 1 });
    const second = await dao.sealJsonValue({ a: 1 });
    expect(first.iv).not.toBe(second.iv);
    expect(atob(first.iv)).toHaveLength(12);
    await expect(dao.openLegacy(first)).resolves.toBe('{"a":1}');
  });

  it('fails closed under the wrong key', async () => {
    const other = btoa(String.fromCodePoint(...new Uint8Array(32).fill(9)));
    await expect(decryptSecret({ ciphertext: LEGACY.encrypted, iv: LEGACY.iv }, other)).rejects.toThrow();
  });

  it('reads a cached access token stored by the previous KV shape', async () => {
    const stored = { encryptedAccessToken: LEGACY.encrypted, iv: LEGACY.iv, expiresAt: 4_102_444_800 };
    const kv = { get: async () => stored, put: async () => {}, delete: async () => {} } as unknown as KVNamespace;

    const cached = await new OAuth2AccessTokenCacheDAO(kv, LEGACY.key).getCachedAccessToken('app-1', 60);

    expect(cached?.accessToken).toBe(LEGACY.plain);
  });
});
