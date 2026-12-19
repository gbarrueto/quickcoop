import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class DomainError extends Error {
	constructor(
		readonly status: ContentfulStatusCode,
		readonly code: string,
		message: string,
		readonly params?: Record<string, string | number>
	) {
		super(message);
		this.name = 'DomainError';
	}
}
