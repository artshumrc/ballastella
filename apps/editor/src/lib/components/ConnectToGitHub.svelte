<script lang="ts">
	import {
		describeRemote,
		describeTokenProblem,
		messageOf,
		parseRemoteReference,
		personalAccessTokenUrl,
		readGrantedRepositories,
		resolveWorkspaceAddress,
		type GrantedInstallation,
		type GrantedRepositoriesOutcome,
		type GrantedRepository,
		type RemoteReference
	} from '@ballastella/core';

	import { connectSequence } from '$lib/connect-sequence.svelte.js';
	import { Task } from '$lib/task.svelte.js';
	import { slide } from 'svelte/transition';

	import Alert from './Alert.svelte';
	import BusyButton from './BusyButton.svelte';
	import ExternalLink from './ExternalLink.svelte';
	import ModalDialog from './ModalDialog.svelte';
	import RepositoryChoice from './RepositoryChoice.svelte';
	import TokenField from './TokenField.svelte';
	import type { WorkspaceStorage } from '../workspace-storage.svelte.js';

	let {
		open = $bindable(false),
		storage,
		onsync
	}: {
		open?: boolean;
		storage: WorkspaceStorage;
		onsync: () => void;
	} = $props();

	type Step =
		| 'by-address'
		| 'no-app'
		| 'needs-sign-in'
		| 'sign-in-ended'
		| 'loading-choices'
		| 'choosing'
		| 'no-choices'
		| 'choices-refused'
		| 'creating'
		| 'connecting';

	const github = $derived(storage.github);

	const fieldId = $props.id();
	const repositoryFieldId = `${fieldId}-repository`;
	const addressFieldId = `${fieldId}-address`;
	const otherWayInId = `${fieldId}-other-way-in`;

	const fresh = () => ({
		repository: '',
		token: '',
		byAddress: false,
		address: '',
		finding: new Task(),
		resolved: null as { remote: RemoteReference; why: string } | null,
		listing: null as GrantedRepositoriesOutcome | null,
		problem: '',
		expiry: '',
		madeAgainst: null as ReadonlySet<string> | null,
		rereads: 0
	});

	let visit = $state(fresh());
	let otherWayIn = $state(false);
	let connecting = $state<RemoteReference | null>(null);
	let rereading = $state(false);
	const connectingName = $derived(connecting === null ? '' : describeRemote(connecting));
	const resolvedName = $derived(
		visit.resolved === null ? '' : describeRemote(visit.resolved.remote)
	);

	const listing = $derived(visit.listing);
	const granted = $derived<readonly GrantedRepository[]>(
		listing?.kind === 'listed' ? listing.repositories : []
	);

	const installations = $derived(listing?.kind === 'listed' ? listing.installations : []);

	const isOwnAccount = (account: string): boolean =>
		github.identity !== '' && account.toLowerCase() === github.identity.toLowerCase();

	const coversEverything = $derived(
		installations.some((one) => one.coversEverything && isOwnAccount(one.account))
	);

	const grantTarget = $derived.by<GrantedInstallation | null>(() => {
		const narrow = installations.filter((one) => !one.coversEverything);
		return narrow.find((one) => isOwnAccount(one.account)) ?? narrow[0] ?? null;
	});

	const canGrantAccess = $derived(
		grantTarget !== null &&
			(!grantTarget.isOrganization ||
				granted.some(
					(one) =>
						one.canGrantAccess && one.owner.toLowerCase() === grantTarget.account.toLowerCase()
				))
	);

	const newlyGranted = $derived.by<ReadonlySet<string>>(() => {
		const before = visit.madeAgainst;
		if (before === null) return new Set<string>();
		return new Set(granted.map(describeRemote).filter((name) => !before.has(name)));
	});

	const step = $derived.by<Step>(() => {
		if (visit.byAddress) return 'by-address';
		if (connecting !== null) return 'connecting';
		if (!github.signInWithGitHubOffered) return 'no-app';
		if (!github.signedIn) return visit.expiry !== '' ? 'sign-in-ended' : 'needs-sign-in';
		if (listing?.kind === 'refused') return 'choices-refused';
		if (visit.madeAgainst !== null && newlyGranted.size === 0) return 'creating';
		if (listing === null) return 'loading-choices';
		return granted.length === 0 ? 'no-choices' : 'choosing';
	});

	const stages = $derived(
		github.signInWithGitHubOffered
			? ['Sign in', 'Choose a repository', 'Sync']
			: ['Repository and token', 'Sync']
	);

	const stage = $derived.by(() => {
		if (step === 'by-address') return -1;
		if (step === 'connecting') return stages.length - 1;
		if (step === 'no-app' || step === 'needs-sign-in' || step === 'sign-in-ended') return 0;
		return 1;
	});

	const offersAddress = $derived(
		!(['by-address', 'loading-choices', 'creating', 'connecting'] as Step[]).includes(step)
	);

	const suggestedName = $derived(
		storage.name
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9._-]+/g, '-')
			.replace(/^[-.]+|[-.]+$/g, '') || 'my-workspace'
	);
	const createRepositoryHref = $derived(
		`https://github.com/new?${new URLSearchParams({ name: suggestedName, visibility: 'private' })}`
	);
	const tokenHref = $derived(
		personalAccessTokenUrl({
			owner: parseRemoteReference(visit.repository)?.owner ?? '',
			workspace: storage.name
		})
	);

	const grantAccessHref = $derived(
		grantTarget === null ? '' : github.grantAccessUrl({ targetId: grantTarget.targetId })
	);

	const announcement = $derived(
		(
			{
				'by-address':
					visit.resolved !== null
						? `Found ${resolvedName}.`
						: 'Paste the address of a shared Workspace.',
				'no-app': 'Step 1 of 2: enter your repository and a token.',
				'needs-sign-in': 'Step 1 of 3: sign in to GitHub.',
				'sign-in-ended': 'Your GitHub sign-in has expired. Sign in again.',
				'loading-choices': 'Step 2 of 3: finding your repositories.',
				choosing: 'Step 2 of 3: choose a repository.',
				'no-choices': 'Step 2 of 3: create a repository.',
				'choices-refused': 'Your repositories could not be loaded.',
				creating: 'Step 2 of 3: create the repository in the new tab, then come back.',
				connecting: `Step ${stages.length} of ${stages.length}: connecting to ${connectingName}.`
			} satisfies Record<Step, string>
		)[step]
	);

	$effect(() => {
		if (!open) {
			visit = fresh();
			connectSequence.signInRefusal = '';
			return;
		}
		if (!github.signInWithGitHubOffered) return;
		if (!github.signedIn || visit.listing !== null) return;
		const credential = github.credential;
		if (credential === null) return;
		void readGrantedRepositories({ token: credential }).then(
			(answer) => {
				visit.listing = answer;
			},
			(cause: unknown) => {
				visit.listing = {
					kind: 'refused',
					refusal: 'network',
					message: `Couldn't read your repositories from GitHub: ${messageOf(cause)}.`
				};
			}
		);
	});

	$effect(() => {
		if (!open) return;
		void github.ensureCredentialFresh().catch((cause: unknown) => {
			visit.expiry = messageOf(cause);
		});
	});

	async function reread(): Promise<void> {
		const credential = github.credential;
		if (credential === null || rereading) return;
		rereading = true;
		try {
			visit.listing = await readGrantedRepositories({ token: credential });
			visit.rereads += 1;
		} catch (cause) {
			visit.problem = messageOf(cause);
		} finally {
			rereading = false;
		}
	}

	function beginCreating(): void {
		visit.problem = '';
		visit.rereads = 0;
		visit.madeAgainst = new Set(granted.map(describeRemote));
	}

	function rereadOnReturn(): void {
		if (step === 'creating' && document.visibilityState === 'visible') void reread();
	}

	function beginSignIn(installed: boolean): void {
		visit.problem = connectSequence.beginSignIn(github, installed);
	}

	function readAgain(): void {
		visit.problem = '';
		visit.listing = null;
	}

	function signOut(): void {
		visit.problem = '';
		visit.expiry = '';
		visit.listing = null;
		github.signOut();
	}

	async function connect(remote: RemoteReference, pasted: string | null): Promise<void> {
		visit.problem = '';
		connecting = remote;
		try {
			await storage.remote.bind(remote, pasted);
			open = false;
			onsync();
		} catch (cause) {
			visit.problem = messageOf(cause);
		} finally {
			connecting = null;
		}
	}

	async function findByAddress(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		const { finding } = visit;
		if (finding.working) return;
		visit.problem = '';
		visit.resolved = null;
		await finding.run(async () => {
			const answer = await resolveWorkspaceAddress(visit.address);
			if (answer.kind === 'resolved') visit.resolved = { remote: answer.remote, why: answer.why };
			else finding.problem = answer.message;
		});
	}

	function showOtherWayIn(showing: boolean): void {
		otherWayIn = showing;
		if (showing && visit.repository.trim() === '' && storage.remote.bound !== null) {
			visit.repository = describeRemote(storage.remote.bound);
		}
	}

	async function connectWithToken(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		visit.problem = '';

		const remote = parseRemoteReference(visit.repository);
		if (remote === null) {
			visit.problem =
				`“${visit.repository.trim()}” isn't a repository address. Use owner/repository, or ` +
				`paste the github.com address.`;
			return;
		}
		visit.problem = describeTokenProblem(visit.token);
		if (visit.problem !== '') return;

		await connect(remote, visit.token.trim());
	}
