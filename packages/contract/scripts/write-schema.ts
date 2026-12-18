import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { outputJsonSchema } from "../src/envelope.ts";

const target = join(import.meta.dir, "..", "schema", "khazad-output.schema.json");

writeFileSync(target, `${JSON.stringify(outputJsonSchema(), null, "\t")}\n`);
process.stdout.write(`wrote ${target}\n`);
