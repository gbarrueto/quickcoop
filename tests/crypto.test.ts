import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __resetTokenCipherKeyCache, decryptToken, encryptToken } from '../src/lib/server/crypto';

describe('crypto (AES-256-GCM token encryption)', () => {
	const originalKey = process.env.TOKEN_ENCRYPTION_KEY;

	beforeEach(() => {
		__resetTokenCipherKeyCache();
		process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
	});

	afterEach(() => {
		__resetTokenCipherKeyCache();
		if (originalKey === undefined) {
			delete process.env.TOKEN_ENCRYPTION_KEY;
		} else {
			process.env.TOKEN_ENCRYPTION_KEY = originalKey;
		}
	});

	it('round-trips plaintext tokens including empty strings and unicode', () => {
		const samples = [
			'eg1~eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature',
			'',
			'token-with-unicode-🎮-ñ-日本語',
			'a'.repeat(4096)
		];

		for (const plaintext of samples) {
			const encrypted = encryptToken(plaintext);
			expect(encrypted).not.toBe(plaintext);
			expect(decryptToken(encrypted)).toBe(plaintext);
		}
	});

	it('generates a unique random IV on every encryption call', () => {
		const plaintext = 'identical-oauth-refresh-token';
		const first = encryptToken(plaintext);
		const second = encryptToken(plaintext);

		expect(first).not.toBe(second);

		const firstIv = Buffer.from(first, 'base64').subarray(0, 12);
		const secondIv = Buffer.from(second, 'base64').subarray(0, 12);
		expect(firstIv.equals(secondIv)).toBe(false);

		expect(decryptToken(first)).toBe(plaintext);
		expect(decryptToken(second)).toBe(plaintext);
	});

	it('rejects tampered ciphertext, authTag, IV, and truncated payloads', () => {
		const encrypted = encryptToken('super-secret-epic-token');
		const raw = Buffer.from(encrypted, 'base64');

		// Flip a byte in the ciphertext region (after 12-byte IV + 16-byte authTag)
		const tamperedCiphertext = Buffer.from(raw);
		tamperedCiphertext[tamperedCiphertext.length - 1] ^= 0xff;
		expect(() => decryptToken(tamperedCiphertext.toString('base64'))).toThrow();

		// Flip a byte in the authTag region (bytes 12..27)
		const tamperedTag = Buffer.from(raw);
		tamperedTag[12] ^= 0x01;
		expect(() => decryptToken(tamperedTag.toString('base64'))).toThrow();

		// Flip a byte in the IV region (bytes 0..11)
		const tamperedIv = Buffer.from(raw);
		tamperedIv[0] ^= 0x80;
		expect(() => decryptToken(tamperedIv.toString('base64'))).toThrow();

		// Truncated payload shorter than IV + authTag (28 bytes)
		const truncated = raw.subarray(0, 20).toString('base64');
		expect(() => decryptToken(truncated)).toThrow(/too short/i);
	});

	it('supports both 64-char hex and base64 32-byte keys', () => {
		const rawKey = randomBytes(32);
		const plaintext = 'cross-format-key-token';

		// Encrypt with hex key
		__resetTokenCipherKeyCache();
		process.env.TOKEN_ENCRYPTION_KEY = rawKey.toString('hex');
		const encryptedWithHex = encryptToken(plaintext);

		// Decrypt the exact same payload using the equivalent base64 key
		__resetTokenCipherKeyCache();
		process.env.TOKEN_ENCRYPTION_KEY = rawKey.toString('base64');
		expect(decryptToken(encryptedWithHex)).toBe(plaintext);
	});

	it('throws when TOKEN_ENCRYPTION_KEY is missing or has invalid decoded length', () => {
		__resetTokenCipherKeyCache();
		delete process.env.TOKEN_ENCRYPTION_KEY;
		expect(() => encryptToken('secret')).toThrow(/TOKEN_ENCRYPTION_KEY is not set/i);

		__resetTokenCipherKeyCache();
		process.env.TOKEN_ENCRYPTION_KEY = randomBytes(16).toString('base64');
		expect(() => encryptToken('secret')).toThrow(/must decode to 32 bytes/i);

		__resetTokenCipherKeyCache();
		process.env.TOKEN_ENCRYPTION_KEY = randomBytes(48).toString('base64');
		expect(() => encryptToken('secret')).toThrow(/must decode to 32 bytes/i);
	});
});
