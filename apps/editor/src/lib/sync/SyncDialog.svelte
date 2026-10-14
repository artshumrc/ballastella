<script lang="ts">
	import { tick } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';

	import {
		MAX_SENT_FILES,
		RemoteSendCredentialError,
		STATIC_HOSTING_LIMIT_BYTES,
		count,
		describeBytes,
		describeOutboundRemovals,
		describeChanges,
		describeRemote,
		describeSyncPlan,
		describeTokenProblem,
		personalAccessTokenUrl,
		messageOf,
		type AlignmentChoice,
		type AlignmentQuestion,
		type Change,
		type OutboundDeletionPreview,
		type ProjectSummary,
		type PublishedSitePlan,
		type PublishedSite,
		type RemoteSendPlan,
		type SyncColumn,
		type SyncMode,
		type SyncPlan
	} from '@ballastella/core';

	import Alert from '../components/Alert.svelte';
	import BusyButton from '../components/BusyButton.svelte';
	import ExternalLink from '../components/ExternalLink.svelte';
	import ModalDialog from '../components/ModalDialog.svelte';
	import TokenField from '../components/TokenField.svelte';
	import { connectSequence } from '../connect-sequence.svelte.js';
	import type { EditorSession } from '../editor-session.svelte.js';
	import Toast from '../toasts/Toast.svelte';
	import { SyncFailure, type SyncOutcome } from '../remote.svelte.js';
	import type { WorkspaceStorage } from '../workspace-storage.svelte.js';
	import { describeSyncProgress, type SyncProgress } from './sync-progress.js';

	let {
		storage,
		open = $bindable(false),
		syncing = $bindable(false),
		progress = $bindable<SyncProgress | null>(null),
		restoreFocusTo,
		onrepositorysettings
	}: {
		storage: WorkspaceStorage;
		open?: boolean;
		syncing?: boolean;
		progress?: SyncProgress | null;
		restoreFocusTo?: () => HTMLElement | null | undefined;
		onrepositorysettings?: () => void;
	} = $props();

	const session = $derived(storage.session);
	const remote = $derived(storage.remote.bound);
	const tokenHref = $derived(
		personalAccessTokenUrl({ owner: remote?.owner ?? '', workspace: storage.name })
	);
	const signedIn = $derived(storage.github.signedIn);
	let plan = $state<PublishedSitePlan | null>(null);
	let site = $state<PublishedSite | null>(null);
	let upload = $state<RemoteSendPlan | null>(null);
	let problem = $state('');
	let canSend = $state<boolean | null>(null);
	let overwriteAgreed = $state(false);
	let outbound = $state<OutboundDeletionPreview | null>(null);
	let askingSharing = $state(false);
	let alignmentQuestions = $state<readonly AlignmentQuestion[]>([]);
	const alignmentChoices = new SvelteMap<string, AlignmentChoice>();
	let failure = $state('');
	let plannedProjectKey = '';
	let running = $state<SyncMode | null>(null);
	let token = $state('');
	let signingIn = $state(false);
	let rightsNotice = $state('');

	let detailsShown = $state(false);
	let done = $state<SyncOutcome | null>(null);
	let staleness = $state('');

	const describeWhen = (at: Date): string =>
		at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

	const projectStateKey = (projects: readonly ProjectSummary[]): string =>
		projects
			.map(
				(project) =>
					`${project.directory}\u0000${project.name}\u0000${project.onFrontPage}\u0000${project.problem}`
			)
			.join('\u0001');

	const forget = () => {
		plan = null;
		site = null;
		canSend = null;
		upload = null;
		problem = '';
		overwriteAgreed = false;
		outbound = null;
		askingSharing = false;
		progress = null;
		rightsNotice = '';
		alignmentQuestions = [];
		alignmentChoices.clear();
	};

	const reset = () => {
		forget();
		failure = '';
		done = null;
	};

	let plannedFor: EditorSession | null = null;
	let shownFor: EditorSession | null = null;
	let planning = 0;

	$effect(() => {
		const active = session;
		if (shownFor !== active) {
			shownFor = active;
			done = null;
			staleness = '';
			failure = '';
			problem = '';
			rightsNotice = '';
		}
		if (!open) {
			plannedFor = null;
			plannedProjectKey = '';
			return;
		}
		const currentProjectKey = projectStateKey(active.projects);
		if (plannedFor === active && plannedProjectKey === currentProjectKey) return;
		plannedFor = active;
		plannedProjectKey = currentProjectKey;
		reset();
		token = '';
		void readBothSides(++planning);
	});

	async function readBothSides(mine: number): Promise<void> {
		if (storage.remote.bound === null) return;
		try {
			const read = await storage.remote.planSync();
			if (mine !== planning) return;
			alignmentQuestions = read.questions;
			site = read.site;
			plan = read.plan;
			canSend = read.canSend;
			upload = read.forecast;
			staleness = read.staleness;
		} catch (cause) {
			if (cause instanceof RemoteSendCredentialError) storage.github.signOut();
			if (mine !== planning) return;
			problem = messageOf(cause);
		}
	}

	const projectNames = $derived(
		new Map(session.projects.map((project) => [project.directory, project.name]))
	);

	const sync = $derived<SyncPlan | null>(
		upload === null ? null : describeSyncPlan(upload, projectNames)
	);

	const anythingIn = (column: SyncColumn): boolean =>
		column.added.length + column.changed.length + column.removed.length > 0;

	const parts = (column: SyncColumn) => [
		{ heading: 'New', changes: column.added },
		{ heading: 'Changed', changes: column.changed },
		{ heading: 'Will be removed', changes: column.removed, removal: true }
	];

	const siteIsCurrent = $derived(
		plan === null ||
			(site !== null &&
				staleness === '' &&
				site.baseMapBundled === plan.baseMapBundled &&
				site.baseMapAssetsBundled === plan.baseMapAssetsBundled)
	);

	const somethingToGet = $derived(sync !== null && anythingIn(sync.toGet));
	const somethingToSend = $derived(upload !== null && (!upload.unchanged || !siteIsCurrent));

	const nothingToDo = $derived(
		sync !== null && !somethingToGet && !somethingToSend && sync.conflicts.length === 0
	);

	const somethingToResolve = $derived(sync !== null && sync.conflicts.length > 0);

	const contested = $derived<readonly Change[]>(
		sync === null
			? []
			: describeChanges(
					sync.conflicts.map((row) => row.path),
					projectNames
				)
	);

	const askToOverwrite = async () => {
		const forecast = upload;
		const bound = storage.remote.bound;
		if (
			askingSharing ||
			overwriteAgreed ||
			outbound !== null ||
			forecast === null ||
			bound === null
		) {
			return;
		}
		askingSharing = true;
		try {
			const sharing = await storage.remote.readSharing().catch(() => ({
				shared: true,
				known: false,
				owner: bound.owner,
				others: []
			}));
			if (!sharing.shared) {
				overwriteAgreed = true;
				return;
			}
			outbound = describeOutboundRemovals({
				remote: bound,
				sharing,
				removed: forecast.overwrites,
				source: forecast.overwriteSource.keys()
			});
		} finally {
			askingSharing = false;
		}
	};

	const run = async (mode: SyncMode) => {
		if (syncing || remote === null) return;
		if (mode !== 'get' && (!signedIn || canSend !== true)) return;
		if (mode === 'overwrite' && !overwriteAgreed) return;
		running = mode;
		syncing = true;
		failure = '';
		try {
			const outcome = await storage.remote.sync(mode, {
				site: plan,
				overwrite: upload?.overwrites ?? [],
				alignmentChoices,
				onProgress: (seen) => (progress = seen)
			});
			staleness = '';
			open = false;
			await tick();
			done = outcome;
		} catch (cause) {
			const stopped = cause instanceof SyncFailure ? cause : new SyncFailure(cause, false, false);
			if (stopped.cause instanceof RemoteSendCredentialError) storage.github.signOut();
			failure =
				stopped.message +
				(stopped.got ? ` Changes from GitHub were brought in first; nothing was sent.` : '');
		} finally {
			running = null;
			syncing = false;
			progress = null;
			if (open) {
				forget();
				void readBothSides(++planning);
			}
		}
	};

	const beginSignIn = () => {
		problem = connectSequence.beginSignIn(storage.github, true);
	};

	const signIn = async (event: SubmitEvent) => {
		event.preventDefault();
		if (signingIn) return;
		const problemWithToken = describeTokenProblem(token);
		if (problemWithToken) {
			problem = problemWithToken;
			return;
		}
		signingIn = true;
		problem = '';
		rightsNotice = '';
		const bound = storage.remote.bound;
		try {
			const rights = await storage.remote.signIn(token.trim());
			token = '';
			rightsNotice = rights.canPush
				? ''
				: `This token can read ${bound ? describeRemote(bound) : 'the repository'} but can't ` +
					`send to it. Use a token with Contents: Read and write for this repository.`;
			forget();
			await readBothSides(++planning);
		} catch (cause) {
			problem = messageOf(cause);
		} finally {
			signingIn = false;
		}
	};

	const siteBreakdown = $derived.by(() => {
		const files = plan?.files ?? [];
		const mapImages = plan?.mapImages ?? { files: 0, bytes: 0 };
		const row = (label: string, baseMap: boolean) => {
			const of = files.filter((file) => file.path.startsWith('base-map/') === baseMap);
			return { label, files: of.length, bytes: of.reduce((total, file) => total + file.bytes, 0) };
		};
		const baseMap = row('Base Map labels and symbols', true);
		return {
			totalFiles: files.length + mapImages.files,
			totalBytes: (plan?.bytes ?? 0) + mapImages.bytes,
			rows: [
				...(mapImages.files > 0 ? [{ label: 'Map Images', ...mapImages }] : []),
				row('Viewer and site data', false),
				...(baseMap.files > 0 ? [baseMap] : [])
			]
		};
	});

	const progressLine = $derived(describeSyncProgress(progress));
	const standingRefusal = $derived(failure || problem);

	const resetsAt = $derived(
		sync?.budget.resetsAt
			? sync.budget.resetsAt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
			: ''
	);

	const result = $derived.by(() => {
		if (!done) return '';
		const got = done.got;
		const sent = done.sent;
		return (
			(got === null
				? ''
				: `Got ${count(got.added.length, 'new file')} and ${count(got.replaced.length, 'changed file')}` +
					`${got.removed.length === 0 ? '' : `, and removed ${count(got.removed.length, 'file')}`}.`) +
			(sent
				? `${got === null ? '' : ' '}Sent to ${sent.remote}: ${count(sent.uploaded, 'file')} uploaded` +
					`${sent.site === null ? '' : `, ${count(sent.site.projects.length, 'Project')} on the site`}.`
				: '') +
			(done.baselineKept
				? ''
				: ` This browser couldn't save a record of this sync, so the next sync can't tell your ` +
					`changes on ${sent?.remote ?? 'GitHub'} from other people's.`)
		);
	});
