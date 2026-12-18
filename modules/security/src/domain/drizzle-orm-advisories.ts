export interface VersionRange {
	introduced: string;
	fixed: string;
}

export interface Advisory {
	id: string;
	cve: string;
	summary: string;
	source: string;
	ranges: VersionRange[];
}

export const DRIZZLE_ORM_ADVISORIES: readonly Advisory[] = [
	{
		id: "GHSA-gpj5-g38j-94v9",
		cve: "CVE-2026-39356",
		summary: "SQL injection via improperly escaped SQL identifiers",
		source: "https://github.com/advisories/GHSA-gpj5-g38j-94v9",
		ranges: [
			{ introduced: "0.0.0", fixed: "0.45.2" },
			{ introduced: "1.0.0-beta.2", fixed: "1.0.0-beta.20" },
		],
	},
];
