import { AUTOPILOT_STAGES, type AutopilotStage } from "@packages/contract/autopilot";

interface StageCount {
	stage: AutopilotStage;
	ran: number;
	skipped: number;
}

export interface StageTally {
	ran(stage: AutopilotStage): void;
	skipped(stage: AutopilotStage): void;
	anyRan(): boolean;
	list(): StageCount[];
}

export function stageTally(): StageTally {
	const counts = new Map<AutopilotStage, StageCount>();
	const countOf = (stage: AutopilotStage) => {
		const count = counts.get(stage) ?? { stage, ran: 0, skipped: 0 };

		counts.set(stage, count);

		return count;
	};

	return {
		ran: (stage) => {
			countOf(stage).ran += 1;
		},
		skipped: (stage) => {
			countOf(stage).skipped += 1;
		},
		anyRan: () => [...counts.values()].some((count) => count.ran > 0),
		list: () => AUTOPILOT_STAGES.flatMap((stage) => counts.get(stage) ?? []),
	};
}
