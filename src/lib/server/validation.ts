import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { TAG_REMARKS_MAX } from '$lib/utils/tagHelper';

// --- Reusable field helpers -------------------------------------------------

/** Required name: trimmed and upper-cased (matches the app's storage convention). */
const nameField = z.string().trim().min(1, 'is required').toUpperCase();
/** Optional name: defaults to '' when omitted, upper-cased otherwise. */
const optionalNameField = z.string().trim().toUpperCase().optional().default('');
const coordinate = z.string().trim().min(1, 'is required');
const phone = z.string().trim().optional().default('');
/** Optional PSGC code: a 10-digit string, or '' when not set. */
const optionalPsgc = z
	.string()
	.trim()
	.regex(/^\d{10}$/, 'must be a 10-digit PSGC code')
	.or(z.literal(''))
	.optional()
	.default('');

// --- Barangay ---------------------------------------------------------------

export const barangayInsertSchema = z.object({
	name: nameField,
	firstName: nameField,
	middleName: optionalNameField,
	lastName: nameField,
	phone,
	latitude: coordinate,
	longitude: coordinate,
	// '' = derive from the fixed name-based config.
	cluster: z.enum(['CLUSTER_1', 'CLUSTER_2', 'CLUSTER_3']).or(z.literal('')).optional().default(''),
	// PSGC (Philippine Standard Geographic Code) — all optional.
	regionCode: optionalPsgc,
	provinceCode: optionalPsgc,
	cityMunicipalityCode: optionalPsgc,
	barangayCode: optionalPsgc
});

export const barangayUpdateSchema = barangayInsertSchema.extend({
	_id: z.string().min(1)
});

// --- Household --------------------------------------------------------------

/** Reusable optional select: a known code or '' (not answered). */
const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
	z
		.enum(values as unknown as [string, ...string[]])
		.or(z.literal(''))
		.optional()
		.default('');

const optionalText = z.string().trim().optional().default('');
const optionalUpperText = z.string().trim().toUpperCase().optional().default('');

// Optional census-style survey fields on a household. Every field defaults to
// "not answered" so partial submissions are always valid.
export const householdSurveySchema = z.object({
	dateOfVisit: optionalText,
	sitio: optionalUpperText,
	ethnicity: optionalUpperText,
	socioeconomicStatus: optionalEnum(['4PS', 'NON_4PS'] as const),
	relationshipToHead: optionalEnum(['1', '2', '3', '4'] as const),
	relationshipOther: optionalUpperText,
	civilStatus: optionalEnum(['SINGLE', 'MARRIED', 'WIDOWED', 'SEPARATED', 'LIVE_IN'] as const),
	educationalAttainment: optionalEnum([
		'N',
		'K',
		'ES',
		'EU',
		'EG',
		'HS',
		'HU',
		'HG',
		'V',
		'CS',
		'CU',
		'CG'
	] as const),
	philhealth: optionalEnum(['YES', 'NO'] as const),
	philhealthMembershipType: optionalEnum(['ME', 'D'] as const),
	categories: z
		.array(z.enum(['SC', 'PWD', 'Y', 'SP', 'PW']))
		.optional()
		.default([]),
	occupationEmployment: z.boolean().optional().default(false),
	occupationFarming: z.boolean().optional().default(false),
	occupationFishing: z.boolean().optional().default(false),
	occupationVending: z.boolean().optional().default(false),
	occupationToda: z.boolean().optional().default(false),
	occupationOther: optionalUpperText,
	// Comma-tolerant; junk/NaN becomes null instead of poisoning aggregations.
	averageIncome: z.preprocess((v) => {
		if (v === '' || v === null || v === undefined) return null;
		const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
		return Number.isFinite(n) ? n : null;
	}, z.number().nonnegative('must be 0 or more').nullable()),
	housingType: optionalEnum(['O', 'R'] as const),
	housingMaterials: optionalEnum(['CONCRETE', 'SEMI_CONCRETE', 'WOOD', 'LIGHT_MATERIALS'] as const),
	landOwnership: optionalEnum(['O', 'N', 'T'] as const),
	religion: optionalUpperText,
	lengthOfStay: optionalText,
	interviewedBy: optionalUpperText
});

export const SURVEY_KEYS = Object.keys(householdSurveySchema.shape);

/** Pull just the survey fields out of a parsed household payload. */
export const pickSurveyFields = (data: Record<string, unknown>): Record<string, unknown> =>
	Object.fromEntries(SURVEY_KEYS.map((k) => [k, data[k]]));

// --- Grant awards from the Household Mapping sheet -------------------------
// The sheet's "Services Availed" checklist IS the grants catalog
// (/dashboard/grants): every ticked service is saved as a grant award on the
// household by the taggers' mapping endpoint, which resolves each grantId
// against the catalog.

const dateYmd = z
	.string()
	.trim()
	.regex(/^\d{4}-\d{2}-\d{2}$/, 'must be yyyy-MM-dd');

