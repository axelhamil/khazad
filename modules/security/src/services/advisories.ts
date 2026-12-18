import type { Advisory, VersionRange } from "../domain/drizzle-orm-advisories.ts";

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function matchingAdvisories(version: string, advisories: readonly Advisory[]): Advisory[] {
	return advisories.filter((advisory) => advisory.ranges.some((range) => isInRange(version, range)));
}

function isInRange(version: string, range: VersionRange): boolean {
	if (!SEMVER.test(version)) return false;

	return Bun.semver.order(version, range.introduced) >= 0 && Bun.semver.order(version, range.fixed) < 0;
}
