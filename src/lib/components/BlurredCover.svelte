<script lang="ts">
	import { coverImageUrl } from '$lib/domain/covers';

	/**
	 * A cover blurred to fill its container. It is blurred once, into a small canvas: a CSS filter
	 * of this size would be computed again on every frame that moves over it.
	 */
	let { url }: { url: string } = $props();

	const WIDTH = 480;
	const HEIGHT = 270;
	const BLUR_PX = 4;

	let ready = $state(false);

	function paint(canvas: HTMLCanvasElement) {
		const context = canvas.getContext('2d');
		if (!context) return;
		const image = new Image();
		const draw = () => {
			// Larger than the canvas, so the blur does not fade at the edges.
			const scale = Math.max(WIDTH / image.width, HEIGHT / image.height) * 1.1;
			const width = image.width * scale;
			const height = image.height * scale;
			context.filter = `blur(${BLUR_PX}px)`;
			context.drawImage(image, (WIDTH - width) / 2, (HEIGHT - height) / 2, width, height);
			ready = true;
		};
		image.addEventListener('load', draw);
		image.src = coverImageUrl(url, WIDTH);
		return () => image.removeEventListener('load', draw);
	}
</script>

<canvas
	width={WIDTH}
	height={HEIGHT}
	aria-hidden="true"
	class="absolute inset-0 h-full w-full transition-opacity duration-500 motion-reduce:transition-none {ready
		? ''
		: 'opacity-0'}"
	{@attach paint}
></canvas>
