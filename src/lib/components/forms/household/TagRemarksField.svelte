<script lang="ts">
	import { onMount } from 'svelte';
	import { TAG_REMARKS_MAX } from '$lib/utils/tagHelper';
	import {
		loadTagRemarkSuggestions,
		type TagRemarkSuggestion
	} from '$lib/utils/tagRemarkSuggestions';

	/** The remark text (two-way bound). */
	export let value = '';
	export let disabled = false;

	let suggestions: TagRemarkSuggestion[] = [];
	onMount(async () => {
		suggestions = await loadTagRemarkSuggestions();
	});

	// A badge is "on" when the box holds exactly that remark.
	$: current = (value ?? '').trim();

	// Picking a badge fills the box with that remark; picking the active one
	// clears it. The text stays editable either way.
	const pick = (text: string) => {
		value = current === text ? '' : text;
	};
</script>

<div class="space-y-2">
	<label class="label">
		<span>Tag remarks</span>
		<textarea
			class="textarea"
			rows="2"
			maxlength={TAG_REMARKS_MAX}
			placeholder="Write anything about this tag (optional)"
			bind:value
			{disabled}
		/>
	</label>
	<div class="flex items-start justify-between gap-2">
		{#if suggestions.length > 0}
			<div class="flex flex-wrap items-center gap-1" role="group" aria-label="Quick remarks">
				<span class="text-xs opacity-60 mr-1">Quick remarks:</span>
				{#each suggestions as suggestion (suggestion.text)}
					<button
						type="button"
						class="chip {current === suggestion.text ? 'variant-filled-primary' : 'variant-soft'}"
						aria-pressed={current === suggestion.text}
						title="Used on {suggestion.count} household{suggestion.count === 1 ? '' : 's'}"
						on:click={() => pick(suggestion.text)}
						{disabled}
					>
						{suggestion.text}
					</button>
				{/each}
			</div>
		{:else}
			<span />
		{/if}
		<span class="text-xs opacity-60 shrink-0 tabular-nums">
			{(value ?? '').length}/{TAG_REMARKS_MAX}
		</span>
	</div>
</div>
