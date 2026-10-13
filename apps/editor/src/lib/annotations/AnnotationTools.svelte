<script lang="ts">
	import { KIND_STYLE, TOOL_ICONS } from '@ballastella/ui';
	import Plus from '@lucide/svelte/icons/plus';

	import { toolName, type AnnotationDrawing, type AnnotationTool } from './drawing.svelte';

	let {
		drawing,
		onnew,
		onfinish
	}: {
		drawing: AnnotationDrawing;
		onnew: () => void;
		onfinish: () => void;
	} = $props();

	const SHAPES: AnnotationTool[] = ['point', 'line', 'polygon', 'circle', 'text'];

	const stopDrawing = (): void => {
		if (drawing.drawing) drawing.cancel();
		drawing.choose('select');
	};

	const announcement = $derived(
		drawing.status === '' ? '' : `${toolName(drawing.tool)} tool. ${drawing.status}`
	);
</script>

<div class="flex flex-col gap-2">
	{#if !drawing.picking}
		<div>
			<button
				type="button"
				class="btn gap-1 btn-xs {KIND_STYLE.annotation.btn}"
				data-testid="annotation-new"
				onclick={() => onnew()}
			>
				<Plus class="size-4" aria-hidden="true" />
				New Annotation
			</button>
		</div>
	{:else}
		<div class="flex flex-wrap items-center gap-2">
			<div role="toolbar" aria-label="Annotation tools" class="join" data-testid="annotation-tools">
				{#each SHAPES as entry (entry)}
					{@const Icon = TOOL_ICONS[entry]}
					<button
						type="button"
						class={[
							'btn join-item gap-1 btn-xs',
							drawing.tool === entry && KIND_STYLE.annotation.btn
						]}
						aria-pressed={drawing.tool === entry}
						data-testid="annotation-tool-{entry}"
						onclick={() => drawing.choose(entry)}
					>
						<Icon class="size-4" aria-hidden="true" />
						{toolName(entry)}
					</button>
				{/each}
			</div>

			{#if drawing.drawing}
				<button
					type="button"
					class="btn btn-primary btn-xs"
					disabled={!drawing.canFinish}
					data-testid="annotation-done"
					onclick={() => onfinish()}
				>
					Done
				</button>
				<button type="button" class="btn btn-xs" onclick={() => drawing.undoVertex()}>
					Undo last point
				</button>
			{/if}
			<button type="button" class="btn btn-neutral btn-xs" onclick={() => stopDrawing()}>
				Cancel
			</button>
		</div>
	{/if}

	<p
		class={announcement === '' ? 'sr-only' : 'text-sm opacity-80'}
		aria-live="polite"
		aria-atomic="true"
		data-testid="annotation-status"
		data-tool={drawing.tool}
	>
		{announcement}
	</p>
</div>
