<script lang="ts">
	import { resolve } from '$app/paths';
	import { AppBar, BallastellaMark, pageChrome } from '@ballastella/ui';

	import { theme } from '$lib/theme.svelte';
</script>

{#snippet wordmark()}
	<a
		class="flex link items-center gap-2 font-serif text-lg leading-none link-hover"
		href={resolve('/')}
	>
		<BallastellaMark />
		Ballastella
	</a>
{/snippet}

{#snippet end()}
	<a class="btn btn-sm" href={resolve('/')}>All Projects</a>
	{#if pageChrome.returnLink}
		<!-- Only absolute address: leaves for another origin. -->
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
		<a class="btn btn-sm" href={pageChrome.returnLink.href}>{pageChrome.returnLink.label}</a>
	{/if}
{/snippet}

<!-- Bar buttons duplicated as menu items; rendered one at a time, never both. -->
{#snippet menu()}
	<li><a href={resolve('/')}>All Projects</a></li>
	{#if pageChrome.returnLink}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- another origin. -->
		<li><a href={pageChrome.returnLink.href}>{pageChrome.returnLink.label}</a></li>
	{/if}
{/snippet}

<AppBar
	{wordmark}
	{end}
	{menu}
	theme={theme.current}
	onSelectTheme={(next) => (theme.current = next)}
	homeHref={resolve('/')}
/>