const grantAwardSchema = z.object({
	grantId: z.string().trim().min(1, 'is required'),
	// An untouched <input type="date"> submits '' → null (date unknown).
	receivedAt: z.preprocess((v) => (v === '' || v === undefined ? null : v), dateYmd.nullable())
});

const grantAwardsField = z
	.array(grantAwardSchema)
	.optional()
	.default([])
	.refine((list) => new Set(list.map((g) => g.grantId)).size === list.length, {
		message: 'must not repeat a grant'
	});

// Dependents carry the same optional survey fields as the head of household.
const dependentSchema = z
	.object({
		_id: z.string(),
		householdId: z.string().optional().default(''),
		linkedHouseholdId: z.string().optional(),
		firstName: optionalNameField,
		middleName: optionalNameField,
		lastName: optionalNameField,
		fullName: z.string().optional().default(''),
		dateOfBirth: z.string().nullable().optional(),
		gender: z.string().optional().default('MALE'),
		isVoter: z.boolean().optional().default(false),
		// Paper form "REMARKS" column.
		remarks: optionalText
	})
	.extend(householdSurveySchema.shape)
	// dependents may also carry latitude/longitude copied from a linked household
	.loose();

const householdBaseSchema = z
	.object({
		barangayId: z.string().min(1),
		// Human-readable household code (`<barangayCode>-<number>`). Optional, but
		// when present it must match the composed shape (and be unique — enforced
		// by the endpoints + a partial unique index).
		householdCode: z
			.string()
			.trim()
			.regex(/^\d{9,10}-\d+$/, 'must look like <barangayCode>-<number>')
			.or(z.literal(''))
			.optional()
			.default(''),
		firstName: nameField,
		middleName: optionalNameField,
		lastName: nameField,
		gender: z.string().trim().optional().default('MALE'),
		dateOfBirth: z.string().nullable().optional(),
		phone,
		isVoter: z.coerce.boolean().optional().default(false),
		dependents: z.coerce.number().int().min(0).optional().default(0),
		dependentDetails: z.array(dependentSchema).optional().default([]),
		latitude: coordinate,
		longitude: coordinate
	})
	.extend(householdSurveySchema.shape);

export const householdInsertSchema = householdBaseSchema;

export const householdUpdateSchema = householdBaseSchema.extend({
	_id: z.string().min(1),
	tag: z.enum(['APIN', 'KONTRA', 'UNTAGGED']).optional(),
	// Free-text note on the tag. Absent = leave the stored value untouched.
	tagRemarks: z.string().trim().max(TAG_REMARKS_MAX).optional(),
	// CSV-imported households have no coordinates yet; updating them (e.g. to
	// fix a name or set a tag) must not require a location.
	latitude: z.string().trim().optional().default(''),
	longitude: z.string().trim().optional().default(''),
	// Optimistic concurrency: the updatedAt the client loaded. If it no longer
	// matches, the record was changed by someone else since — reject with 409.
	expectedUpdatedAt: z.string().optional()
});

// --- Household mapping sheet (taggers) --------------------------------------
// The paper HOUSEHOLD MAPPING sheet for an EXISTING household: the members
// table (row 1 = head) and the Services Availed checklist. Nothing else — the
// head's name, phone, voter flag, barangay, code, pin and tag stay the
// encoder's/admin's.
export const householdMappingSchema = z.object({
	_id: z.string().min(1),
	// Optimistic concurrency token (see householdUpdateSchema).
	expectedUpdatedAt: z
		.string()
		.optional()
		.refine((v) => !v || !Number.isNaN(new Date(v).getTime()), 'must be a valid date'),
	// Row 1 (head): only the paper columns a tagger may fill.
	gender: z.string().trim().optional().default('MALE'),
	dateOfBirth: z.string().nullable().optional(),
	categories: householdSurveySchema.shape.categories,
	remarks: optionalText,
	// Rows 2+: full member objects, so survey keys the encoder entered round-trip.
	dependentDetails: z
		.array(
			dependentSchema.refine((d) => d.firstName.length > 0 && d.lastName.length > 0, {
				message: 'needs a given name and surname'
			})
		)
		.optional()
		.default([]),
	grants: grantAwardsField,
	otherServicesAvailed: optionalUpperText
});

// Creating a household FROM the sheet (taggers): row 1's name and the barangay
// on top of the sheet's fields. The sheet has no location — the endpoint pins
// the barangay's coordinates unless given; phone/voter are not on the sheet.
export const householdMappingCreateSchema = householdMappingSchema
	.omit({ _id: true, expectedUpdatedAt: true })
	.extend({
		barangayId: z.string().min(1),
		householdCode: householdBaseSchema.shape.householdCode,
		firstName: nameField,
		middleName: optionalNameField,
		lastName: nameField,
		latitude: z.string().trim().optional().default(''),
		longitude: z.string().trim().optional().default('')
	});

// --- Grant ------------------------------------------------------------------

