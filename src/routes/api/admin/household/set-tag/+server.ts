import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import clientPromise from '$lib/server/mongo';
import { canTagHouseholds } from '$lib/utils/roles';
import { encoderMayAccessBarangay } from '$lib/server/clusterAccess';
import { getSettings } from '$lib/server/settings';
import { TAG_REMARKS_MAX } from '$lib/utils/tagHelper';

// Define the valid tag values
type HouseholdTag = 'APIN' | 'KONTRA' | 'UNTAGGED';

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		// `remarks` is optional: absent leaves the stored remarks untouched, a
		// string (including '') replaces them.
		const { householdId, tag, remarks } = await request.json();

		// Real HTTP status codes so callers' `response.ok` checks work.
		//
		// The hook guard admits ENCODERs and TAGGERs to this route, so THIS check is
		// the only thing enforcing the app-wide switches. Read them FRESH — never from
		// the TTL cache — so nobody can slip a write through in the window after an
		// admin turns tagging off. Admins bypass the flags entirely.
		//
		// `!user ||` short-circuits ahead of the read, so an anonymous request
		// never costs a findOne.
		const user = locals.user;
		const settings = user ? await getSettings({ fresh: true }) : null;
		if (
			!user ||
			!settings ||
			!canTagHouseholds(user.role, settings.encoderTagging, settings.taggerTagging)
		) {
			return json({ error: 'Household tagging is not enabled for your role' }, { status: 403 });
		}

		if (!householdId) {
			return json({ error: 'Household ID is required' }, { status: 400 });
		}

		const validTags: HouseholdTag[] = ['APIN', 'KONTRA', 'UNTAGGED'];
		if (tag && !validTags.includes(tag as HouseholdTag)) {
			return json(
				{ error: 'Invalid tag value. Must be APIN, KONTRA, or UNTAGGED' },
				{ status: 400 }
			);
		}

		let tagRemarks: string | undefined;
		if (remarks !== undefined && remarks !== null) {
			if (typeof remarks !== 'string') {
				return json({ error: 'Remarks must be text' }, { status: 400 });
			}
			tagRemarks = remarks.trim();
			if (tagRemarks.length > TAG_REMARKS_MAX) {
				return json(
					{ error: `Remarks must be ${TAG_REMARKS_MAX} characters or fewer` },
					{ status: 400 }
				);
			}
		}

		const db = await clientPromise();
		const collection = db.collection('households');

		// A cluster-scoped encoder or tagger may only tag households inside their scope.
		const target = await collection.findOne(
			{ _id: householdId },
			{ projection: { barangayId: 1 } }
		);
		if (!target) {
			return json({ error: 'Household not found' }, { status: 404 });
		}
		if (!(await encoderMayAccessBarangay(db, user, target.barangayId))) {
			return json({ error: 'This household is outside your assigned cluster' }, { status: 403 });
		}

		const updatedAt = new Date();
		const set: Record<string, unknown> = { updatedAt, updatedBy: user._id };
		// A remarks-only save (no `tag` sent) must not reset the tag to UNTAGGED.
		const changesTag = tag !== undefined || tagRemarks === undefined;
		if (changesTag) set.tag = tag || 'UNTAGGED';
		if (tagRemarks !== undefined) set.tagRemarks = tagRemarks;

		const result = await collection.updateOne({ _id: householdId }, { $set: set });

		if (result.matchedCount === 0) {
			return json({ error: 'Household not found' }, { status: 404 });
		}

		return json({
			message: changesTag
				? `Household tagged as ${set.tag} successfully`
				: 'Tag remarks saved successfully',
			// Echoed so the caller can keep its row (and its optimistic-concurrency
			// token) in step without refetching.
			updatedAt: updatedAt.toISOString()
		});
	} catch (error) {
		console.error('Error updating household tag:', error);
		return json({ error: 'Failed to update household tag' }, { status: 500 });
	}
};
