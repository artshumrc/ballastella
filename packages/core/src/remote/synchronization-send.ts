import type { ProjectStore } from '../store/project-store.js';
import {
	planRemoteSend,
	sendToRemote,
	type RemoteSendPlan,
	type SendToRemoteOptions
} from './send-to-remote.js';
import type { SynchronizationMetadata } from './synchronization-metadata.js';

interface SharedStateRecorder {
	clearShared(paths: Iterable<string>): Promise<boolean>;
}

interface SendWorkspaceOptions extends Pick<
	SendToRemoteOptions,
	'token' | 'remote' | 'fetch' | 'onProgress'
> {
	readonly metadata?: SynchronizationMetadata;
	readonly changes?: SharedStateRecorder;
	readonly overwrite?: readonly string[];
}

export async function sendWorkspaceToRemote(
	store: ProjectStore,
	options: SendWorkspaceOptions
): Promise<{
	readonly commit: string;
	readonly plan: RemoteSendPlan;
	readonly baselineKept: boolean;
}> {
	const { metadata, changes, overwrite, onProgress, ...request } = options;
	const plan = await planRemoteSend(store, {
		...request,
		baseline: (await metadata?.readBaseline(request.remote)) ?? null
	});
	const { commit, baseline, shared } = await sendToRemote(store, {
		...request,
		plan,
		...(overwrite === undefined ? {} : { overwrite }),
		...(onProgress === undefined ? {} : { onProgress })
	});

	const baselineKept =
		metadata === undefined ||
		(await metadata.writeBaseline({ remote: request.remote, commit, files: baseline }));
	if (baselineKept) await changes?.clearShared(shared);
	return { commit, plan, baselineKept };
}
