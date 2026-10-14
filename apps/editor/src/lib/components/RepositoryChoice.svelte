<script lang="ts">
	import { describeRemote, type GrantedRepository } from '@ballastella/core';

	import BusyButton from './BusyButton.svelte';

	let {
		repositories,
		newly = new Set<string>(),
		onchoose
	}: {
		repositories: readonly GrantedRepository[];
		newly?: ReadonlySet<string>;
		onchoose: (repository: GrantedRepository) => void;
	} = $props();

	const ordered = $derived(
		[...repositories].sort(
			(one, other) =>
				Number(newly.has(describeRemote(other))) - Number(newly.has(describeRemote(one)))
		)
	);

	let filter = $state('');

	const matching = $derived(
		ordered.filter((repository) =>
			describeRemote(repository).toLowerCase().includes(filter.trim().toLowerCase())
		)
	);
</script>

<section class="rounded-box border border-base-300 p-4">
	<h3 class="font-semibold">Choose a repository</h3>
	<p class="mt-1 max-w-prose text-sm opacity-70">
		A repository is a folder on GitHub. Use one just for this Workspace.
	</p>

	{#if repositories.length === 0}
		<p class="mt-3 max-w-prose">Ballastella can't see any of your repositories yet.</p>
	{:else}
		<label class="mt-3 block max-w-prose">
			<span class="sr-only">Search repositories</span>
			<input
				type="search"
				class="input-bordered input w-full"
				placeholder="Search repositories"
				autocomplete="off"
				bind:value={filter}
			/>
		</label>

		{#if matching.length === 0}
			<p class="mt-3 max-w-prose text-sm opacity-70">
				No repositories match “{filter.trim()}”.
			</p>
		{:else}
			<div class="mt-3 max-h-64 overflow-y-auto">
				<ul class="flex flex-col gap-2" aria-label="Repositories">
					{#each matching as repository (describeRemote(repository))}
						{@const unselectable = !repository.canPush}
						<li>
							<BusyButton
								busy={unselectable}
								class="btn btn-block w-full justify-start text-left"
								onclick={() => onchoose(repository)}
							>
								<span class="font-mono">{describeRemote(repository)}</span>
								{#if newly.has(describeRemote(repository))}
									<span class="badge badge-sm badge-primary">New</span>
								{/if}
								{#if repository.isPrivate}
									<span class="badge badge-ghost badge-sm">Private</span>
								{/if}
								{#if unselectable}
									<span class="badge badge-ghost badge-sm">Read only</span>
								{/if}
							</BusyButton>
							{#if unselectable}
								<p class="mt-1 max-w-prose text-sm opacity-70">
									You can't send to this one. Ask its owner for write access.
								</p>
							{/if}
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}
</section>
