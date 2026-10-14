<script lang="ts">
	import { guidedPagesStep, type ProjectFile, type RemotePagesOutcome } from '@ballastella/core';

	import BusyButton from '$lib/components/BusyButton.svelte';
	import PagesSetup from '$lib/components/PagesSetup.svelte';
	import { Task } from '$lib/task.svelte';
	import { copyText } from '$lib/text';

	import type { EditorSession } from '../editor-session.svelte.js';
	import type { WorkspaceStorage } from '../workspace-storage.svelte.js';

	let {
		session,
		storage,
		project,
		directory
	}: {
		session: EditorSession;
		storage: WorkspaceStorage;
		project: ProjectFile;
		directory: string;
	} = $props();

	const link = $derived(storage.remote.projectShareLink(directory));
	const task = new Task();
	let shareLinks = $state<boolean | null>(null);
	let unsent = $state(true);
	let asking = $state<'none' | 'share-links' | 'unsent'>('none');
	let copied = $state(false);
	let verified = $state(false);
	let refusal = $state('');
	let pages = $state<RemotePagesOutcome | null>(null);
	const problem = $derived(task.problem || refusal);

	export async function reRead(): Promise<void> {
		shareLinks = await storage.remote.hasShareLinks();
		unsent = (await storage.remote.projectReach(directory)).unsent;
	}

	const forget = (): void => {
		copied = false;
		refusal = '';
		pages = null;
		task.problem = '';
	};

	async function copyLink(): Promise<void> {
		asking = 'none';
		forget();
		refusal = await copyText(link);
		copied = refusal === '';
	}

	async function shareProject(): Promise<void> {
		forget();
		if (shareLinks !== true) {
			asking = 'share-links';
			return;
		}
		if (unsent) {
			asking = 'unsent';
			return;
		}
		await task.run(async () => {
			const refused = await storage.remote.verifyShareLinks();
			if (refused !== '') {
				const bound = storage.remote.bound;
				if (bound === null) refusal = refused;
				else pages = guidedPagesStep(bound);
				return;
			}
			verified = true;
			await copyLink();
		});
	}

	const shareOnceOn = async (): Promise<void> => {
		verified = true;
		asking = unsent ? 'unsent' : 'none';
		if (asking === 'none') await copyLink();
	};

	const turnOnShareLinks = () =>
		task.run(async () => {
			const outcome = await storage.remote.enableShareLinks();
			await reRead();
			asking = 'none';
			if (outcome.enabled) await shareOnceOn();
			else pages = outcome;
		});

	const checkPages = () =>
		task.run(async () => {
			const outcome = await storage.remote.checkShareLinks();
			if (!outcome.enabled) {
				pages = outcome;
				return;
			}
			pages = null;
			await shareOnceOn();
		});

	const syncAndCopy = () =>
		task.run(async () => {
			await storage.remote.sync('send');
			await reRead();
			await copyLink();
		});
</script>

<section class="flex flex-col items-start gap-3 pt-6">
	<h3 class="font-serif text-lg">Front Page</h3>
	<p class="max-w-prose text-sm opacity-70">
		List this Project on your site's Front Page. Unlisted Projects aren't private: anyone with the
		link can still open them.
	</p>
	<label class="flex items-center gap-3">
		<input
			type="checkbox"
			class="toggle toggle-sm"
			checked={project.onFrontPage}
			aria-label="Show on Front Page — {project.name}"
			onchange={(event) =>
				void session.setProjectOnFrontPage(directory, event.currentTarget.checked)}
		/>
		<span class="text-sm font-medium">Show on Front Page</span>
	</label>
	{#if shareLinks !== true}
		<p class="max-w-prose text-sm opacity-70">This takes effect once Share Links are on.</p>
	{/if}
</section>

<section class="flex flex-col items-start gap-3 pt-6">
	<h3 class="font-serif text-lg">Share Project</h3>
	<p class="max-w-prose text-sm opacity-70">
		Copy a link that opens this Project. Anyone with the link can see it.
	</p>
	{#if verified && link !== ''}
		<code class="text-xs break-all opacity-70">{link}</code>
	{/if}
	<BusyButton type="button" class="btn btn-sm" busy={task.working} onclick={shareProject}>
		{task.working ? 'Checking…' : 'Share Project'}<span class="sr-only"> {project.name}</span>
	</BusyButton>

	{#if asking === 'share-links'}
		<div class="flex max-w-prose flex-col items-start gap-2">
			<p class="text-sm">
				To share a link, turn on Share Links. This publishes your repository as a read-only website
				that anyone can open.
			</p>
			<BusyButton
				type="button"
				class="btn btn-primary btn-sm"
				busy={task.working}
				onclick={turnOnShareLinks}
			>
				{task.working ? 'Turning on…' : 'Turn Share Links on'}
			</BusyButton>
		</div>
	{/if}

	{#if pages !== null && !pages.enabled}
		<div class="max-w-prose">
			<PagesSetup {pages} busy={task.working} oncheck={checkPages} />
		</div>
	{/if}

	{#if asking === 'unsent'}
		<div class="flex max-w-prose flex-col items-start gap-2">
			<p class="text-sm">
				This Project has changes that aren't on GitHub yet. Sync first, or the link shows an older
				version.
			</p>
			<div class="flex flex-wrap gap-2">
				<BusyButton
					type="button"
					class="btn btn-primary btn-sm"
					busy={task.working}
					onclick={syncAndCopy}
				>
					{task.working ? 'Syncing…' : 'Sync and copy link'}
				</BusyButton>
				<button type="button" class="btn btn-sm" onclick={() => void copyLink()}>
					Copy link anyway
				</button>
			</div>
		</div>
	{/if}

	<p aria-live="polite" class="max-w-prose text-sm">
		{#if problem !== ''}
			{problem}
		{:else if copied}
			Link copied.
		{/if}
	</p>
</section>
