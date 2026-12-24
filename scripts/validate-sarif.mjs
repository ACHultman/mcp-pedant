// Validates a SARIF file against the official 2.1.0 JSON schema.
//   node scripts/validate-sarif.mjs <schema.json> <file.sarif> [minimum results]
// The schema is downloaded by CI and not vendored here.
import { readFileSync } from "node:fs";
import { Ajv } from "ajv";

const [schemaPath, sarifPath, minimum = "0"] = process.argv.slice(2);
if (!schemaPath || !sarifPath) {
  console.error("usage: validate-sarif.mjs <schema.json> <file.sarif> [minimum results]");
  process.exit(2);
}
const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
const sarif = JSON.parse(readFileSync(sarifPath, "utf8"));
// The SARIF schema is draft-07 and uses formats Ajv does not ship; they are not what is being checked.
const validate = new Ajv({ strict: false, validateFormats: false, allErrors: true }).compile(schema);
if (!validate(sarif)) {
  console.error(`${sarifPath} is not valid SARIF 2.1.0:`);
  for (const error of validate.errors ?? []) console.error(`  ${error.instancePath || "(root)"} ${error.message ?? ""}`);
  process.exit(1);
}
const results = sarif.runs.reduce((sum, run) => sum + (run.results?.length ?? 0), 0);
if (results < Number(minimum)) {
  console.error(`${sarifPath}: expected at least ${minimum} results, found ${String(results)}`);
  process.exit(1);
}
console.log(`${sarifPath}: valid SARIF 2.1.0, ${String(results)} result(s).`);
