<script lang="ts">
	import { toasts, type ToastTone } from './toasts.svelte.js';

	let {
		text,
		key,
		tone = 'warning',
		refusal = false
	}: {
		text: string;
		key: string;
		tone?: ToastTone;
		refusal?: boolean;
	} = $props();

	$effect(() => {
		toasts.post({ text, key, tone, refusal });
		return () => toasts.withdraw(key);
	});
</script>