export const grantInsertSchema = z.object({
	name: nameField,
	year: z.coerce
		.number()
		.int('must be a whole year')
		.min(1900, 'must be 1900 or later')
		.max(2100, 'must be 2100 or earlier'),
	releasedDate: z
		.string()
		.trim()
		.min(1, 'is required')
		.refine((v) => !Number.isNaN(new Date(v).getTime()), 'must be a valid date')
});

export const grantUpdateSchema = grantInsertSchema.extend({
	_id: z.string().min(1),
	isActive: z.boolean().optional()
});

export const householdGrantSchema = z.object({
	householdId: z.string().min(1),
	grantId: z.string().min(1)
});

// --- Service (patient-service registry) -------------------------------------

export const serviceInsertSchema = z.object({
	// Services are recorded from a household; keep the link for its history view.
	householdId: z.string().optional().default(''),
	patientName: nameField,
	categories: z
		.array(z.enum(['REGULAR', 'PWD', 'SENIOR', '4PS', 'ANIMAL_BITE']))
		.optional()
		.default([]),
	// Peso amount in (comma-tolerant); endpoints store it as integer centavos.
	// Blank/junk becomes undefined → rejected as required (never stored as NaN).
	amount: z.preprocess((v) => {
		if (v === '' || v === null || v === undefined) return undefined;
		const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
		return Number.isFinite(n) ? n : undefined;
	}, z.number().nonnegative('must be 0 or more')),
	dateReceived: z
		.string()
		.trim()
		.min(1, 'is required')
		.refine((v) => !Number.isNaN(new Date(v).getTime()), 'must be a valid date')
});

export const serviceUpdateSchema = serviceInsertSchema.extend({
	_id: z.string().min(1)
});

// --- User -------------------------------------------------------------------
// `role` is restricted to the known whitelist. Only admins can reach the user
// endpoints (enforced by the central hook guard), and the enum prevents any
// arbitrary role string from being stored.

const roleField = z.enum(['ADMINISTRATOR', 'ENCODER', 'GRANT_OFFICER', 'TAGGER']);
// Optional cluster assignment (encoders and taggers); '' = all clusters.
const clusterField = z
	.enum(['CLUSTER_1', 'CLUSTER_2', 'CLUSTER_3'])
	.or(z.literal(''))
	.optional()
	.default('');
// How an encoder/tagger is scoped. Legacy payloads omit it and default to
// CLUSTER, so existing accounts keep behaving exactly as before.
const scopeModeField = z.enum(['CLUSTER', 'BARANGAYS']).optional().default('CLUSTER');
// Explicit barangay assignment, used only in BARANGAYS mode. Ids are deduped
// here; the endpoints additionally drop any that no longer exist.
const barangayIdsField = z
	.array(z.string().trim().min(1))
	.max(500)
	.optional()
	.default([])
	.transform((ids) => [...new Set(ids)]);

export const userInsertSchema = z.object({
	username: z.string().trim().min(1),
	firstName: nameField,
	lastName: nameField,
	// SHA-256 hex produced client-side; bcrypted server-side.
	password: z.string().min(1),
	email: z
		.string()
		.trim()
		.toLowerCase()
		.min(3)
		.refine((v) => v.includes('@'), 'must be a valid email'),
	phone,
	role: roleField,
	cluster: clusterField,
	scopeMode: scopeModeField,
	barangayIds: barangayIdsField
});

export const userUpdateSchema = z.object({
	_id: z.string().min(1),
	firstName: nameField,
	lastName: nameField,
	phone,
	role: roleField,
	cluster: clusterField,
	scopeMode: scopeModeField,
	barangayIds: barangayIdsField,
	// Whether the account can log in. Defaults to active if omitted.
	isActive: z.coerce.boolean().optional().default(true)
});

export const resetPasswordSchema = z.object({
	_id: z.string().min(1),
	password: z.string().min(1)
});

// --- App settings -----------------------------------------------------------

export const settingsUpdateSchema = z
	.object({
		/**
		 * May ENCODERs / TAGGERs view and set the political tag? Admins always may.
		 * Strict booleans, not z.coerce.boolean() — so a stringy `"false"` is a 400
		 * rather than a silent `true`. Each is optional so one switch can be saved
		 * without resending the other; the endpoint writes only what was sent.
		 */
		encoderTagging: z.boolean().optional(),
		taggerTagging: z.boolean().optional()
	})
	.refine((s) => s.encoderTagging !== undefined || s.taggerTagging !== undefined, {
		message: 'needs at least one setting'
	});

// --- Helper -----------------------------------------------------------------

/** Turn a ZodError into a 400 JSON response with a readable message. */
export const badRequest = (error: z.ZodError): Response => {
	const message =
		error.issues.map((i) => `${i.path.join('.') || 'body'} ${i.message}`).join('; ') ||
		'Invalid input';
	return json({ status: 'Error', error: message }, { status: 400 });
};
