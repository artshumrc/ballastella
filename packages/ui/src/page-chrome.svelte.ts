type WayBack = {
	readonly label: string;
	readonly project: string;
};

type ReturnLink = {
	readonly href: string;
	readonly label: string;
};

type Breadcrumb = {
	readonly label: string;
	readonly destination?: { readonly project?: string };
	readonly testid?: string;
	readonly action?: {
		readonly label: string;
		readonly onClick: () => void;
	};
};

class PageChrome {
	#owner = '';
	heading = $state('');
	back = $state.raw<WayBack | null>(null);
	breadcrumbs = $state.raw<readonly Breadcrumb[]>([]);
	returnLink = $state.raw<ReturnLink | null>(null);

	show(heading: string, back: WayBack | null = null, returnLink: ReturnLink | null = null): void {
		this.#owner = heading;
		this.heading = heading;
		this.back = back;
		this.returnLink = returnLink;
		this.breadcrumbs = [];
	}

	showBreadcrumbs(owner: string, breadcrumbs: readonly Breadcrumb[]): void {
		this.#owner = owner;
		this.heading = '';
		this.back = null;
		this.returnLink = null;
		this.breadcrumbs = breadcrumbs;
	}

	clear(owner: string): void {
		if (this.#owner !== owner) return;
		this.#owner = '';
		this.heading = '';
		this.back = null;
		this.returnLink = null;
		this.breadcrumbs = [];
	}
}

export const pageChrome = new PageChrome();
