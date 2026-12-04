/** A remark already used on some household's tag, offered as a quick-pick badge. */
export type TagRemarkSuggestion = { text: string; count: number };

// One fetch per page session, shared by every remarks box on screen. Cleared
// after a save so a newly written remark shows up as a badge next time.
let cached: Promise<TagRemarkSuggestion[]> | null = null;

/**
 * The quick-pick remarks. Never rejects: the badges are a convenience, so a
 * failed load just means none are offered and the remarks box still works.
 */
export const loadTagRemarkSuggestions = (): Promise<TagRemarkSuggestion[]> => {
	if (!cached) {
		const request: Promise<TagRemarkSuggestion[]> = fetch('/api/admin/household/tag-remarks')
			.then(async (response) => {
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const body = await response.json();
				return Array.isArray(body.remarks) ? (body.remarks as TagRemarkSuggestion[]) : [];
			})
			.catch((error) => {
				console.error('Could not load tag remark suggestions:', error);
				// Don't cache a failure; the next open retries.
				if (cached === request) cached = null;
				return [];
			});
		cached = request;
	}
	return cached;
};

/** Forget the cached list (call after saving a remark). */
export const invalidateTagRemarkSuggestions = (): void => {
	cached = null;
};
