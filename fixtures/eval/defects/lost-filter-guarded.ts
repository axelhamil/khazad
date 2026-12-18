import { findOrdersGuarded } from "../drizzle-app/src/security/lost-filter-safe.ts";

// No filter set: the guard rejects the call before any statement reaches the database.
export default async ({ db }) => {
	try {
		await findOrdersGuarded(db, {});
	} catch {
		return;
	}
};
