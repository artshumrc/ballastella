<script lang="ts">
	import { annotationOrdinal, type Annotation } from '@ballastella/core';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';

	import { ANNOTATION_DRAG_TYPE, ANNOTATION_INSPECTOR_ID } from './constants.js';
	import { annotationName } from './annotation-name.js';
	import { KIND_STYLE } from './layer-kind-style.js';
	import { shapeOf } from './shape-icons.js';

	let {
		annotation,
		index,
		open,
		onopen,
		onmove,
		dragging = $bindable(''),
		over = $bindable('')
	}: {
		annotation: Annotation;
		index: number;
		open: boolean;
		onopen: (id: string | null) => void;
		onmove?: (id: string, toIndex: number) => void;
		dragging?: string;
		over?: string;
	} = $props();

	const name = $derived(annotationName(annotation, index));
	const shape = $derived(shapeOf(annotation));
</script>

<li
	class={[
		'group/annotation-row border-b border-base-200 last:border-b-0',
		open &&
			`${KIND_STYLE.annotation.tint} text-info-content shadow-[inset_2px_0_0_var(--color-info-content)]`,
		dragging === annotation.id && 'opacity-50',
		over === annotation.id &&
			dragging !== annotation.id &&
			'outline-2 -outline-offset-2 outline-[var(--color-info-content)]'
	]}
	ondragover={onmove &&
		((event) => {
			// Layer drags pass over these rows; only Annotation drags highlight them.
			if (!event.dataTransfer?.types.includes(ANNOTATION_DRAG_TYPE)) return;
			event.preventDefault();
			over = annotation.id;
		})}
	ondragleave={onmove &&
		((event) => {
			// dragleave fires for descendants too: only clear when leaving the row.
			const entered = event.relatedTarget;
			if (entered instanceof Node && event.currentTarget.contains(entered)) return;
			if (over === annotation.id) over = '';
		})}
	ondrop={onmove &&
		((event) => {
			const id = event.dataTransfer?.getData(ANNOTATION_DRAG_TYPE);
			event.preventDefault();
			over = '';
			dragging = '';
			if (!id || id === annotation.id) return;
			onmove(id, index);
		})}
>
	<div class="flex items-center gap-1 rounded-none">
		{#if onmove}
			<!-- Hidden from AT: the Move buttons are the accessible route. -->
			<span
				class="shrink-0 cursor-grab leading-none opacity-30 transition-opacity select-none group-focus-within/annotation-row:opacity-70 group-hover/annotation-row:opacity-70"
				draggable="true"
				aria-hidden="true"
				ondragstart={(event) => {
					dragging = annotation.id;
					event.dataTransfer?.setData(ANNOTATION_DRAG_TYPE, annotation.id);
					event.dataTransfer?.setData('text/plain', annotation.id);
				}}
				ondragend={() => {
					dragging = '';
					over = '';
				}}
			>
				<GripVertical size={14} />
			</span>
		{/if}

		<!-- No aria-pressed: aria-expanded is the selection. -->
		<button
			type="button"
			class={['flex grow items-center gap-2 bg-transparent p-0 text-left', open && 'font-semibold']}
			aria-expanded={open}
			aria-controls={open ? ANNOTATION_INSPECTOR_ID : undefined}
			data-testid="annotation-row"
			data-annotation-id={annotation.id}
			onclick={() => onopen(open ? null : annotation.id)}
		>
			<!-- The map mark's number: use annotationOrdinal, not index + 1. -->
			<span class={['shrink-0 text-xs font-semibold tabular-nums', KIND_STYLE.annotation.ink]}>
				{annotationOrdinal(index)}
			</span>

			<shape.icon class="size-4 shrink-0 opacity-60" aria-hidden="true" />
			<span class="shrink-0 text-xs opacity-60">{shape.word}</span>
			<span class="truncate">
				{name}
			</span>
		</button>
	</div>
</li>
