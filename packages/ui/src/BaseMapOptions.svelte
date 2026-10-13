<script lang="ts">
	import type { BaseMapAppearance, BaseMapBorders, BaseMapCatalog } from '@ballastella/core';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';

	import BaseMapAppearanceToggles from './BaseMapAppearanceToggles.svelte';
	import BorderSwitcher from './BorderSwitcher.svelte';
	import MenuPopover from './MenuPopover.svelte';

	let {
		entryId,
		catalog,
		appearance,
		onAppearance,
		onSelectEntry,
		borders,
		onBorders,
		showChevron = false
	}: {
		entryId: string;
		catalog: BaseMapCatalog;
		appearance: BaseMapAppearance;
		onAppearance: (appearance: BaseMapAppearance) => void;
		onSelectEntry: (id: string) => void;
		borders?: BaseMapBorders;
		onBorders?: (borders: BaseMapBorders) => void;
		showChevron?: boolean;
	} = $props();

	let menu = $state<ReturnType<typeof MenuPopover> | undefined>();

	export function isOpen(): boolean {
		return menu?.isOpen() ?? false;
	}
</script>

<MenuPopover
	bind:this={menu}
	label="Base Map Options"
	buttonClass="btn btn-sm"
	menuClass="flex w-64 flex-col gap-4 p-3"
>
	{#snippet buttonSuffix()}
		{#if showChevron}
			<ChevronDown class="size-4" aria-hidden="true" />
		{/if}
	{/snippet}
	<!-- li, not fieldset: MenuPopover already wraps its children in a ul. -->
	{#if catalog.entries.length > 1}
		<li>
			<label class="label" for="base-map-switcher">
				<span class="label-text">Base Map</span>
			</label>
			<select
				id="base-map-switcher"
				class="select-bordered select w-full select-sm"
				value={entryId}
				onchange={(event) => onSelectEntry(event.currentTarget.value)}
			>
				{#each catalog.entries as option (option.id)}
					<option value={option.id}>{option.label}</option>
				{/each}
			</select>
		</li>
	{/if}
	<li>
		<BaseMapAppearanceToggles {appearance} onChange={onAppearance} />
	</li>
	{#if borders !== undefined && onBorders !== undefined}
		<li>
			<BorderSwitcher {borders} onSelect={onBorders} />
		</li>
	{/if}
</MenuPopover>
