<script lang="ts">
	import { onMount } from 'svelte';
	import { TAG_VALUES, normalizeTag, type HouseholdTag } from '$lib/utils/tagHelper';
	import { invalidateTagRemarkSuggestions } from '$lib/utils/tagRemarkSuggestions';
	import TagRemarksField from './TagRemarksField.svelte';

	/** The household being tagged. Mount this component only while one is selected. */
	export let household: { _id: string; fullName?: string; tag?: string; tagRemarks?: string };
	/** Called with what was saved, so the caller can update its own copy. */
	export let onSaved: (saved: {
		tag: HouseholdTag;
		tagRemarks: string;
		updatedAt?: string;
	}) => void;
	export let onClose: () => void;

	let dialog: HTMLDialogElement;
	let tag: HouseholdTag = normalizeTag(household.tag);
	let remarks = household.tagRemarks ?? '';
	let isSaving = false;
	let errorMessage = '';

	// Native <dialog>: top-layer, focus-trapped, Esc closes — and it works from
	// inside a table cell or a drawer without any z-index juggling.
	onMount(() => {
		dialog.showModal();
	});

	const activeClass: Record<HouseholdTag, string> = {
		APIN: 'variant-filled-success',
		KONTRA: 'variant-filled-error',
		UNTAGGED: 'variant-filled-surface'
	};

	const save = async () => {
		isSaving = true;
		errorMessage = '';
		try {
			const tagRemarks = remarks.trim();
			const response = await fetch('/api/admin/household/set-tag', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ householdId: household._id, tag, remarks: tagRemarks })
			});
			const result = await response.json().catch(() => ({}));
			if (!response.ok) throw new Error(result.error || 'Failed to save tag');

			// A newly written remark should be offered as a badge next time.
			invalidateTagRemarkSuggestions();
			onSaved({ tag, tagRemarks, updatedAt: result.updatedAt });
			dialog.close();
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Failed to save tag';
		} finally {
			isSaving = false;
		}
	};

	// Click on the backdrop (the dialog element itself, outside the card) closes.
	const onBackdropClick = (event: MouseEvent) => {
		if (event.target === dialog && !isSaving) dialog.close();
	};
</script>

<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
<dialog
	bind:this={dialog}
	class="tag-dialog"
	aria-labelledby="tag-dialog-title"
	on:close={onClose}
	on:click={onBackdropClick}
>
	<form class="card p-4 space-y-4 w-[min(92vw,28rem)]" on:submit|preventDefault={save}>
		<header>
			<h3 id="tag-dialog-title" class="h4">Tag household</h3>
			{#if household.fullName}
				<p class="text-sm opacity-70">{household.fullName}</p>
			{/if}
		</header>

		<div class="space-y-1">
			<span class="text-sm">Tag</span>
			<div class="flex flex-wrap gap-2" role="radiogroup" aria-label="Tag">
				{#each TAG_VALUES as option}
					<button
						type="button"
						role="radio"
						aria-checked={tag === option}
						class="btn btn-sm {tag === option ? activeClass[option] : 'variant-soft'}"
						on:click={() => (tag = option)}
						disabled={isSaving}
					>
						{option}
					</button>
				{/each}
			</div>
		</div>

		<TagRemarksField bind:value={remarks} disabled={isSaving} />

		{#if errorMessage}
			<p class="text-sm text-error-500" role="alert">{errorMessage}</p>
		{/if}

		<footer class="flex justify-end gap-2">
			<button
				type="button"
				class="btn variant-ghost"
				on:click={() => dialog.close()}
				disabled={isSaving}
			>
				Cancel
			</button>
			<button type="submit" class="btn variant-filled-primary" disabled={isSaving}>
				{isSaving ? 'Saving…' : 'Save'}
			</button>
		</footer>
	</form>
</dialog>

<style>
	.tag-dialog {
		padding: 0;
		border: none;
		background: transparent;
		color: inherit;
		max-width: none;
		overflow: visible;
	}
	.tag-dialog::backdrop {
		background: rgba(0, 0, 0, 0.55);
	}
</style>
