import { findOrders } from "../drizzle-app/src/security/lost-filter.ts";

// No filter set: and() is undefined, the where vanishes and every order comes back.
export default async ({ db }) => {
	await findOrders(db, {});
};
