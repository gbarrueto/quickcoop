import { BlobNotFoundError, del, put } from '@vercel/blob';
import { randomBytes } from 'node:crypto';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export type StoredImage = {
	url: string;
};

/** Minimal storage contract for uploaded profile images. */
export type ImageStore = {
	/** Stores processed image bytes under a non-predictable key and returns its URL. */
	save(bytes: Buffer, options: { contentType: string; extension: string }): Promise<StoredImage>;
	/** Removes a previously stored image by URL; no-op when already absent. */
	remove(url: string): Promise<void>;
};

export type MemoryImageStore = ImageStore & {
	has(url: string): boolean;
	size(): number;
	urls(): string[];
};

/** Vercel Blob store. Its library takes the credentials from the environment. */
function createVercelBlobImageStore(): ImageStore {
	return {
		async save(bytes, { contentType, extension }) {
			const pathname = `avatars/${randomBytes(16).toString('hex')}.${extension}`;
			const blob = await put(pathname, bytes, {
				access: 'public',
				addRandomSuffix: false,
				allowOverwrite: false,
				contentType,
				cacheControlMaxAge: ONE_YEAR_SECONDS
			});
			return { url: blob.url };
		},
		async remove(url) {
			try {
				await del(url);
			} catch (err) {
				if (err instanceof BlobNotFoundError) return;
				throw err;
			}
		}
	};
}

/**
 * Vercel Blob store when the environment can reach one, or null when uploads are unavailable. A
 * connected store sets only `BLOB_STORE_ID`: the credential is the deployment's own identity, which
 * exists on Vercel and not on a computer. Elsewhere it takes a `BLOB_READ_WRITE_TOKEN`.
 */
export function createEnvImageStore(): ImageStore | null {
	const connected = Boolean(process.env.BLOB_STORE_ID?.trim() && process.env.VERCEL);
	return connected || process.env.BLOB_READ_WRITE_TOKEN?.trim()
		? createVercelBlobImageStore()
		: null;
}

/**
 * In-memory image store for tests and simulated mode. Returns `data:` URLs with a random fragment
 * so `<img>` renders them without network access while each upload keeps a distinct URL.
 */
export function createMemoryImageStore(): MemoryImageStore {
	const entries = new Map<string, Buffer>();
	return {
		async save(bytes, { contentType }) {
			const id = randomBytes(16).toString('hex');
			const url = `data:${contentType};base64,${bytes.toString('base64')}#${id}`;
			entries.set(url, Buffer.from(bytes));
			return { url };
		},
		async remove(url) {
			entries.delete(url);
		},
		has(url) {
			return entries.has(url);
		},
		size() {
			return entries.size;
		},
		urls() {
			return [...entries.keys()];
		}
	};
}
