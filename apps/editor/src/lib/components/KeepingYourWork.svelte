<script lang="ts">
	import {
		count,
		describeBytes,
		deriveStorageDurability,
		type StorageDurability
	} from '@ballastella/core';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';

	import InstallOffer from '$lib/pwa/InstallOffer.svelte';
	import { useInstalledApp } from '$lib/pwa/installed-app.svelte.js';
	import { Task } from '$lib/task.svelte.js';

	import BusyButton from './BusyButton.svelte';
	import type { WorkspaceStorage } from '../workspace-storage.svelte.js';

	let { storage }: { storage: WorkspaceStorage } = $props();

	const app = useInstalledApp();

	const durability = $derived<StorageDurability | null>(
		storage.storageAnswers === null
			? null
			: deriveStorageDurability({
					...storage.storageAnswers,
					installed: app.installed,
					fileSystemAccess: storage.canChooseFolder
				})
	);

	const DURABILITY_LEAD: Record<StorageDurability['kind'], string> = {
		granted: "Kept. This browser won't clear your Workspace to free up space.",
		'can-ask': 'Not kept yet. You can ask this browser to keep it.',
		'install-to-keep': 'Not kept yet. Install Ballastella to keep it.',
		'seven-day': 'This browser deletes your Workspace after seven days without a visit.',
		ephemeral: "This window doesn't keep anything. Your work is lost when you close it.",
		unknown: "This browser doesn't say whether it will keep your Workspace."
	};

	let durabilityShown = $state(false);
	let keeping = $state('');

	async function askToKeepStorage(): Promise<void> {
		keeping = '';
		await storage.askToKeepStorage();
		keeping =
			durability?.kind === 'granted'
				? 'Kept. This browser will keep your Workspace, and you can store much more in it.'
				: "This browser didn't allow it. Keep a backup instead.";
	}

	const task = new Task();
	let transfer = $state('');
	let outcome = $state('');
	let restoreInput = $state<HTMLInputElement | null>(null);
	let discarded = $state('');

	function transferring(label: string, act: () => Promise<string>): Promise<void> {
		outcome = '';
		transfer = label;
		return task.run(async () => {
			try {
				outcome = await act();
			} finally {
				transfer = '';
			}
		});
	}

	const backUp = () =>
		transferring(`Backing up “${storage.name}”…`, async () => {
			const backup = await storage.backUp((progress) => {
				transfer = `Backing up “${storage.name}”… ${progress.files} of ${progress.totalFiles} files.`;
			});
			return (
				`Backed up ${count(backup.totalFiles, 'file')}, ` +
				`${describeBytes(backup.totalBytes)}, to “${backup.fileName}”.` +
				(backup.displayName === backup.workspaceName
					? ''
					: ` Restoring it creates a Workspace called “${backup.workspaceName}”, because ` +
						`Workspace names can only use letters, numbers, spaces and “-_()”.`)
			);
		});

	function restore(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		void transferring(`Restoring from “${file.name}”…`, async () => {
			const restored = await storage.restoreFrom(file, (progress) => {
				transfer = `Restoring from “${file.name}”… ${progress.files} files so far.`;
			});
			return restored.notice;
		});
	}

	const moveIntoFolder = () =>
		transferring(`Moving “${storage.name}” into the folder you choose…`, () =>
			storage.moveIntoFolder((progress) => {
				transfer = `Copying “${storage.name}” into the folder… ${progress.files} of ${progress.totalFiles} files.`;
			})
		);

	function discardOrphanedJournal(key: string): void {
		const dropped = storage.discardOrphanedJournal(key);
		const parts = [
			...(dropped.edits > 0 ? [count(dropped.edits, 'unsaved change')] : []),
			...(dropped.deletions > 0 ? [count(dropped.deletions, 'unfinished deletion')] : [])
		];
		discarded =
			parts.length > 0
				? `Discarded ${parts.join(' and ')} for “${storage.workspaceLabel(key)}”. No Workspace was changed.`
				: `Nothing left to discard for “${storage.workspaceLabel(key)}”. It had already been cleared.`;
	}
</script>

