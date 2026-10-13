<script lang="ts">
	import type { ProjectFile } from '@ballastella/core';

	import BusyButton from '$lib/components/BusyButton.svelte';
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
	const problem = $derived(task.problem || refusal);

	export async function reRead(): Promise<void> {
		shareLinks = await storage.remote.hasShareLinks();
		unsent = (await storage.remote.projectReach(directory)).unsent;
	}

	const forget = (): void => {
		copied = false;
		refusal = '';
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
			refusal = await storage.remote.verifyShareLinks();
			if (refusal !== '') return;
			verified = true;
			await copyLink();
		});
	}

	const turnOnShareLinks = () =>
		task.run(async () => {
			const outcome = await storage.remote.enableShareLinks();
			await reRead();
			if (!outcome.enabled) throw new Error(outcome.instruction);
			verified = true;
			asking = unsent ? 'unsent' : 'none';
			if (asking === 'none') await copyLink();
		});

	const syncAndCopy = () =>
		task.run(async () => {
			await storage.remote.sync('send');
			await reRead();
			await copyLink();
		});
</script>

<section class="flex flex-col items-start gap-3 pt-6">
	<h3 class="font-serif text-lg">Front page</h3>
	<p class="max-w-prose text-sm opacity-70">
		Whether a Reader arriving at your site's front page is offered this Project. It is not privacy:
		the repository is readable and the Project's own link opens it for anybody who has the link,
		whether or not the front page lists it.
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
		<p class="max-w-prose text-sm opacity-70">
			This Workspace has no front page yet. Turning Share Links on gives it one, and this choice is
			waiting for it.
		</p>
	{/if}
</section>

<section class="flex flex-col items-start gap-3 pt-6">
	<h3 class="font-serif text-lg">Share Project</h3>
	<p class="max-w-prose text-sm opacity-70">
		A link that opens this Project alone. It works whether or not the front page lists it.
	</p>
	{#if verified && link !== ''}
		<code class="text-xs break-all opacity-70">{link}</code>
	{/if}
	<BusyButton type="button" class="btn btn-sm" busy={task.working} onclick={shareProject}>
		{task.working ? 'Checking Pages…' : 'Share Project'}<span class="sr-only"> {project.name}</span>
	</BusyButton>

	{#if asking === 'share-links'}
		<div class="flex max-w-prose flex-col items-start gap-2">
			<p class="text-sm">
				This Workspace has no Share Links yet, so there is no address to give anybody. Turning them
				on adds a read-only reading site to your repository; your own files travel either way.
			</p>
			<BusyButton
				type="button"
				class="btn btn-primary btn-sm"
				busy={task.working}
				onclick={turnOnShareLinks}
			>
				{task.working ? 'Asking GitHub…' : 'Turn Share Links on'}
			</BusyButton>
		</div>
	{/if}

	{#if asking === 'unsent'}
		<div class="flex max-w-prose flex-col items-start gap-2">
			<p class="text-sm">
				This Project has work GitHub has not got. A Reader following the link now would see the last
				version that reached it, or nothing at all if none of it has.
			</p>
			<div class="flex flex-wrap gap-2">
				<BusyButton
					type="button"
					class="btn btn-primary btn-sm"
					busy={task.working}
					onclick={syncAndCopy}
				>
					{task.working ? 'Sending…' : 'Sync and copy the link'}
				</BusyButton>
				<button type="button" class="btn btn-sm" onclick={() => void copyLink()}>
					Copy the link anyway
				</button>
			</div>
		</div>
	{/if}

	<p aria-live="polite" class="max-w-prose text-sm">
		{#if problem !== ''}
			{problem}
		{:else if copied}
			The link is on your clipboard.
		{/if}
	</p>
</section>
