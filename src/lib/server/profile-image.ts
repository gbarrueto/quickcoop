import { and, eq, isNull, ne, or } from 'drizzle-orm';
import type { ProfileImageSource } from '$lib/types';
import { user as userTable } from './db/schema';
import type { ServerDeps } from './deps';
import { DomainError } from './errors';

export const PROFILE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
export const PROFILE_IMAGE_MAX_REQUEST_BYTES = PROFILE_IMAGE_MAX_BYTES + 64 * 1024;
export const PROFILE_IMAGE_SIZE = 256;
export const PROFILE_IMAGE_MAX_INPUT_PIXELS = 25_000_000;
export const PROFILE_IMAGE_MAX_DIMENSION = 10_000;
export const PROFILE_IMAGE_FIELD_NAME = 'file';
const PROFILE_IMAGE_WEBP_QUALITY = 82;
const CAS_MAX_ATTEMPTS = 5;

type AllowedFormat = 'jpeg' | 'png' | 'webp';

function errorSummary(err: unknown): string {
	return err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error';
}

export function parseProfileImageSource(
	value: string | null | undefined
): ProfileImageSource | null {
	return value === 'steam' || value === 'upload' ? value : null;
}

function detectImageMagic(buffer: Buffer): AllowedFormat | null {
	if (buffer.byteLength >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
		return 'jpeg';
	}
	if (
		buffer.byteLength >= 8 &&
		buffer[0] === 0x89 &&
		buffer[1] === 0x50 &&
		buffer[2] === 0x4e &&
		buffer[3] === 0x47 &&
		buffer[4] === 0x0d &&
		buffer[5] === 0x0a &&
		buffer[6] === 0x1a &&
		buffer[7] === 0x0a
	) {
		return 'png';
	}
	if (
		buffer.byteLength >= 12 &&
		buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
		buffer.subarray(8, 12).toString('ascii') === 'WEBP'
	) {
		return 'webp';
	}
	return null;
}

function tooLargeError(): DomainError {
	return new DomainError(
		413,
		'profile_image_too_large',
		'The image is too large. Use a file under 3 MB.'
	);
}

function missingError(): DomainError {
	return new DomainError(400, 'profile_image_missing', 'Choose an image to upload.');
}

/**
 * Reads the multipart `file` field while enforcing byte limits before buffering the entire body,
 * even when `Content-Length` is missing or understated.
 */
export async function readProfileImageUpload(request: Request): Promise<Buffer> {
	const contentType = request.headers.get('content-type') ?? '';
	if (!contentType.toLowerCase().includes('multipart/form-data')) {
		throw missingError();
	}

	const rawLength = request.headers.get('content-length')?.trim();
	if (rawLength && /^\d+$/.test(rawLength)) {
		if (Number(rawLength) > PROFILE_IMAGE_MAX_REQUEST_BYTES) {
			throw tooLargeError();
		}
	}

	if (!request.body) throw missingError();

	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			totalBytes += value.byteLength;
			if (totalBytes > PROFILE_IMAGE_MAX_REQUEST_BYTES) {
				await reader.cancel().catch(() => {});
				throw tooLargeError();
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}

	if (totalBytes === 0) throw missingError();

	const cappedBody = Buffer.concat(chunks, totalBytes);
	let formData: FormData;
	try {
		formData = await new Request('http://localhost/upload', {
			method: 'POST',
			headers: { 'content-type': contentType },
			body: cappedBody
		}).formData();
	} catch {
		throw missingError();
	}

	const entry = formData.get(PROFILE_IMAGE_FIELD_NAME);
	if (!(entry instanceof File) || entry.size === 0) {
		throw missingError();
	}
	if (entry.size > PROFILE_IMAGE_MAX_BYTES) {
		throw tooLargeError();
	}

	const fileBuffer = Buffer.from(await entry.arrayBuffer());
	if (fileBuffer.byteLength === 0) throw missingError();
	if (fileBuffer.byteLength > PROFILE_IMAGE_MAX_BYTES) throw tooLargeError();
	return fileBuffer;
}

/**
 * Validates raw image bytes by content (JPEG/PNG/WebP, non-animated, bounded dimensions) and
 * produces a square WebP with EXIF orientation applied and all metadata stripped.
 */