<section class="mt-10 flex flex-col items-start gap-3 border-t border-rule pt-6">
	<h2 class="font-serif text-lg">Keeping your work</h2>

	{#if storage.backing === 'folder'}
		{#if !app.installed}
			<p class="text-sm opacity-70">
				Install Ballastella to let your browser keep permission to access this Workspace folder
				between visits.
			</p>
		{/if}
	{:else if durability !== null}
		{#if durability.kind === 'seven-day'}
			<div class="alert items-start alert-soft alert-warning">
				<TriangleAlert class="size-5 shrink-0" aria-hidden="true" />
				<div class="flex flex-col items-start gap-2">
					<p class="font-semibold">
						{DURABILITY_LEAD[durability.kind]}
					</p>
					<div class="flex flex-col items-start gap-2 text-sm">
						<p>
							If you use this browser for seven days without opening Ballastella, everything in this
							Workspace is deleted. A tap, click or keypress on the page counts as a visit;
							<strong>scrolling doesn't</strong>.
						</p>
						<p>
							<strong>Add Ballastella to your Home Screen to stop this.</strong> This browser only
							keeps storage for installed apps. Do it
							<strong>before you bring in large Map Images</strong>: the Home Screen copy starts
							empty, so anything already here has to be restored into it from a backup.
						</p>
					</div>
				</div>
			</div>
		{:else}
			<div class="flex flex-col items-start gap-2">
				<div class="flex flex-wrap items-center gap-2">
					<p class="text-sm {durability.kind === 'ephemeral' ? 'text-warning' : 'opacity-70'}">
						{DURABILITY_LEAD[durability.kind]}
					</p>
					<button
						type="button"
						class="btn btn-outline btn-xs"
						aria-controls="durability-detail"
						aria-expanded={durabilityShown}
						onclick={() => (durabilityShown = !durabilityShown)}
					>
						{durabilityShown ? 'Hide details' : 'Learn more'}
					</button>
				</div>
				{#if durabilityShown}
					<div
						id="durability-detail"
						class="flex max-w-prose flex-col items-start gap-2 rounded-box bg-base-200 px-3 py-2 text-sm"
					>
						{#if durability.kind === 'granted'}
							<p>
								This browser won't clear your Workspace to free up space. It's still one computer,
								so keep a backup in case you lose it.
							</p>
						{:else if durability.kind === 'can-ask'}
							<p>
								Your browser will ask you to confirm. Saying yes also raises how much you can store
								here, from about 10 GB to around half this disk.
							</p>
							<button type="button" class="btn btn-sm" onclick={() => void askToKeepStorage()}>
								Ask to keep my work…
							</button>
							<p aria-live="polite">{keeping}</p>
						{:else if durability.kind === 'install-to-keep'}
							<p>
								<strong>Installing Ballastella makes this browser keep your work.</strong> Browsers keep
								storage for installed apps without asking. The install option is below.
							</p>
							<p>
								Or move this Workspace into a folder on your computer. Then the files are yours, and
								no browser can clear them.
							</p>
						{:else if durability.kind === 'ephemeral'}
							<p>
								This browser isn't keeping anything between visits, as in a private window.
								Everything in this Workspace is lost when the window closes.
							</p>
						{:else}
							<p>
								This browser doesn't say whether it might clear your Workspace to free up space.
								Assume it might: keep a backup, or move this Workspace into a folder on your
								computer.
							</p>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	{/if}

	<InstallOffer />

	<h3 class="mt-3 text-sm font-semibold">Backing up and restoring</h3>
	<p class="text-sm opacity-70">
		One <code>.tar</code> file with this whole Workspace. Restoring always creates a <em>new</em>
		Workspace and switches to it. It never overwrites or merges.
	</p>

	{#if storage.review !== null}
		<p class="text-sm text-warning">
			This is a review copy of someone else's Project, so you can't back it up. You can still
			restore a backup into a new Workspace of your own.
		</p>
	{/if}

	{#if storage.unavailable}
		<p class="text-sm text-warning">
			This Workspace hasn't opened yet, so you can't back it up. Reload the page to clean up the
			unfinished transfer.
		</p>
	{/if}

	<div class="flex flex-wrap gap-2">
		{#if storage.review === null && !storage.unavailable}
			<BusyButton
				busy={task.working}
				class="btn btn-sm"
				data-testid="back-up-workspace"
				onclick={backUp}
			>
				Back up “{storage.name}”
			</BusyButton>
		{/if}
		<BusyButton busy={task.working} class="btn btn-sm" onclick={() => restoreInput?.click()}>
			Restore from a backup…
		</BusyButton>
		<input
			bind:this={restoreInput}
			accept=".tar,application/x-tar"
			aria-label="Choose a backup file to restore"
			class="sr-only"
			data-testid="restore-file"
			onchange={restore}
			type="file"
		/>
	</div>

	{#if storage.backing === 'folder'}
		<h3 class="mt-3 text-sm font-semibold">Where this Workspace's files are</h3>
		<p class="text-sm opacity-70">
			A folder on this computer: <code>{storage.folderName}</code>. These are real files you can
			back up, sync or commit yourself.
		</p>
	{:else if storage.canChooseFolder}
		<h3 class="mt-3 text-sm font-semibold">Where this Workspace's files are</h3>
		<p class="text-sm opacity-70">
			This browser's own storage: <code>{storage.workspaceName}</code>. Kept between visits, but not
			visible as files or shared with other browsers.
		</p>
		<BusyButton busy={task.working} class="btn btn-sm" onclick={moveIntoFolder}>
			Move this Workspace into a folder…
		</BusyButton>
		<p class="text-sm opacity-70">
			Choose an empty folder and this Workspace's files are copied into it. The copy in browser
			storage stays as it is, so you can check the folder first, then delete the old copy from the
			Workspace list.
		</p>
	{/if}

	{#if transfer}
		<p class="text-sm">{transfer}</p>
	{/if}
	<p aria-live="polite" class="text-sm" data-testid="transfer-outcome">{outcome}</p>
	{#if task.problem}
		<div role="alert" class="alert items-start alert-soft alert-warning">
			<TriangleAlert class="size-5 shrink-0" aria-hidden="true" />
			<p>{task.problem}</p>
		</div>
	{/if}

	{#if storage.orphanedJournals.length > 0}
		<div class="flex flex-col items-start gap-3" aria-live="polite">
			<h3 class="mt-3 text-sm font-semibold">Unsaved changes for a missing Workspace</h3>
			<div class="alert items-start alert-soft alert-warning">
				<TriangleAlert class="size-5 shrink-0" aria-hidden="true" />
				<div class="flex flex-col items-start gap-2">
					<p>
						Kept for {storage.orphanedJournals.length === 1 ? 'a Workspace' : 'Workspaces'} not in this
						list: {storage.orphanedJournals.map((key) => storage.workspaceLabel(key)).join(', ')}.
						Open that Workspace to put the changes back, or discard them if it's gone for good.
					</p>
					{#each storage.orphanedJournals as key (key)}
						<button class="btn btn-sm" onclick={() => discardOrphanedJournal(key)}>
							Discard changes for {storage.workspaceLabel(key)}
						</button>
					{/each}
				</div>
			</div>
		</div>
	{/if}
	<p aria-live="polite" class="text-sm">{discarded}</p>
</section>
