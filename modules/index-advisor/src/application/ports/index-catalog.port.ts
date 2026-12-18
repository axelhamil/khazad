import type { Session } from "@packages/pg/connection";
import type { ExistingIndex } from "../../domain/candidates.ts";

export interface IndexCatalog {
	list(session: Session, tables: string[]): Promise<ExistingIndex[]>;
	partitionRoots(session: Session, tables: string[]): Promise<{ table: string; root: string }[]>;
}
