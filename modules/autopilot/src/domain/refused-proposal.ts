import { errorKind, sqlstateOf } from "@packages/kit/errors";

const SERVER_TROUBLE = /^(08|40|53|55|57P|58|XX)/;

export function blamesProposal(error: unknown): boolean {
	if (errorKind(error) === "usage") return true;

	const sqlstate = sqlstateOf(error);

	return sqlstate !== undefined && !SERVER_TROUBLE.test(sqlstate);
}