</script>

<svelte:window onfocus={rereadOnReturn} />
<svelte:document onvisibilitychange={rereadOnReturn} />

<ModalDialog bind:open title="Connect to GitHub" wide>
	<div class="flex flex-col gap-4">
		<p role="status" class="sr-only">{announcement}</p>

		{#if stage === 0}
			<p class="max-w-prose">
				Keep a copy of this Workspace on GitHub. It stays safe if something happens to this
				computer, and you can open it on another one.
			</p>
		{/if}

		{#if stage >= 0}
			<ul class="steps w-full text-sm" aria-label="Progress">
				{#each stages as label, at (label)}
					<li
						class={['step', at <= stage && 'step-primary']}
						aria-current={at === stage ? 'step' : undefined}
					>
						{label}
					</li>
				{/each}
			</ul>
		{/if}

		{#if step === 'by-address'}
			<section>
				<h3 class="font-semibold">Connect by address</h3>
				<p class="mt-1 max-w-prose text-sm opacity-70">
					Paste the address of a shared site, a GitHub repository, or <code>owner/repository</code>.
					The repository must be public. You don't need a GitHub account to get from it.
				</p>
				<form class="mt-3 flex flex-col gap-3" onsubmit={(event) => void findByAddress(event)}>
					<div class="flex flex-col gap-1">
						<label class="text-sm font-medium" for={addressFieldId}>Address</label>
						<input
							id={addressFieldId}
							class="input w-full max-w-md input-sm"
							bind:value={visit.address}
							placeholder="ada.github.io/atlas"
							autocomplete="off"
							spellcheck="false"
						/>
					</div>
					<div class="flex flex-wrap items-center gap-2">
						<button
							class="btn w-fit btn-primary btn-sm"
							class:btn-disabled={visit.finding.working}
							aria-disabled={visit.finding.working}
							type="submit"
						>
							{visit.finding.working ? 'Looking…' : 'Find it'}
						</button>
						<button class="btn btn-sm" type="button" onclick={() => (visit.byAddress = false)}>
							Cancel
						</button>
					</div>
				</form>
				{#if visit.resolved !== null}
					<div class="mt-4 rounded-box border border-base-300 p-4">
						<p class="max-w-prose">Found <code>{resolvedName}</code>.</p>
						<p class="mt-1 max-w-prose text-sm opacity-70">
							{visit.resolved.why} Next you'll see what's in it before anything is copied.
						</p>
						<div class="mt-3 flex flex-wrap items-center gap-2">
							<BusyButton
								busy={connecting !== null}
								class="btn btn-primary btn-sm"
								onclick={() => visit.resolved && connect(visit.resolved.remote, null)}
							>
								{connecting !== null ? 'Connecting…' : `Connect to ${resolvedName}`}
							</BusyButton>
							<button class="btn btn-sm" onclick={() => (visit.resolved = null)}>
								Not this one
							</button>
						</div>
					</div>
				{/if}
				<Alert text={visit.finding.problem} class="mt-3" />
			</section>
		{:else if step === 'no-app'}
			<section>
				<h3 class="font-semibold">Connect with a personal access token</h3>
				<p class="mt-1 max-w-prose text-sm opacity-70">
					This copy of Ballastella connects to GitHub with a token you create yourself.
				</p>
				{@render pasteToConnect()}
			</section>
		{:else if step === 'sign-in-ended'}
			<section>
				<h3 class="font-semibold">Sign in again</h3>
				<p class="mt-1 max-w-prose text-sm opacity-70">{visit.expiry}</p>
				{@render signInButton(true)}
			</section>
		{:else if step === 'needs-sign-in'}
			<section>
				<h3 class="font-semibold">Sign in to GitHub</h3>
				<p class="mt-1 max-w-prose text-sm opacity-70">
					GitHub will ask you to install Ballastella. Choose <strong>All repositories</strong>, so a
					repository you create later shows up here too.
				</p>
				<Alert text={connectSequence.signInRefusal} class="mt-3" />
				{@render signInButton(false)}
				<p class="mt-3 max-w-prose text-sm">
					No GitHub account?
					<ExternalLink class="link" href="https://github.com/signup"
						>Create one for free</ExternalLink
					>, then come back to this tab.
				</p>
			</section>
		{:else if step === 'loading-choices'}
			<section>
				<h3 class="font-semibold">Choose a repository</h3>
				<p class="mt-3 flex items-center gap-2 text-sm opacity-70">
					<span class="loading loading-xs loading-spinner" aria-hidden="true"></span>
					Finding your repositories…
				</p>
			</section>
		{:else if step === 'choosing' || step === 'no-choices' || step === 'choices-refused'}
			<section>
				{#if listing?.kind === 'listed'}
					<RepositoryChoice
						repositories={listing.repositories}
						newly={newlyGranted}
						onchoose={(chosen: GrantedRepository) =>
							void connect({ owner: chosen.owner, repository: chosen.repository }, null)}
					/>
					<div class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1">
						<ExternalLink
							class={step === 'no-choices' ? 'btn btn-primary btn-sm' : 'btn btn-sm'}
							href={createRepositoryHref}
							onclick={beginCreating}
						>
							Create a repository
						</ExternalLink>
						<p class="text-sm opacity-70">Opens GitHub in a new tab.</p>
					</div>
					{#if grantTarget !== null}
						<div class="mt-4 flex flex-col items-start gap-2">
							<p class="max-w-prose text-sm opacity-70">
								Repository missing? Ballastella only sees the repositories you've given it access
								to.
								{#if !canGrantAccess}
									Ask an admin of {grantTarget.account} to give it access, then look again.
								{/if}
							</p>
							<div class="flex flex-wrap gap-2">
								{#if canGrantAccess}
									{@render grantAccess()}
								{/if}
								<button class="btn btn-sm" onclick={readAgain}>Look again</button>
							</div>
						</div>
					{/if}
				{:else if listing?.kind === 'refused'}
					<Alert text={listing.message} class="mt-3">
						{#if listing.refusal === 'credential'}
							{@render signInButton(true, 'btn btn-sm')}
						{:else}
							<button class="btn btn-sm" onclick={readAgain}>Try again</button>
						{/if}
					</Alert>
				{/if}
			</section>
		{:else if step === 'creating'}
			<section>
				<h3 class="font-semibold">Create a repository on GitHub</h3>
				<ol class="mt-3 flex max-w-prose list-decimal flex-col gap-2 pl-6">
					<li>
						In the new tab, press <strong>Create repository</strong>. The name is filled in and
						<strong>Private</strong> is selected. You can make it public later if you want to share links.
					</li>
					{#if !coversEverything}
						<li>
							{#if canGrantAccess}
								<span class="flex flex-wrap items-center gap-2">
									Give Ballastella access to it:
									{@render grantAccess()}
								</span>
							{:else}
								Ask an admin of the account it's under to give Ballastella access to it.
							{/if}
						</li>
					{/if}
					<li>Come back to this tab. The new repository appears in the list.</li>
				</ol>
				<button class="btn mt-3 btn-sm" onclick={() => void reread()}>Look again</button>
				{#if visit.rereads > 0}
					<Alert role="status" tone="info" class="mt-3">
						<p>
							The new repository isn't showing yet.
							{#if coversEverything}
								Give GitHub a moment, then look again.
							{:else if canGrantAccess}
								Check that you gave Ballastella access to it (step 2).
							{:else}
								It appears once an admin gives Ballastella access to it.
							{/if}
						</p>
					</Alert>
				{/if}
			</section>
		{:else}
			<section>
				<h3 class="flex items-center gap-2 font-semibold">
					<span class="loading loading-xs loading-spinner" aria-hidden="true"></span>
					Connecting to {connectingName}
				</h3>
				<p class="mt-1 max-w-prose text-sm opacity-70">
					Next you'll see what's here and what's on GitHub. Nothing is sent until you choose.
				</p>
			</section>
		{/if}

		{#if offersAddress}
			<p class="max-w-prose text-sm opacity-70">
				Getting someone else's work?
				<button class="link" type="button" onclick={() => (visit.byAddress = true)}>
					Connect by address
				</button>
			</p>
		{/if}

		{#if github.signInWithGitHubOffered}
			<section class="flex flex-col items-start gap-3 border-t border-base-300 pt-3">
				{#if github.signedIn}
					<p class="text-sm opacity-70">
						Signed in to GitHub{github.identity ? ` as ${github.identity}` : ''}.
					</p>
				{/if}
				<label class="flex max-w-prose items-start gap-2 text-sm">
					<input
						class="checkbox mt-0.5 checkbox-sm"
						type="checkbox"
						checked={github.rememberSignIn}
						onchange={(event) => github.setRememberSignIn(event.currentTarget.checked)}
					/>
					<span>
						Keep me signed in on this computer
						<span class="block opacity-70">Leave this off on a shared computer.</span>
					</span>
				</label>
				<div>
					<button
						type="button"
						class="btn btn-outline btn-xs"
						aria-expanded={otherWayIn}
						aria-controls={otherWayInId}
						onclick={() => showOtherWayIn(!otherWayIn)}
					>
						{otherWayIn ? 'Hide token option' : 'Use a personal access token instead'}
					</button>
					{#if otherWayIn}
						<div id={otherWayInId} class="overflow-hidden" transition:slide={{ duration: 200 }}>
							<p class="mt-3 max-w-prose text-sm opacity-70">
								Use a token if signing in doesn't work for you, for example if you can't give
								Ballastella access to the repository.
							</p>
							{@render pasteToConnect()}
						</div>
					{/if}
				</div>
			</section>
		{/if}

		<Alert text={visit.problem} />
	</div>

	{#snippet actions()}
		{#if github.signedIn}
			<button class="btn" onclick={signOut}>Sign out</button>
		{/if}
		<button class="btn" onclick={() => (open = false)}> Close </button>
	{/snippet}
</ModalDialog>

{#snippet grantAccess()}
	<ExternalLink class="btn btn-sm" href={grantAccessHref}>Give Ballastella access</ExternalLink>
{/snippet}

{#snippet signInButton(installed: boolean, className = 'btn mt-3 w-fit btn-primary btn-sm')}
	<button class={className} onclick={() => beginSignIn(installed)}> Sign in with GitHub </button>
{/snippet}

{#snippet pasteToConnect()}
	<form class="mt-3 flex flex-col gap-4" onsubmit={(event) => void connectWithToken(event)}>
		<div class="flex flex-col gap-1">
			<label class="text-sm font-medium" for={repositoryFieldId}>Repository</label>
			<input
				id={repositoryFieldId}
				class="input w-full max-w-md input-sm"
				bind:value={visit.repository}
				placeholder="owner/repository"
				autocomplete="off"
				spellcheck="false"
			/>
			<p class="max-w-prose text-sm opacity-70">
				Don't have one?
				<ExternalLink class="link" href={createRepositoryHref}>Create one on GitHub</ExternalLink>.
				It opens with the name “{suggestedName}” and <strong>Private</strong> selected.
			</p>
		</div>
		<TokenField bind:value={visit.token}>
			<ol class="flex max-w-prose list-decimal flex-col gap-1 pl-5 text-sm opacity-70">
				<li>
					<ExternalLink class="link" href={tokenHref}>Create a token on GitHub</ExternalLink>. Its
					permissions are filled in.
				</li>
				<li>
					Under <strong>Repository access</strong>, choose <strong>Only select repositories</strong>
					and pick this repository.
				</li>
				<li>
					Press <strong>Generate token</strong>, then copy it and paste it here. GitHub shows it
					only once.
				</li>
			</ol>
			<p class="max-w-prose text-sm opacity-70">This tab forgets the token when you close it.</p>
		</TokenField>
		<div>
			<button class="btn w-fit btn-primary btn-sm" type="submit">Connect</button>
		</div>
	</form>
{/snippet}
