// Validates a JSON file against a JSON Schema file. Used in CI for the SARIF
// output (official SARIF 2.1.0 schema) and the registry's server.json. The
// schemas are downloaded by the workflow and not vendored here.
//   node scripts/validate-json.mjs <schema.json> <file.json> [minimum SARIF results]
import { readFileSync } from "node:fs";
import { Ajv } from "ajv";

const [schemaPath, filePath, minimum] = process.argv.slice(2);
if (!schemaPath || !filePath) {
  console.error("usage: validate-json.mjs <schema.json> <file.json> [minimum SARIF results]");
  process.exit(2);
}
const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
const document = JSON.parse(readFileSync(filePath, "utf8"));
// Formats are not what is being checked, and these schemas use some Ajv does not ship.
const validate = new Ajv({ strict: false, validateFormats: false, allErrors: true }).compile(schema);
if (!validate(document)) {
  console.error(`${filePath} does not match ${schemaPath}:`);
  for (const error of validate.errors ?? []) console.error(`  ${error.instancePath || "(root)"} ${error.message ?? ""}`);
  process.exit(1);
}
if (minimum !== undefined) {
  const results = document.runs.reduce((sum, run) => sum + (run.results?.length ?? 0), 0);
  if (results < Number(minimum)) {
    console.error(`${filePath}: expected at least ${minimum} results, found ${String(results)}`);
    process.exit(1);
  }
  console.log(`${filePath}: valid, ${String(results)} result(s).`);
} else console.log(`${filePath}: valid.`);
