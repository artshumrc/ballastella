<script lang="ts">
	import {
		count,
		describeRemote,
		pagesSettingsUrl,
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
	import ExternalLink from './ExternalLink.svelte';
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
	const pagesSettings = $derived(bound === null ? '' : pagesSettingsUrl(bound));
	const withdrawalWarning = $derived(bound === null ? '' : shareLinksWithdrawalMessage(bound));

	const baselineSentence = $derived.by(() => {
		const record = storage.remote.baseline;
		if (bound === null) return '';
		return record === null
			? `Cannot tell what has changed since this Workspace and ${boundName} last agreed: there is ` +
					`no record of it on this computer.`
			: `Ballastella last agreed with ${boundName} at commit ${record.commit}, over ` +
					`${count(record.files.size, 'file')}.`;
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
		void storage.remote.hasShareLinks().then(
			(answer) => {
				shareLinks = answer;
			},
			() => {}
		);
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
			notice =
				`This Workspace no longer syncs with ${was}. Nothing there has been changed — ` +
				`everything in it is exactly as it was, and connecting again puts things back.`;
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
				Sending to <code>{boundName}</code> needs you to be signed in to GitHub. Getting from it does
				not.
			</p>
		{:else if readOnly}
			<Alert role="status" class="mt-3">
				<p>
					You can get changes from <code>{boundName}</code> into this Workspace, but you cannot send
					to it: GitHub does not give this sign-in write access there. Nothing is wrong with your
					work or your sign-in. If <code>{boundName}</code> is somebody else's, ask them for write access
					to it — or sync with a repository of your own instead.
				</p>
			</Alert>
		{/if}
		<p class="mt-3 max-w-prose text-sm opacity-70">
			If somebody else works in <code>{boundName}</code> too, the two of you can work on different Projects
			at the same time. What you cannot both do is align the same Map Image: whoever syncs second is asked
			which of the two Alignments to keep.
		</p>
		<p class="mt-3 max-w-prose">
			With Share Links on, your map answers at
			<code>{siteAddress}</code>.
		</p>
		{#if storage.github.signedIn && shareLinks !== null}
			{#if pages?.enabled}
				<p class="mt-3 max-w-prose" data-testid="pages-enabled">
					Anybody you give that address to can now open your map there. It appears the first time
					you Sync.
				</p>
			{:else if shareLinks !== true}
				<p class="mt-3 max-w-prose">
					That address answers nothing yet. Your work is on GitHub either way — Share Links is what
					also lets other people open it.
				</p>
				{#if storage.github.pagesSetupByHand}
					<p class="mt-2 max-w-prose">
						GitHub Pages is one setting you turn on yourself. Then turn Share Links on here.
					</p>
					<ExternalLink class="btn mt-2 btn-sm" href={pagesSettings}>
						Open GitHub Pages settings
					</ExternalLink>
				{/if}
				<BusyButton
					busy={task.working}
					class="btn mt-2 btn-sm"
					data-testid="enable-pages"
					onclick={enablePages}
				>
					{task.working ? 'Asking GitHub…' : 'Turn Share Links on'}
				</BusyButton>
			{/if}
		{/if}
		{#if pages && !pages.enabled}
			<Alert role="status" text={pages.instruction} class="mt-3">
				{#if pages.next === 'guided'}
					<p>
						<ExternalLink class="link" href={pages.settingsUrl}>
							Open Settings → Pages for {boundName}
						</ExternalLink>
						— set Source to “Deploy from a branch”, choose
						<code>{pages.branch}</code> and
						<code>/ (root)</code>, and press Save.
					</p>
					<BusyButton busy={task.working} class="btn btn-sm" onclick={checkPages}>
						{task.working ? 'Asking GitHub…' : 'Check again'}
					</BusyButton>
				{/if}
			</Alert>
		{/if}
		{#if shareLinks === true && storage.github.signedIn}
			{#if withdrawing}
				<Alert text={withdrawalWarning} class="mt-3">
					<div class="flex flex-wrap gap-2">
						<BusyButton busy={task.working} class="btn btn-sm btn-warning" onclick={withdrawPages}>
							{task.working ? 'Asking GitHub…' : 'Withdraw Share Links'}
						</BusyButton>
						<button class="btn btn-ghost btn-sm" onclick={() => (withdrawing = false)}>
							Keep them
						</button>
					</div>
				</Alert>
			{:else}
				<button class="btn mt-3 btn-ghost btn-sm" onclick={() => (withdrawing = true)}>
					Withdraw Share Links…
				</button>
			{/if}
		{/if}
		<Alert role="status" text={withdrawalNotice} class="mt-3" />
		<div class="mt-3 flex flex-wrap items-center gap-2">
			<BusyButton busy={storage.remote.status.checking} class="btn btn-sm" onclick={check}>
				Check Remote Status
			</BusyButton>
			<button class="btn btn-sm" onclick={chooseAnother}> Choose a different repository </button>
			<button class="btn btn-sm" onclick={() => void copyAddress()}> Copy the address </button>
			<BusyButton
				busy={task.working}
				class="btn btn-outline btn-sm btn-warning"
				onclick={disconnect}
			>
				Disconnect from {boundName}
			</BusyButton>
			<p aria-live="polite" class="text-sm opacity-70">
				{copied ? 'The address is on your clipboard.' : ''}
			</p>
		</div>
	</section>
{/if}

<Alert role="status" text={notice} class="mt-3" />
<Alert text={task.problem} class="mt-3" />
