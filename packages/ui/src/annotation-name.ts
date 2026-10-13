import { annotationOrdinal, type Annotation } from '@ballastella/core';

import { shapeOf } from './shape-icons.js';

export const annotationName = (annotation: Annotation, index: number): string => {
	const title = annotation.properties.title;
	if (title !== undefined && title !== '') return title;
	return `Untitled ${shapeOf(annotation).word} ${annotationOrdinal(index)}`;
};
