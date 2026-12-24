// A crude mutation test for the rules. It flips one operator or constant at a
// time in src/rules, src/schema.ts and src/grade.ts, runs the tests, and
// reports any mutant the tests fail to notice. Slow and not part of CI; run it
// after touching a rule.  node scripts/mutate.mjs [count] [seed]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const FILES = ["src/rules/tools.ts", "src/rules/protocol.ts", "src/rules/behaviour.ts", "src/schema.ts", "src/grade.ts"];
const SWAPS = [
  [" === ", " !== "],
  [" !== ", " === "],
  [" && ", " || "],
  [" || ", " && "],
  [" > ", " <= "],
  [" < ", " >= "],
  [" >= ", " < "],
  [" <= ", " > "],
  ["return null;", "return { message: \"mutant\" };"],
  [" ? [] : ", " ? [{ message: \"mutant\" }] : "],
  ["true", "false"],
];

const count = Number(process.argv[2] ?? 40);
let seed = Number(process.argv[3] ?? 1);
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

const candidates = [];
for (const file of FILES) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, index) => {
    const code = line.trim();
    // Prose, types and imports are not behaviour.
    if (code.startsWith("//") || code.startsWith("*") || code.startsWith("import") || /^(rationale|fix|title|ref|id):/.test(code)) return;
    for (const [from, to] of SWAPS) if (line.includes(from)) candidates.push({ file, index, from, to });
  });
}

const picked = [];
while (picked.length < Math.min(count, candidates.length)) {
  const candidate = candidates[Math.floor(random() * candidates.length)];
  if (!picked.includes(candidate)) picked.push(candidate);
}

const survivors = [];
for (const [n, { file, index, from, to }] of picked.entries()) {
  const original = readFileSync(file, "utf8");
  const lines = original.split("\n");
  const before = lines[index];
  lines[index] = before.replace(from, to);
  writeFileSync(file, lines.join("\n"));
  let killed = false;
  try {
    execFileSync("npx", ["vitest", "run", "test/rules.test.ts", "test/heuristics.test.ts", "--bail", "1"], { stdio: "ignore", env: { ...process.env, MCP_PEDANT_SKIP_BUILD: "1" } });
  } catch {
    killed = true;
  } finally {
    writeFileSync(file, original);
  }
  console.log(`${String(n + 1).padStart(3)} ${killed ? "killed  " : "SURVIVED"} ${file}:${String(index + 1)}  ${from.trim()} -> ${to.trim()}   ${before.trim().slice(0, 90)}`);
  if (!killed) survivors.push({ file, line: index + 1, from, to });
}
console.log(`\n${String(picked.length - survivors.length)}/${String(picked.length)} mutants killed.`);
