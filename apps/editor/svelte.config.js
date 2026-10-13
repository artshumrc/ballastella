import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	compilerOptions: {
		runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
	},
	kit: {
		adapter: adapter(),
		typescript: {
			config(config) {
				config.include.push('../vitest.config.ts', '../vitest-setup/**/*.ts');
				return config;
			}
		},
		serviceWorker: { register: false },
		paths: { relative: true }
	}
};

export default config;
