import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import clientPromise from '$lib/server/mongo';
import { allowedBarangayIdsFor } from '$lib/server/clusterAccess';
import { userMayTag } from '$lib/server/settings';
import { TAG_REMARK_BADGE_MAX } from '$lib/utils/tagHelper';

/** How many quick-pick remarks to offer. */
const LIMIT = 12;

/**
 * The remarks already written on tagged households, most used first: the
 * quick-pick badges beside the remarks box.
 *
 * Remarks are other people's free text about a political tag, so this is gated
 * exactly like the tag itself, and a scoped encoder/tagger only ever sees
 * remarks from households inside their own scope.
 */
export const GET: RequestHandler = async ({ locals }) => {
	try {
		if (!(await userMayTag(locals.user))) {
			return json({ error: 'Household tagging is not enabled for your role' }, { status: 403 });
		}

		const db = await clientPromise();
		const allowedIds = await allowedBarangayIdsFor(db, locals.user);

		// `$gt: ''` matches non-empty strings only, and lets the partial index on
		// tagRemarks serve the query.
		const match: Record<string, unknown> = {
			tagRemarks: { $gt: '' },
			isActive: true,
			// A long remark is a one-off note, not something to offer as a badge.
			// The type guard matters: the planner may evaluate this on documents
			// that have no remarks at all, and $strLenCP throws on a non-string.
			$expr: {
				$lte: [
					{
						$strLenCP: {
							$cond: [{ $eq: [{ $type: '$tagRemarks' }, 'string'] }, '$tagRemarks', '']
						}
					},
					TAG_REMARK_BADGE_MAX
				]
			}
		};
		if (allowedIds) match.barangayId = { $in: allowedIds };

		const rows = await db
			.collection('households')
			.aggregate<{ _id: string; count: number }>([
				{ $match: match },
				{ $group: { _id: '$tagRemarks', count: { $sum: 1 }, lastUsed: { $max: '$updatedAt' } } },
				{ $sort: { count: -1, lastUsed: -1, _id: 1 } },
				{ $limit: LIMIT }
			])
			.toArray();

		return json({ remarks: rows.map((r) => ({ text: r._id, count: r.count })) });
	} catch (error) {
		console.error('Error loading tag remarks:', error);
		return json({ error: 'Failed to load tag remarks' }, { status: 500 });
	}
};
