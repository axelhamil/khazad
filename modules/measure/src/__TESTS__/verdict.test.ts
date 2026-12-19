import { describe, expect, test } from "bun:test";
import type { Measurement, RunMetrics } from "../domain/measurement.ts";
import { type MeasuredPair, needsSecondRound } from "../domain/regression.ts";
import { decide } from "../domain/verdict.ts";

describe("compare verdict", () => {
	const run = (executionMs: number, sharedHit: number, tempWritten = 0): RunMetrics => ({
		executionMs,
		planningMs: 0.1,
		sharedHit,
		sharedRead: 0,
		sharedDirtied: 0,
		sharedWritten: 0,
		tempRead: 0,
		tempWritten,
		jitMs: undefined,
		serializeMs: undefined,
		serializeKb: undefined,
		rows: 10,
	});
	const measurement = (times: number[], buffers: number, temp = 0): Measurement => {
		const runs = times.map((time) => run(time, buffers, temp));
		const sorted = [...times.slice(1)].sort((a, b) => a - b);

		return {
			mode: "custom",
			explainOptions: [],
			cold: run(times[0] ?? 0, buffers, temp),
			median: run(sorted[Math.floor(sorted.length / 2)] ?? 0, buffers, temp),
			runs,
			findings: [],
			unindexedChecks: [],
			plan: {},
			planShape: "",
			textPlan: "",
			hiddenPlanLines: 0,
			rowCount: 10,
			resultHash: undefined,
			genericShape: undefined,
			switchesToGeneric: undefined,
			indexes: [],
			indexesUsed: [],
		};
	};

	const rewrite = (before: Measurement, after: Measurement, second?: MeasuredPair) =>
		decide({ before, after, sameInput: false, second }, { withIndex: false });
	const index = (before: Measurement, after: Measurement) =>
		decide({ before, after, sameInput: true }, { withIndex: true });
	const steady = (ms: number) => [ms * 2, ms, ms, ms, ms];
	const round = (before: number[], after: number[]): MeasuredPair => ({
		before: measurement(before, 1000),
		after: measurement(after, 100),
	});

	test("buffers decide, by 10 % and at least 4 blocks: a block or two is the depth of an index, not a change", () => {
		expect(rewrite(measurement(steady(10), 1000), measurement(steady(10), 900)).decision).toBe("keep");
		expect(rewrite(measurement(steady(10), 1000), measurement(steady(10), 901)).decision).toBe("reject (noise)");
		expect(rewrite(measurement(steady(10), 7), measurement(steady(10), 3)).decision).toBe("keep");
		expect(rewrite(measurement(steady(10), 6), measurement(steady(10), 3)).decision).toBe("reject (noise)");
	});

	test("a growth is a regression from 10 % and 4 blocks, so 3 to 4 buffers is none", () => {
		const regression = (before: number, after: number) =>
			rewrite(measurement(steady(10), before), measurement(steady(10), after)).regression;

		expect(regression(3, 4)).toBeUndefined();
		expect(regression(3, 6)).toBeUndefined();
		expect(regression(3, 7)).toBe("buffers");
		expect(regression(100, 110)).toBeUndefined();
		expect(regression(100, 111)).toBe("buffers");
	});

	test("a candidate that starts to spill, or spills over 10 % more, is rejected whatever its buffers", () => {
		const spilling = (before: number, after: number) =>
			rewrite(measurement(steady(10), 1000, before), measurement(steady(10), 100, after));

		expect(spilling(0, 1)).toMatchObject({ decision: "reject", regression: "temp" });
		expect(spilling(100, 111)).toMatchObject({ decision: "reject", regression: "temp" });
		expect(spilling(100, 110).decision).toBe("keep");
		expect(spilling(100, 0).decision).toBe("keep");
	});

	test("a slower candidate is rejected only when a second round says so too", () => {
		const [before, after] = [measurement(steady(10), 1000), measurement(steady(13.1), 100)];

		expect(needsSecondRound({ before, after, sameInput: false })).toBe(true);
		expect(rewrite(before, after, round(steady(10), steady(13.1)))).toMatchObject({
			decision: "reject",
			regression: "time",
		});
		expect(rewrite(before, after, round(steady(10), steady(10))).decision).toBe("keep");
		expect(rewrite(before, after, round([20, 10, 10, 10, 13], steady(13.1))).decision).toBe("keep");
		expect(rewrite(before, after).decision).toBe("keep");
	});

	test("time stays silent within 30 %, under 1 ms, with fewer than 4 warm runs or when one run overlaps", () => {
		const suspected = (before: number[], after: number[]) =>
			needsSecondRound({ before: measurement(before, 1000), after: measurement(after, 100), sameInput: false });

		expect(suspected(steady(10), steady(12.9))).toBe(false);
		expect(suspected(steady(0.5), steady(1.4))).toBe(false);
		expect(suspected(steady(0.5), steady(1.6))).toBe(true);
		expect(suspected([20, 10, 10, 10], [40, 20, 20, 20])).toBe(false);
		expect(suspected([20, 10, 10, 10, 16], steady(20))).toBe(false);
	});

	test("the same statement, settings and plan are the same work: no time, however far apart, decides", () => {
		const [before, after] = [measurement(steady(10), 1000), measurement(steady(50), 1000)];
		const second = round(steady(10), steady(50));

		expect(needsSecondRound({ before, after, sameInput: true })).toBe(false);
		expect(needsSecondRound({ before: after, after: before, sameInput: true })).toBe(false);
		expect(needsSecondRound({ before: after, after: before, sameInput: false })).toBe(true);
		expect(decide({ before, after, sameInput: true, second }, { withIndex: false })).toMatchObject({
			decision: "reject (noise)",
			regression: undefined,
		});
	});

	test("a gain on time only needs the same two rounds, and buffers that do not grow", () => {
		const before = measurement(steady(10), 1000);
		const faster = round(steady(10), steady(6.9));

		expect(rewrite(before, measurement(steady(6.9), 1000), faster).decision).toBe("keep (time only)");
		expect(rewrite(before, measurement(steady(6.9), 1000)).decision).toBe("reject (noise)");
		expect(rewrite(before, measurement(steady(7.1), 1000), faster).decision).toBe("reject (noise)");
		expect(rewrite(before, measurement(steady(5), 1050), faster).decision).toBe("reject");
	});

	describe("a write whose runs leave dead rows behind", () => {
		const write = (...buffers: number[]): Measurement => planned(["hash"], ...buffers);
		const planned = (runShapes: string[], ...buffers: number[]): Measurement => {
			const runs = buffers.map((blocks) => run(10, blocks));
			const warm = buffers.slice(1).sort((a, b) => a - b);

			return {
				...measurement(steady(10), warm[Math.floor(warm.length / 2)] ?? buffers[0] ?? 0),
				runs,
				runShapes,
				changes: [{ table: "public.f", inserted: 0, updated: 20_000, deleted: 0, hotUpdated: 0 }],
			};
		};
		const judged = (before: Measurement, after: Measurement, second?: MeasuredPair, untouchedShape?: string) => ({
			again: needsSecondRound({ before, after, untouchedShape, sameInput: false }),
			...decide({ before, after, second, untouchedShape, sameInput: false }, { withIndex: false }),
		});

		test("the same work is noise, though the first round charges the candidate 12 % more", () => {
			const second = { before: write(1676, 1687, 1702), after: write(1708, 1726, 1734) };
			const verdict = judged(write(1227, 1468, 1571), write(1639, 1652, 1660), second, "hash");

			expect(verdict).toMatchObject({ again: true, decision: "reject (noise)", regression: undefined });
			expect(verdict.reason).toContain("two rounds");
		});

		test("a real gain the first round hides is kept, a real loss is rejected", () => {
			const gain = judged(
				write(1500, 1768, 1800),
				write(1639, 1652, 1660),
				{ before: write(1990, 1999, 2010), after: write(1708, 1726, 1734) },
				"hash",
			);
			const loss = judged(write(1227, 1468, 1571), write(1900, 1950, 1980), {
				before: write(1676, 1687, 1702),
				after: write(1990, 2026, 2040),
			});

			expect(gain).toMatchObject({ again: true, decision: "keep" });
			expect(loss).toMatchObject({ again: true, decision: "reject", regression: "buffers" });
		});

		test("a gain of the first round stands: what drifts there only costs the candidate", () => {
			expect(judged(write(2000, 2200, 2300), write(1639, 1652, 1660))).toMatchObject({
				again: false,
				decision: "keep",
			});
		});

		test("two rounds that disagree are not conclusive, and never a keep", () => {
			const gainOrNot = judged(write(1300, 1500, 1600), write(1480, 1500, 1520), {
				before: write(1690, 1700, 1710),
				after: write(1640, 1650, 1660),
			});
			const lossOrNot = judged(write(1300, 1500, 1600), write(1740, 1750, 1760), {
				before: write(1690, 1700, 1710),
				after: write(1890, 1900, 1910),
			});

			expect(gainOrNot).toMatchObject({ decision: "reject", regression: undefined });
			expect(gainOrNot.reason).toContain("not conclusive");
			expect(lossOrNot.reason).toContain("not conclusive");
		});

		test("a plan those dead rows changed proves neither a gain nor a loss, on either side", () => {
			const second = { before: planned(["merge"], 2424, 2424, 2424), after: write(1430, 1431, 1432) };
			const baseline = judged(write(1280, 1313, 1320), write(1370, 1374, 1380), second, "hash");
			const merged = planned(["merge"], 2420, 2424, 2426);
			const candidate = judged(write(1280, 1310, 1320), merged, undefined, "hash");
			const midway = judged(planned(["nested", "hash"], 2424, 2424, 1310), write(1370, 1374, 1380), undefined, "hash");

			for (const verdict of [baseline, candidate, midway]) {
				expect(verdict).toMatchObject({ decision: "reject", regression: undefined });
				expect(verdict.reason).toContain("another plan");
			}

			expect([candidate.again, midway.again]).toEqual([false, false]);
		});

		test("a candidate khazad could not plan on the untouched table needs all three comparisons to agree", () => {
			const second = { before: write(1990, 1999, 2010), after: write(1708, 1726, 1734) };
			const gain = judged(write(1500, 1768, 1800), write(1639, 1652, 1660), second);
			const loss = judged(write(1227, 1468, 1571), write(1900, 1950, 1980), {
				before: write(1676, 1687, 1702),
				after: write(1990, 2026, 2040),
			});

			expect(gain).toMatchObject({ decision: "reject", regression: undefined });
			expect(gain.reason).toContain("not conclusive");
			expect(loss).toMatchObject({ decision: "reject", regression: "buffers" });
		});

		test("a small write that reads the same blocks on each run needs no second round", () => {
			expect(judged(write(177, 176, 176), write(176, 175, 176)).again).toBe(false);
			expect(judged(write(177), write(176)).again).toBe(true);
		});
	});

	test("a candidate index no plan uses is rejected whatever the buffers", () => {
		const unused = { name: "i", ddl: "", sizeBytes: 0, used: false, table: "t", visibleShare: 1, indexOnly: false };
		const before = measurement(steady(10), 1000);
		const after = { ...measurement(steady(10), 100), indexes: [unused] };

		expect(index(before, after)).toMatchObject({ decision: "reject", rule: "candidate index used" });
		expect(index(before, { ...after, indexes: [{ ...unused, used: true }] }).decision).toBe("keep");
	});

	test("a read that returns other rows is rejected whatever the buffers", () => {
		const hashed = (buffers: number, resultHash: string) => ({ ...measurement(steady(10), buffers), resultHash });

		expect(rewrite(hashed(1000, "10 rows, md5 a"), hashed(100, "10 rows, md5 b"))).toMatchObject({
			decision: "reject",
			rule: "same results",
		});
		expect(rewrite(hashed(1000, "10 rows, md5 a"), hashed(100, "10 rows, md5 a")).decision).toBe("keep");
	});

	test("an index able to answer alone, on a table whose visibility map is not set, says to VACUUM first", () => {
		const before = measurement([20, 10, 11, 12], 1000);
		const withIndex = (visibleShare: number): Measurement => ({
			...measurement([20, 1, 1, 1], 1002),
			indexes: [
				{
					name: "users_score_idx",
					ddl: "CREATE INDEX ON users (score)",
					sizeBytes: 8192,
					used: true,
					table: "users",
					visibleShare,
					indexOnly: true,
				},
			],
		});

		const unset = index(before, withIndex(0));

		expect(unset).toMatchObject({ decision: "reject", rule: "visibility map set", vacuumFirst: "users" });
		expect(unset.reason).toContain("VACUUM (ANALYZE) users");
		expect(index(before, withIndex(1))).toMatchObject({ rule: "shared hit + read do not grow" });
		expect(index(before, withIndex(1)).vacuumFirst).toBeUndefined();
	});
});
