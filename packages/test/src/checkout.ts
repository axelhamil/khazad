import { join } from "node:path";

const REPO = join(import.meta.dir, "..", "..", "..");

/**
 * Short id of this checkout (main clone or worktree), from its path. Test containers carry it so
 * two checkouts testing at once never remove each other's containers; stable across runs, so a
 * run still recreates the container its previous run left.
 */
export const CHECKOUT_ID = Bun.hash(REPO).toString(36).slice(0, 8);

/** `name` suffixed with the checkout id: the container name a test of this checkout uses. */
export function checkoutContainer(name: string): string {
	return `${name}-${CHECKOUT_ID}`;
}
