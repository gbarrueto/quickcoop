const MAX_SIDE_PX = 768;
const JPEG_QUALITY = 0.9;

/**
 * A smaller copy of a photo, so that one straight from a phone is under the upload limit. The
 * original goes out as it is when the browser cannot read it; the server decides either way.
 */
export async function shrinkImage(file: File): Promise<File> {
	const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(
		() => null
	);
	if (!bitmap) return file;
	const scale = Math.min(1, MAX_SIDE_PX / Math.min(bitmap.width, bitmap.height));
	const canvas = document.createElement('canvas');
	canvas.width = Math.round(bitmap.width * scale);
	canvas.height = Math.round(bitmap.height * scale);
	const context = canvas.getContext('2d');
	context?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	// PNG and WebP can have transparency, which JPEG would turn black.
	const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
	const blob = context
		? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, JPEG_QUALITY))
		: null;
	return blob ? new File([blob], 'profile', { type: blob.type }) : file;
}
