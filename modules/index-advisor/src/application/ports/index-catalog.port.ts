import type { Session } from "@packages/pg/connection";
import type { ExistingIndex } from "../../domain/candidates.ts";

/**
 * The committed catalog: valid indexes of the given schema-qualified tables (`app.orders`), and the
 * partitioned parent (`app.events`) of each given table that is a partition (others are left out).
 */
export interface IndexCatalog {
	list(session: Session, tables: string[]): Promise<ExistingIndex[]>;
	partitionRoots(session: Session, tables: string[]): Promise<{ table: string; root: string }[]>;
}