export async function processProfileImage(input: Buffer): Promise<Buffer> {
	if (input.byteLength === 0) throw missingError();
	if (input.byteLength > PROFILE_IMAGE_MAX_BYTES) throw tooLargeError();

	const magic = detectImageMagic(input);
	if (!magic) {
		throw new DomainError(400, 'profile_image_invalid_type', 'Use a JPEG, PNG, or WebP image.');
	}

	try {
		// Loaded on use: its native library would slow the cold start of every other route.
		const { default: sharp } = await import('sharp');
		const metadata = await sharp(input, {
			limitInputPixels: PROFILE_IMAGE_MAX_INPUT_PIXELS,
			failOn: 'error'
		}).metadata();

		if (metadata.format !== magic) {
			throw new DomainError(400, 'profile_image_invalid_type', 'Use a JPEG, PNG, or WebP image.');
		}
		if ((metadata.pages ?? 1) > 1) {
			throw new DomainError(
				400,
				'profile_image_animated',
				'Animated images are not supported. Use a static JPEG, PNG, or WebP image.'
			);
		}

		const width = metadata.width ?? 0;
		const height = metadata.height ?? 0;
		if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
			throw new DomainError(
				400,
				'profile_image_invalid',
				'Could not read this image. Try another JPEG, PNG, or WebP file.'
			);
		}
		if (
			width > PROFILE_IMAGE_MAX_DIMENSION ||
			height > PROFILE_IMAGE_MAX_DIMENSION ||
			width * height > PROFILE_IMAGE_MAX_INPUT_PIXELS
		) {
			throw new DomainError(
				400,
				'profile_image_too_large_dimensions',
				'The image dimensions are too large.'
			);
		}

		// Without `keepMetadata()`, sharp strips EXIF/GPS/XMP/IPTC; `rotate()` bakes EXIF orientation into pixels.
		return await sharp(input, {
			limitInputPixels: PROFILE_IMAGE_MAX_INPUT_PIXELS,
			failOn: 'error',
			sequentialRead: true
		})
			.rotate()
			.resize(PROFILE_IMAGE_SIZE, PROFILE_IMAGE_SIZE, { fit: 'cover', position: 'centre' })
			.webp({ quality: PROFILE_IMAGE_WEBP_QUALITY })
			.toBuffer();
	} catch (err) {
		if (err instanceof DomainError) throw err;
		if (err instanceof Error && /pixel limit/i.test(err.message)) {
			throw new DomainError(
				400,
				'profile_image_too_large_dimensions',
				'The image dimensions are too large.'
			);
		}
		throw new DomainError(
			400,
			'profile_image_invalid',
			'Could not read this image. Try another JPEG, PNG, or WebP file.'
		);
	}
}

async function safeRemoveBlob(
	deps: ServerDeps,
	url: string | null,
	context: string
): Promise<void> {
	if (!url || !deps.imageStore) return;
	await deps.imageStore.remove(url).catch((err: unknown) => {
		console.error(`[${context}] failed to delete profile image:`, errorSummary(err));
	});
}

type SwapResult =
	| { ok: true; previousUrl: string | null; previousSource: ProfileImageSource | null }
	| { ok: false; reason: 'missing' | 'conflict' };

/**
 * Atomically updates a user's profile image columns via compare-and-swap so concurrent writes each
 * learn the exact previous URL they replaced and can clean it up without leaving orphans.
 */
async function swapProfileImage(
	deps: ServerDeps,
	userId: string,
	nextUrl: string | null,
	nextSource: ProfileImageSource | null
): Promise<SwapResult> {
	await deps.ready();
	for (let attempt = 0; attempt < CAS_MAX_ATTEMPTS; attempt += 1) {
		const current = await deps.db
			.select({
				url: userTable.profileImageUrl,
				source: userTable.profileImageSource
			})
			.from(userTable)
			.where(eq(userTable.id, userId))
			.get();
		if (!current) return { ok: false, reason: 'missing' };

		const updated = await deps.db
			.update(userTable)
			.set({
				profileImageUrl: nextUrl,
				profileImageSource: nextSource,
				updatedAt: new Date()
			})
			.where(
				and(
					eq(userTable.id, userId),
					current.url === null
						? isNull(userTable.profileImageUrl)
						: eq(userTable.profileImageUrl, current.url),
					current.source === null
						? isNull(userTable.profileImageSource)
						: eq(userTable.profileImageSource, current.source)
				)
			)
			.returning({ id: userTable.id });

		if (updated.length > 0) {
			return {
				ok: true,
				previousUrl: current.url,
				previousSource: parseProfileImageSource(current.source)
			};
		}
	}
	return { ok: false, reason: 'conflict' };
}

