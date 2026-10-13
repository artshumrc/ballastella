import { isLabel, type Annotation } from '@ballastella/core';
import MousePointer2 from '@lucide/svelte/icons/mouse-pointer-2';
import Circle from '@lucide/svelte/icons/circle';
import Pentagon from '@lucide/svelte/icons/pentagon';
import Spline from '@lucide/svelte/icons/spline';
import Shapes from '@lucide/svelte/icons/shapes';
import Type from '@lucide/svelte/icons/type';
import type { Component } from 'svelte';

import MapNeedle from './MapNeedle.svelte';

type ToolName = 'select' | 'point' | 'line' | 'polygon' | 'circle' | 'text';

export const TOOL_ICONS = {
	select: MousePointer2,
	// Custom pin, not Lucide's map-pin: must match the map needle.
	point: MapNeedle,
	line: Spline,
	polygon: Pentagon,
	circle: Circle,
	text: Type
} as const satisfies Record<ToolName, unknown>;

type Shape = { word: string; icon: Component<{ class?: string; 'aria-hidden'?: 'true' }> };

const SHAPES: Partial<Record<string, Shape>> = {
	Point: { word: 'pin', icon: TOOL_ICONS.point },
	LineString: { word: 'line', icon: TOOL_ICONS.line },
	Polygon: { word: 'shape', icon: TOOL_ICONS.polygon },
	Circle: { word: 'circle', icon: TOOL_ICONS.circle }
};

export const shapeOf = (annotation: Annotation): Shape =>
	isLabel(annotation)
		? { word: 'label', icon: TOOL_ICONS.text }
		: ((annotation.geometry && SHAPES[annotation.geometry.type]) ?? {
				word: 'Annotation',
				icon: Shapes
			});
