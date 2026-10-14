<script lang="ts">
	import { tick } from 'svelte';

	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { describeReviewSubject, messageOf } from '@ballastella/core';

	import { Task } from '$lib/task.svelte.js';
	import { useWorkspaceHost } from '$lib/workspace-storage.svelte.js';

	import Alert from './Alert.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';

	const host = useWorkspaceHost();
	const storage = $derived(host.storage);
	const review = $derived(storage?.review ?? null);
	let confirmingDiscard = $state(false);
	let confirmingImport = $state(false);
	const importing = new Task();
	let announcement = $state('');
	let announcementLine: HTMLElement | null = $state(null);
	let importButton: HTMLElement | null = $state(null);
	const importProgress = $derived.by(() => {
		const transfer = storage?.transfer;
		if (!importing.working || !transfer || transfer.kind !== 'import' || transfer.finished)
			return '';
		return `Copying ${transfer.subject}: ${transfer.files} of ${transfer.totalFiles} files.`;
	});

	const destination = $derived(review?.origin ?? null);
	const subject = $derived(review === null ? '' : describeReviewSubject(review));

	const withProblem = (said: string): string =>
		storage?.problem ? `${said} ${storage.problem}` : said;

	async function leave(): Promise<void> {
		if (!storage) return;
		await storage.leaveReview();
		announcement = withProblem(
			`Left the review copy. You're back in your own Workspace, “${storage.name}”.`
		);
	}

	async function importReviewed(): Promise<void> {
		if (importing.working) return;
		confirmingImport = false;
		if (!storage) return;
		await importing.run(async () => {
			const imported = await storage.importReview();
			announcement = imported.incomplete
				? imported.incomplete
				: `Imported “${imported.name}” into “${imported.workspace}”, and discarded the review copy.`;
			// eslint-disable-next-line svelte/no-navigation-without-resolve
			await goto(`${resolve('/')}?p=${encodeURIComponent(imported.directory)}`, {
				replaceState: true,
				noScroll: true,
				keepFocus: true
			}).catch(() => undefined);
			await tick();
			announcementLine?.focus();
		});
		if (importing.problem === '') return;
		await tick();
		importButton?.focus();
	}

	async function discard(): Promise<void> {
		confirmingDiscard = false;
		if (!storage) return;
		const discarded = storage.name;
		try {
			await storage.discardReview();
			announcement = withProblem(`Discarded the review copy “${discarded}” and everything in it.`);
		} catch (cause) {
			announcement = messageOf(cause);
		}
	}
</script>

{#if review !== null && storage !== null}
	<section
		aria-label="Review copy"
		class="flex flex-wrap items-center gap-3 border-b border-warning bg-warning/15 px-4 py-2 text-sm"
	>
		<p class="grow">
			<strong>Review copy.</strong>
			This Workspace holds only {subject}. Your own Workspaces aren't affected unless you import it,
			and discarding the review copy deletes everything in it.
			{#if destination === null}
				<span>
					This copy doesn't record which Workspace it was opened from, so it can't be imported. Go
					back to your own Workspace and import the file or link from there.
				</span>
			{/if}
		</p>
		{#if destination !== null}
			<button
				bind:this={importButton}
				class="btn btn-primary btn-sm"
				class:btn-disabled={importing.working}
				aria-disabled={importing.working}
				onclick={() => !importing.working && (confirmingImport = true)}
			>
				Import into “{destination.name}”
			</button>
		{/if}
		<button class="btn btn-sm" onclick={() => void leave()}> Back to my Workspace </button>
		<button class="btn btn-outline btn-error btn-sm" onclick={() => (confirmingDiscard = true)}>
			Discard this review copy
		</button>
	</section>
{/if}

<p
	bind:this={announcementLine}
	tabindex="-1"
	aria-live="polite"
	class="px-4 text-sm"
	class:sr-only={announcement === ''}
	class:py-2={announcement !== ''}
>
	{announcement}
</p>

<p aria-live="polite" class="px-4 text-sm" class:sr-only={importProgress === ''}>
	{importProgress}
</p>

<Alert text={importing.problem} tone="error" class="m-4" />

{#if review !== null && storage !== null && destination !== null}
	<ConfirmDialog
		bind:open={confirmingImport}
		title={`Import into “${destination.name}”`}
		confirm="Import and discard the review copy"
		confirmClass="btn-primary"
		onconfirm={importReviewed}
	>
		<p>
			Copy {subject} <strong>as it is now</strong>, including any edits you've made here, into
			<strong>{destination.name}</strong>? Its Map Images arrive as new ones, so nothing you've
			already aligned changes.
		</p>
		<p class="mt-3 text-sm opacity-70">
			The review copy <strong>“{storage.name}”</strong> is discarded only after the import succeeds. If
			anything goes wrong, it stays as it is and you can try again.
		</p>
	</ConfirmDialog>
{/if}

{#if review !== null && storage !== null}
	<ConfirmDialog
		bind:open={confirmingDiscard}
		title="Discard this review copy"
		confirm="Discard this review copy"
		onconfirm={discard}
	>
		<p>
			Discard <strong>{storage.name}</strong>, the review copy holding {subject}? Everything in it
			is deleted: the Project, its Annotations, Map Images and Alignments. This can't be undone.
		</p>
		<p class="mt-3 text-sm opacity-70">
			Your own Workspaces aren't affected, and the file you were sent is unchanged, so you can open
			it again. To keep this Project, import it instead.
		</p>
	</ConfirmDialog>
{/if}