/** Processes, stores and activates an uploaded profile image, removing the prior upload if any. */
export async function uploadUserProfileImage(
	deps: ServerDeps,
	userId: string,
	rawBytes: Buffer
): Promise<{ profileImage: string; profileImageSource: 'upload' }> {
	if (!deps.imageStore) {
		throw new DomainError(
			503,
			'profile_image_upload_unavailable',
			'Image uploads are not available right now.'
		);
	}

	const processed = await processProfileImage(rawBytes);

	let stored: { url: string };
	try {
		stored = await deps.imageStore.save(processed, {
			contentType: 'image/webp',
			extension: 'webp'
		});
	} catch (err) {
		console.error('[profile-image/upload] store save failed:', errorSummary(err));
		throw new DomainError(
			502,
			'profile_image_upload_failed',
			'Could not save the profile image. Try again.'
		);
	}

	let swap: SwapResult;
	try {
		swap = await swapProfileImage(deps, userId, stored.url, 'upload');
	} catch (err) {
		await safeRemoveBlob(deps, stored.url, 'profile-image/rollback');
		throw err;
	}

	if (!swap.ok) {
		await safeRemoveBlob(deps, stored.url, 'profile-image/rollback');
		if (swap.reason === 'missing') {
			throw new DomainError(401, 'profile_image_sign_in', 'Sign in to change your profile image.');
		}
		throw new DomainError(
			502,
			'profile_image_upload_failed',
			'Could not save the profile image. Try again.'
		);
	}

	if (swap.previousSource === 'upload' && swap.previousUrl && swap.previousUrl !== stored.url) {
		await safeRemoveBlob(deps, swap.previousUrl, 'profile-image/replace');
	}

	return { profileImage: stored.url, profileImageSource: 'upload' };
}

/** Sets the user's profile image to a Steam avatar URL, removing any prior uploaded file. */
export async function setSteamProfileImage(
	deps: ServerDeps,
	userId: string,
	avatarUrl: string
): Promise<{ profileImage: string; profileImageSource: 'steam' }> {
	const swap = await swapProfileImage(deps, userId, avatarUrl, 'steam');
	if (!swap.ok) {
		if (swap.reason === 'missing') {
			throw new DomainError(401, 'profile_image_sign_in', 'Sign in to change your profile image.');
		}
		throw new DomainError(
			502,
			'profile_image_upload_failed',
			'Could not save the profile image. Try again.'
		);
	}
	if (swap.previousSource === 'upload' && swap.previousUrl) {
		await safeRemoveBlob(deps, swap.previousUrl, 'profile-image/steam');
	}
	return { profileImage: avatarUrl, profileImageSource: 'steam' };
}

/** Removes the user's profile image (reverting to initials) and deletes any uploaded file. */
export async function removeUserProfileImage(
	deps: ServerDeps,
	userId: string
): Promise<{ profileImage: null; profileImageSource: null }> {
	const swap = await swapProfileImage(deps, userId, null, null);
	if (!swap.ok) {
		if (swap.reason === 'missing') {
			throw new DomainError(401, 'profile_image_sign_in', 'Sign in to change your profile image.');
		}
		throw new DomainError(
			502,
			'profile_image_upload_failed',
			'Could not save the profile image. Try again.'
		);
	}
	if (swap.previousSource === 'upload' && swap.previousUrl) {
		await safeRemoveBlob(deps, swap.previousUrl, 'profile-image/remove');
	}
	return { profileImage: null, profileImageSource: null };
}

/** Clears the user's profile image only when its source is `'steam'`. */
export async function clearSteamProfileImage(deps: ServerDeps, userId: string): Promise<void> {
	await deps.ready();
	await deps.db
		.update(userTable)
		.set({ profileImageUrl: null, profileImageSource: null, updatedAt: new Date() })
		.where(and(eq(userTable.id, userId), eq(userTable.profileImageSource, 'steam')));
}

/** Updates the stored Steam avatar URL when the user chose `'steam'` and the URL changed. */
export async function refreshSteamProfileImage(
	deps: ServerDeps,
	userId: string,
	avatarUrl: string | null | undefined
): Promise<void> {
	const url = avatarUrl?.trim();
	if (!url) return;
	await deps.ready();
	await deps.db
		.update(userTable)
		.set({ profileImageUrl: url, updatedAt: new Date() })
		.where(
			and(
				eq(userTable.id, userId),
				eq(userTable.profileImageSource, 'steam'),
				or(isNull(userTable.profileImageUrl), ne(userTable.profileImageUrl, url))
			)
		);
}