</script>

<!-- Outside the <dialog>: showModal() makes the rest inert, and inert live regions are silent. -->
<Toast text={result} key="sync-status" tone="info" />
<Toast text={open ? '' : staleness} key="sync-stale" tone="info" />
<Toast text={open ? '' : standingRefusal} key="sync-failure" tone="error" refusal />

{#snippet changeList(changes: readonly Change[], className = 'text-sm')}
	<ul class={className}>
		{#each changes as change (change.kind + change.id)}
			<li class="flex items-baseline justify-between gap-4 py-1">
				<span class="min-w-0 break-words">{change.name}</span>
				<span class="shrink-0 tabular-nums opacity-70">{count(change.files, 'file')}</span>
			</li>
		{/each}
	</ul>
{/snippet}

{#snippet column(column: SyncColumn, heading: string, where: string, empty: string)}
	<section class="min-w-0 flex-1">
		<h3 class="font-semibold">{heading}</h3>
		<p class="mt-1 text-sm opacity-70">{where}</p>
		{#if !anythingIn(column)}
			<p class="mt-3 text-sm">{empty}</p>
		{:else}
			{#each parts(column) as part (part.heading)}
				{#if part.changes.length > 0}
					<h4 class={['mt-3 text-sm font-medium', !part.removal && 'opacity-70']}>
						{part.heading}
					</h4>
					{@render changeList(part.changes)}
				{/if}
			{/each}
		{/if}
	</section>
{/snippet}

<ModalDialog bind:open wide title="Sync with GitHub" {restoreFocusTo}>
	<div class="mx-auto flex w-full max-w-[46rem] flex-col gap-6">
		<Alert text={failure} tone="error" />
		<Alert text={rightsNotice} />

		{#if remote !== null}
			<p
				class="flex flex-wrap items-baseline gap-x-3 border-b border-rule pb-3 text-sm [&>*]:whitespace-nowrap"
			>
				<code>{describeRemote(remote)}</code>
				<span aria-hidden="true" class="opacity-40">·</span>
				<button
					class="link text-sm link-hover"
					type="button"
					onclick={() => {
						open = false;
						onrepositorysettings?.();
					}}
				>
					Repository settings…
				</button>
			</p>
		{/if}

		<Alert text={problem} tone="error" />

		{#if remote === null}
			<p>
				This Workspace isn't connected to GitHub yet. Use <strong>Sync with GitHub</strong> on the bar
				to connect it.
			</p>
		{:else}
			{#if !signedIn && storage.github.signInWithGitHubOffered}
				<div class="flex flex-col gap-1">
					<p class="text-sm">
						Sign in to GitHub to send changes to <code>{describeRemote(remote)}</code>. You don't
						need to sign in to get changes.
					</p>
					<button
						class="btn mt-2 w-fit btn-primary btn-sm"
						type="button"
						onclick={() => beginSignIn()}
					>
						Sign in with GitHub
					</button>
				</div>
			{:else if !signedIn}
				<form onsubmit={(event) => void signIn(event)}>
					<p class="text-sm">
						To send changes to <code>{describeRemote(remote)}</code>, paste a personal access token.
						You don't need one to get changes. No token?
						<ExternalLink class="link" href={tokenHref}>Create one on GitHub</ExternalLink>, choose
						<strong>Only select repositories</strong> and pick this repository, then generate it.
					</p>
					<div class="mt-3 flex flex-wrap items-end gap-3">
						<TokenField bind:value={token} class="min-w-0 grow basis-72" />
						<button
							class="btn btn-sm"
							class:btn-disabled={signingIn}
							aria-disabled={signingIn}
							type="submit"
						>
							{signingIn ? 'Checking…' : 'Use token'}
						</button>
					</div>
				</form>
			{/if}
			{#if !problem && sync === null}
				<p class="flex items-center gap-2 text-sm opacity-70">
					<span aria-hidden="true" class="loading loading-xs loading-spinner"></span>
					Comparing this Workspace with <code>{describeRemote(remote)}</code>…
				</p>
			{:else if !problem && sync !== null}
				{#if nothingToDo}
					<p data-testid="sync-nothing-to-do">
						Everything is in sync with <code>{describeRemote(remote)}</code>.
					</p>
				{/if}

				{#if plan !== null}
					{#each plan.warnings.filter((warning) => warning.kind !== 'base-map-size') as warning (warning.kind)}
						<div role="alert" class="alert flex-col items-start alert-warning">
							<p>{warning.message}</p>
						</div>
					{/each}
				{/if}

				<div class="flex flex-col gap-6 sm:flex-row sm:gap-8">
					{@render column(sync.toGet, 'To get', 'On GitHub, not here.', 'Nothing to get.')}
					{#if canSend === true}
						{@render column(sync.toSend, 'To send', 'Here, not on GitHub.', 'Nothing to send.')}
					{/if}
				</div>

				{#if canSend === false}
					<Alert tone="info">
						<p>
							You can get changes from <code>{describeRemote(remote)}</code> but not send to it. To send,
							ask its owner for write access.
						</p>
					</Alert>
				{/if}

				{#if contested.length > 0}
					<div class="alert alert-vertical items-start alert-info">
						<p>
							{contested.length === 1 ? 'One thing has' : `${contested.length} things have`} changed both
							here and on GitHub since your last sync. Getting brings in GitHub's version as a copy named
							<strong>(from GitHub)</strong>, next to yours. Keep the one you want and delete the
							other.
						</p>
						{@render changeList(contested)}
					</div>
				{/if}

				{#each alignmentQuestions as question (question.path)}
					<fieldset class="rounded-box border border-rule p-4">
						<legend class="px-1 text-sm font-medium">
							Two Alignments of <code>{question.imageId}</code>
						</legend>
						<p class="text-sm">
							This Map Image was aligned both here and on GitHub since your last sync. It can have
							only one Alignment: choose which to keep, or leave it for now and sync the rest.
						</p>
						<div class="mt-3 flex flex-col gap-2">
							{#each [{ value: 'keep-mine', label: 'Keep mine', side: question.mine }, { value: 'take-theirs', label: 'Take the one from GitHub', side: question.theirs }] as const as option (option.value)}
								<label class="flex items-baseline gap-2 text-sm">
									<input
										type="radio"
										class="radio radio-sm"
										name="alignment-{question.path}"
										value={option.value}
										checked={alignmentChoices.get(question.path) === option.value}
										onchange={() => alignmentChoices.set(question.path, option.value)}
									/>
									<span>
										{option.label} — {count(option.side.controlPoints, 'Control Point')}{option.side
											.at
											? `, ${describeWhen(option.side.at)}`
											: ', no date recorded'}
									</span>
								</label>
							{/each}
						</div>
					</fieldset>
				{/each}

				{#if sync.overwrites.length > 0 && canSend === true}
					<section>
						<h3 class="text-sm font-medium opacity-70">
							Overwriting would also remove from GitHub
						</h3>
						{@render changeList(sync.overwrites, 'mt-1 text-sm')}
					</section>
				{/if}

				{#if outbound !== null && !overwriteAgreed}
					<div role="alert" class="alert alert-vertical items-start alert-warning">
						<p>{outbound.message}</p>
						<p class="text-sm">GitHub keeps the replaced version in the repository's history.</p>
						<div class="flex flex-wrap gap-2">
							<button class="btn btn-sm btn-warning" onclick={() => (overwriteAgreed = true)}>
								{outbound.paths.length === 0
									? 'Yes, replace their work'
									: 'Yes, remove them and overwrite'}
							</button>
							<button class="btn btn-sm" onclick={() => (outbound = null)}>
								Don't overwrite
							</button>
						</div>
					</div>
				{/if}

				{#if canSend === true}
					<div class="flex flex-col items-start gap-2 border-t border-rule pt-3 text-sm">
						<p class="tabular-nums opacity-70" data-testid="sync-budget">
							{count(sync.size.files, 'file')} to upload ({describeBytes(sync.size.bytes)}){sync
								.budget.remaining === null
								? '.'
								: ` · ${sync.budget.remaining} GitHub requests left this hour.`}
						</p>
						{#if plan !== null}
							<p class="tabular-nums opacity-70" data-testid="sync-site-breakdown">
								Published Site: {count(plan.projects.length, 'Project')},
								{describeBytes(siteBreakdown.totalBytes)}.
							</p>
						{/if}
						<button
							type="button"
							class="link text-sm opacity-70"
							aria-expanded={detailsShown}
							onclick={() => (detailsShown = !detailsShown)}
						>
							{detailsShown ? 'Hide details' : 'Details'}
						</button>
						{#if detailsShown}
							<ul class="w-full tabular-nums [&>li]:py-1">
								<li>
									{sync.size.files} of {upload === null
										? 0
										: upload.files.length + upload.pending.length} files need uploading (limit: {MAX_SENT_FILES}).
								</li>
								<li>
									The repository would hold {describeBytes(upload?.bytes ?? 0)} of the
									{describeBytes(STATIC_HOSTING_LIMIT_BYTES)} GitHub Pages limit.
								</li>
								<li>
									{#if sync.budget.remaining === null}
										GitHub requests left this hour: unknown.
									{:else}
										GitHub requests left this hour: {sync.budget.remaining}{resetsAt === ''
											? ''
											: `; resets at ${resetsAt}`}.
									{/if}
								</li>
							</ul>
							{#if plan !== null}
								<dl
									class="grid w-full grid-cols-[1fr_auto_6rem] items-baseline border-t border-rule [&>*]:border-b [&>*]:border-rule [&>*]:py-2"
								>
									{#each siteBreakdown.rows as row (row.label)}
										<dt class="pe-6">{row.label}</dt>
										<dd class="pe-6 text-right tabular-nums opacity-70">{row.files} files</dd>
										<dd class="text-right font-medium tabular-nums">{describeBytes(row.bytes)}</dd>
									{/each}
								</dl>
							{/if}
						{/if}
					</div>
					{#each upload?.warnings ?? [] as warning (warning.kind)}
						<div role="alert" class="alert flex-col items-start alert-warning">
							<p>{warning.message}</p>
						</div>
					{/each}
				{/if}
			{/if}
		{/if}

		<p aria-live="polite" aria-atomic="true" class="text-sm">
			{progressLine}
		</p>
	</div>

	{#snippet actions()}
		<BusyButton busy={syncing} class="btn" onclick={() => (open = false)}>
			{nothingToDo ? 'Close' : 'Cancel'}
		</BusyButton>
		{#if remote !== null && sync !== null}
			<BusyButton
				busy={syncing || !(somethingToGet || somethingToResolve)}
				class="btn"
				onclick={() => run('get')}
			>
				{running === 'get' ? 'Getting…' : 'Get changes'}
			</BusyButton>
			{#if signedIn && canSend === true}
				<BusyButton
					busy={syncing || !somethingToSend}
					class="btn"
					data-testid="sync-send"
					onclick={() => run('send')}
				>
					{running === 'send' ? 'Sending…' : 'Send changes'}
				</BusyButton>
				<BusyButton
					busy={syncing || !(somethingToGet || somethingToSend)}
					class="btn btn-primary"
					onclick={() => run('both')}
				>
					{running === 'both' ? 'Syncing…' : 'Get and send'}
				</BusyButton>
				{#if overwriteAgreed}
					<BusyButton busy={syncing} class="btn btn-warning" onclick={() => run('overwrite')}>
						{running === 'overwrite' ? 'Overwriting…' : 'Overwrite the repository'}
					</BusyButton>
				{:else}
					<BusyButton busy={syncing || askingSharing} class="btn" onclick={askToOverwrite}>
						{askingSharing ? 'Asking GitHub…' : 'Overwrite the repository'}
					</BusyButton>
				{/if}
			{/if}
		{/if}
	{/snippet}
</ModalDialog>
