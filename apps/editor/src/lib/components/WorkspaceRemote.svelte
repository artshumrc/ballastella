<script lang="ts">
	import {
		count,
		describeRemote,
		guidedPagesStep,
		publishedSiteUrl,
		shareLinksWithdrawalMessage,
		type RemotePagesOutcome,
		type RemoteRights
	} from '@ballastella/core';

	import { connectSequence } from '$lib/connect-sequence.svelte.js';
	import { Task } from '$lib/task.svelte.js';
	import { copyText } from '$lib/text';

	import Alert from './Alert.svelte';
	import BusyButton from './BusyButton.svelte';
	import PagesSetup from './PagesSetup.svelte';
	import type { WorkspaceStorage } from '../workspace-storage.svelte.js';

	let {
		storage,
		onclose
	}: {
		storage: WorkspaceStorage;
		onclose: () => void;
	} = $props();

	let rights = $state<RemoteRights | null>(null);
	let rightsAsked = $state(false);
	let pages = $state<RemotePagesOutcome | null>(null);
	let shareLinks = $state<boolean | null>(null);
	const task = new Task();
	let withdrawing = $state(false);
	let withdrawalNotice = $state('');
	let notice = $state('');
	let copied = $state(false);
	const bound = $derived(storage.remote.bound);
	const boundName = $derived(bound === null ? '' : describeRemote(bound));
	const readOnly = $derived(storage.github.signedIn && rights?.canPush === false);
	const siteAddress = $derived(bound === null ? '' : publishedSiteUrl(bound));
	const withdrawalWarning = $derived(bound === null ? '' : shareLinksWithdrawalMessage(bound));

	const baselineSentence = $derived.by(() => {
		const record = storage.remote.baseline;
		if (bound === null) return '';
		return record === null
			? 'There is no record of a previous sync on this computer.'
			: `The last sync covered ${count(record.files.size, 'file')}.`;
	});

	$effect(() => {
		if (bound === null || !storage.github.signedIn || rightsAsked) return;
		rightsAsked = true;
		void storage.remote.readRights().then(
			(answer) => {
				rights = answer;
			},
			() => {}
		);
	});

	$effect(() => {
		void storage.remote.status.shareLinks;
		if (bound === null) return;
		void storage.remote
			.hasShareLinks()
			.then(async (answer) => {
				shareLinks = answer;
				if (!answer || !storage.github.signedIn || pages !== null) return;
				if ((await storage.remote.verifyShareLinks()) !== '') pages = guidedPagesStep(bound);
			})
			.catch(() => {});
	});

	const enablePages = () =>
		task.run(async () => {
			pages = await storage.remote.enableShareLinks();
			shareLinks = true;
		});

	const checkPages = () =>
		task.run(async () => {
			pages = await storage.remote.checkShareLinks();
		});

	const withdrawPages = () =>
		task.run(async () => {
			const withdrawal = await storage.remote.withdrawShareLinks();
			withdrawing = false;
			withdrawalNotice = withdrawal.notice;
			pages = null;
			shareLinks = await storage.remote.hasShareLinks();
		});

	function disconnect(): Promise<void> {
		notice = '';
		const was = boundName;
		rights = null;
		rightsAsked = false;
		return task.run(async () => {
			await storage.remote.unbind();
			notice = `Disconnected from ${was}. The repository is unchanged; you can connect again any time.`;
		});
	}

	function check(): void {
		onclose();
		void storage.remote.check();
	}

	function chooseAnother(): void {
		onclose();
		connectSequence.open = true;
	}

	async function copyAddress(): Promise<void> {
		copied = false;
		const refusal = await copyText(siteAddress);
		copied = refusal === '';
		if (!copied) task.problem = refusal;
	}
</script>

{#if bound !== null}
	<section class="mt-4 border-t border-base-300 pt-3">
		<h3 class="font-semibold">On GitHub</h3>
		<p class="mt-1 max-w-prose">
			This Workspace syncs with <code>{boundName}</code>.
		</p>
		<p class="mt-1 max-w-prose text-sm opacity-70">
			{baselineSentence}
		</p>
		{#if !storage.github.signedIn}
			<p class="mt-3 max-w-prose text-sm">
				Sign in to GitHub to send changes. You can get changes without signing in.
			</p>
		{:else if readOnly}
			<Alert role="status" class="mt-3">
				<p>
					You can get changes from <code>{boundName}</code> but not send to it. If it's someone else's,
					ask them for write access, or connect a repository of your own.
				</p>
			</Alert>
		{/if}
		<p class="mt-3 max-w-prose text-sm opacity-70">
			Working with someone else in this repository? You can each edit different Projects. If you
			both align the same Map Image, whoever syncs second chooses which Alignment to keep.
		</p>

		<h4 class="mt-4 font-semibold">Share Links</h4>
		<p class="mt-1 max-w-prose text-sm opacity-70">
			Share Links publish this repository as a website at <code>{siteAddress}</code>, so you can
			send people a link to a Project. Anyone can open the site, and everything in the repository
			can be read from it.
		</p>
		{#if storage.github.signedIn && shareLinks !== null}
			{#if pages?.enabled}
				<p class="mt-3 max-w-prose" data-testid="pages-enabled">
					Share Links are on. The site appears after your next sync.
				</p>
			{:else if shareLinks !== true}
				{#if storage.remote.baseline === null}
					<p class="mt-2 max-w-prose text-sm">Sync once before turning them on.</p>
				{/if}
				<BusyButton
					busy={task.working}
					class="btn mt-2 btn-sm"
					data-testid="enable-pages"
					onclick={enablePages}
				>
					{task.working ? 'Turning on…' : 'Turn Share Links on'}
				</BusyButton>
			{/if}
		{/if}
		{#if pages && !pages.enabled}
			<PagesSetup {pages} busy={task.working} oncheck={checkPages} />
		{/if}
		{#if shareLinks === true && storage.github.signedIn}
			{#if withdrawing}
				<Alert text={withdrawalWarning} class="mt-3">
					<div class="flex flex-wrap gap-2">
						<BusyButton busy={task.working} class="btn btn-sm btn-warning" onclick={withdrawPages}>
							{task.working ? 'Turning off…' : 'Turn off Share Links'}
						</BusyButton>
						<button class="btn btn-ghost btn-sm" onclick={() => (withdrawing = false)}>
							Keep them on
						</button>
					</div>
				</Alert>
			{:else}
				<button class="btn mt-3 btn-ghost btn-sm" onclick={() => (withdrawing = true)}>
					Turn off Share Links…
				</button>
			{/if}
		{/if}
		<Alert role="status" text={withdrawalNotice} class="mt-3" />
		<div class="mt-4 flex flex-wrap items-center gap-2">
			<BusyButton busy={storage.remote.status.checking} class="btn btn-sm" onclick={check}>
				Check for changes
			</BusyButton>
			<button class="btn btn-sm" onclick={chooseAnother}> Choose a different repository </button>
			{#if shareLinks === true}
				<button class="btn btn-sm" onclick={() => void copyAddress()}> Copy site address </button>
			{/if}
			<BusyButton
				busy={task.working}
				class="btn btn-outline btn-sm btn-warning"
				onclick={disconnect}
			>
				Disconnect from {boundName}
			</BusyButton>
			<p aria-live="polite" class="text-sm opacity-70">
				{copied ? 'Address copied.' : ''}
			</p>
		</div>
	</section>
{/if}

<Alert role="status" text={notice} class="mt-3" />
<Alert text={task.problem} class="mt-3" />
