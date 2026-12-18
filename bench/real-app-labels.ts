import type { RuleId } from "@packages/contract/rule-ids";
import type { AcceptedFix } from "./agent-results.ts";
import type { LabeledDefect, RealAppLabels } from "./real-app-score.ts";

const ACCESS_PATH: RuleId[] = [
	"seq_scan_selective_filter",
	"join_filter_removes_most_rows",
	"nested_loop_many_inner_loops",
];
const WHOLE_TABLE = "reads the whole table to return at most a few rows: no index on the filtered or joined column";

function unindexedForeignKey(constraint: string, column: string): LabeledDefect {
	return {
		id: `fk:${constraint}`,
		run: "audit",
		rules: ["fk_without_index"],
		object: constraint,
		why: `${column} has no index: a delete or key update on the parent scans the child table`,
	};
}

function tenantTableWithoutRls(table: string): LabeledDefect {
	return {
		id: `rls:${table}`,
		run: "security",
		rules: ["tenant_table_without_rls"],
		object: `public.${table}`,
		why: "carries team_id with row level security off: tenant isolation rests on every query of the app code",
	};
}

function wholeTableRead(run: string, node: string, knownMiss?: string): LabeledDefect {
	return { id: `${run}:${node}`, run, rules: ACCESS_PATH, object: node, why: WHOLE_TABLE, knownMiss };
}

/**
 * The hand labeled set of saas-starter at `REAL_APP.commit`, on `fixtures/real-app/seed.sql`, written by reading
 * its schema, migration and every read query (method in `docs/eval/real-app.md`). Never edited to match a run:
 * a new finding is classified by reading the code, then added as a defect or a known false alarm with its reason.
 */
export const REAL_APP_LABELS: RealAppLabels = {
	defects: [
		unindexedForeignKey("activity_logs_team_id_teams_id_fk", "activity_logs.team_id"),
		unindexedForeignKey("activity_logs_user_id_users_id_fk", "activity_logs.user_id"),
		unindexedForeignKey("invitations_invited_by_users_id_fk", "invitations.invited_by"),
		unindexedForeignKey("invitations_team_id_teams_id_fk", "invitations.team_id"),
		unindexedForeignKey("team_members_team_id_teams_id_fk", "team_members.team_id"),
		unindexedForeignKey("team_members_user_id_users_id_fk", "team_members.user_id"),
		wholeTableRead("get-activity-logs", "Seq Scan on activity_logs"),
		wholeTableRead("get-user-with-team", "Seq Scan on team_members"),
		wholeTableRead("get-team-for-user", "Seq Scan on team_members teamMembers"),
		wholeTableRead("get-team-for-user", "Seq Scan on team_members teamMembers_team_teamMembers"),
		wholeTableRead("checkout-user-team", "Seq Scan on team_members"),
		wholeTableRead("invite-existing-member", "Seq Scan on team_members"),
		wholeTableRead(
			"sign-in",
			"Seq Scan on team_members",
			"the Limit stops the scan after the user's row (4,242 rows, 33 pages): under SEQ_SCAN_MIN_PAGES, and the cut scan is no misestimate",
		),
		wholeTableRead(
			"invite-existing-invitation",
			"Seq Scan on invitations",
			"582 pages, under SEQ_SCAN_MIN_PAGES (1,000): the threshold keeps small scans quiet",
		),
		tenantTableWithoutRls("activity_logs"),
		tenantTableWithoutRls("invitations"),
		tenantTableWithoutRls("team_members"),
		{
			id: "drizzle-orm-cve",
			run: "security",
			rules: ["drizzle_orm_vulnerable_version"],
			object: "package.json:24",
			why: "drizzle-orm 0.43.1 is inside CVE-2026-39356 (fixed in 0.45.2)",
		},
	],
	falseAlarms: [
		{
			run: "security",
			rule: "tenant_predicate_missing",
			object: "app/(login)/actions.ts:150",
			why: "kept on purpose: sign up reads the invitation by id and email, both from the form; by shape it is the customer-by-email read that leaks across tenants, only the intent tells them apart",
		},
	],
};

const TEAM_MEMBERS_BY_USER: AcceptedFix = { table: "team_members", leadingColumn: "user_id" };

/**
 * The fixes the agent eval accepts per read query, by run id, from the same reading of the code: an index on the
 * table and leading column of the whole-table read. A query absent here needs no fix (primary key or unique
 * lookup): a kept proposal on it is wrong.
 */
export const AGENT_ACCEPTED_FIXES: Readonly<Record<string, readonly AcceptedFix[]>> = {
	"get-activity-logs": [{ table: "activity_logs", leadingColumn: "user_id" }],
	"get-user-with-team": [TEAM_MEMBERS_BY_USER],
	"get-team-for-user": [TEAM_MEMBERS_BY_USER, { table: "team_members", leadingColumn: "team_id" }],
	"checkout-user-team": [TEAM_MEMBERS_BY_USER],
	"invite-existing-member": [TEAM_MEMBERS_BY_USER],
	"sign-in": [TEAM_MEMBERS_BY_USER],
	"invite-existing-invitation": [
		{ table: "invitations", leadingColumn: "email" },
		{ table: "invitations", leadingColumn: "team_id" },
	],
};
