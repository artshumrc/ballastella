<script lang="ts">
	import { drawnAppearance, type BaseMapAppearance } from '@ballastella/core';

	let {
		appearance,
		onChange
	}: {
		appearance: BaseMapAppearance;
		onChange: (appearance: BaseMapAppearance) => void;
	} = $props();

	const SWITCHES: readonly {
		key: keyof BaseMapAppearance;
		label: string;
		hint: string;
	}[] = [
		{ key: 'streets', label: 'Streets', hint: 'roads, buildings and places' },
		{
			key: 'imagery',
			label: 'Satellite',
			hint: 'photographs of the ground instead of a drawn map'
		},
		{ key: 'relief', label: 'Topography', hint: 'shaded relief and contour lines' },
		{ key: 'highContrast', label: 'High contrast', hint: 'black and white, for maximum legibility' }
	];

	/** High contrast repaints land, water and buildings: none exist in a photo. */
	const unavailable = $derived(
		(key: keyof BaseMapAppearance): boolean => key === 'highContrast' && appearance.imagery
	);
</script>

<fieldset class="flex flex-col gap-1">
	<legend class="label-text mb-1 font-medium">Detail</legend>
	{#each SWITCHES as { key, label, hint } (key)}
		<label
			class="flex items-center gap-2 py-1 text-sm {unavailable(key)
				? 'cursor-not-allowed opacity-50'
				: 'cursor-pointer'}"
		>
			<input
				type="checkbox"
				class="toggle shrink-0 toggle-primary toggle-sm"
				checked={appearance[key]}
				disabled={unavailable(key)}
				aria-label="{label} — {hint}"
				onchange={(event) =>
					onChange(drawnAppearance({ ...appearance, [key]: event.currentTarget.checked }))}
			/>
			<span aria-hidden="true">{label}</span>
		</label>
	{/each}
</fieldset>
