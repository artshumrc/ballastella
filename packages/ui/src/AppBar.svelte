<script lang="ts">
	import type { Theme } from '@ballastella/core';
	import Pencil from '@lucide/svelte/icons/pencil';
	import type { Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';

	import MenuPopover from './MenuPopover.svelte';
	import ThemePicker from './ThemePicker.svelte';
	import { pageChrome } from './page-chrome.svelte.js';

	let {
		start,
		end,
		menu,
		wordmark,
		theme,
		themeLast = false,
		onSelectTheme,
		homeHref
	}: {
		start?: Snippet;
		end?: Snippet;
		menu?: Snippet;
		wordmark?: Snippet;
		theme: Theme;
		themeLast?: boolean;
		onSelectTheme: (theme: Theme) => void;
		homeHref: string;
	} = $props();

	const narrow = new MediaQuery('max-width: 40rem', false);
	const folded = $derived(menu !== undefined && narrow.current);
</script>

<!-- Built from a directory, not a URL: svelte/no-navigation-without-resolve needs literal hrefs. -->
{#snippet chrome()}
	{#if pageChrome.breadcrumbs.length > 0}
		<nav class="breadcrumbs min-w-0 py-0 text-sm" aria-label="Breadcrumb">
			<ul>
				{#each pageChrome.breadcrumbs as crumb (crumb)}
					<li class="min-w-0">
						{#if crumb.destination}
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved by the app. -->
							<a
								class="link truncate link-hover"
								href={crumb.destination.project === undefined
									? homeHref
									: `${homeHref}?p=${encodeURIComponent(crumb.destination.project)}`}
							>
								{crumb.label}
							</a>
						{:else}
							<div class="breadcrumb-current flex min-w-0 items-center gap-1">
								<h1
									class="min-w-0 truncate text-base font-bold hover:underline"
									data-testid={crumb.testid ?? 'page-heading'}
									aria-current="page"
								>
									{crumb.label}
								</h1>
								{#if crumb.action}
									<button
										type="button"
										class="btn shrink-0 btn-ghost btn-xs"
										aria-label={crumb.action.label}
										onclick={crumb.action.onClick}
									>
										<Pencil size={14} aria-hidden="true" />
										Edit
									</button>
								{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		</nav>
	{:else if pageChrome.heading !== ''}
		<div class="flex min-w-0 items-center gap-3">
			<h1 class="truncate text-base font-bold" data-testid="page-heading">
				{pageChrome.heading}
			</h1>
			{#if pageChrome.back}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved by the app,
				     which is the only place that can: see `homeHref`. -->
				<a class="btn btn-sm" href="{homeHref}?p={encodeURIComponent(pageChrome.back.project)}">
					{pageChrome.back.label}
				</a>
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet themeControl(buttonClass = 'btn btn-sm')}
	<ThemePicker {theme} onSelect={onSelectTheme} {buttonClass} />
{/snippet}

<header
	class="relative z-[60] grid grid-cols-[1fr_auto_1fr] items-center gap-4 border-b border-base-300 bg-base-200 px-4 py-2"
>
	<div class="flex min-w-0 items-center gap-4">{@render start?.()} {@render chrome()}</div>
	<div class="flex min-w-0 justify-center">{@render wordmark?.()}</div>
	<div class="flex min-w-0 flex-wrap items-center justify-end gap-4">
		{#if folded && menu}
			<MenuPopover label="Menu" align="end">
				<li>
					{@render themeControl('w-full justify-start')}
				</li>
				{@render menu()}
			</MenuPopover>
		{:else if themeLast}
			{@render end?.()}
			{@render themeControl()}
		{:else}
			{@render themeControl()}
			{@render end?.()}
		{/if}
	</div>
</header>

<style>
	.breadcrumb-current:hover {
		text-decoration-line: none;
	}
</style>
