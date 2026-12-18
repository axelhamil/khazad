import type { Advisory, VersionRange } from "../domain/drizzle-orm-advisories.ts";

const SOURCE_URL = /^https:\/\/\S+$/;
const CVE_ID = /^CVE-\d{4}-\d{4,}$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const GHSA_ID = /^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/;

export function advisoryProblems(advisories: readonly Advisory[]): string[] {
	return advisories.flatMap(problemsOf);
}

export function matchingAdvisories(version: string, advisories: readonly Advisory[]): Advisory[] {
	return advisories.filter((advisory) => advisory.ranges.some((range) => isInRange(version, range)));
}

function problemsOf(advisory: Advisory): string[] {
	const problems: string[] = [];

	if (!GHSA_ID.test(advisory.id)) problems.push(`${advisory.id}: the id must be a GHSA id`);

	if (!CVE_ID.test(advisory.cve)) problems.push(`${advisory.id}: "${advisory.cve}" is no CVE id`);

	if (!SOURCE_URL.test(advisory.source)) problems.push(`${advisory.id}: the source must be an https URL`);

	if (advisory.summary.trim() === "") problems.push(`${advisory.id}: the summary is empty`);

	if (advisory.ranges.length === 0) problems.push(`${advisory.id}: no version range`);

	return [...problems, ...advisory.ranges.flatMap((range) => rangeProblems(advisory.id, range))];
}

function rangeProblems(id: string, range: VersionRange): string[] {
	const invalid = [range.introduced, range.fixed].filter((version) => !isVersion(version));

	if (invalid.length > 0) return invalid.map((version) => `${id}: "${version}" is no semver version`);

	if (Bun.semver.order(range.introduced, range.fixed) >= 0)
		return [`${id}: range ${range.introduced} to ${range.fixed} is inverted or empty`];

	return [];
}

function isInRange(version: string, range: VersionRange): boolean {
	if (!isVersion(version)) return false;

	return Bun.semver.order(version, range.introduced) >= 0 && Bun.semver.order(version, range.fixed) < 0;
}

function isVersion(version: string): boolean {
	return SEMVER.test(version);
}
