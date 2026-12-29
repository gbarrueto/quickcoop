export type RatingLevel = 'great' | 'good' | 'fair' | 'poor';

/** How good a 0 to 100 rating is, for its color. */
export function ratingLevel(rating: number): RatingLevel {
	if (rating >= 80) return 'great';
	if (rating >= 70) return 'good';
	return rating >= 50 ? 'fair' : 'poor';
}
