# Contributing

The most useful thing you can send is a case where a rule is wrong. The second is a rule that is missing. This says what each needs.

## A rule is wrong

A false positive on a well-built server is a bug, and one that misquotes the spec is the worst kind. Open an issue with:

- the command or URL, if it is public,
- the output of the same audit with `--evidence`, which is the raw data every rule saw (check it for anything private first),
- the sentence of the spec you think I got wrong, with a link.

## Proposing a rule

Open an issue before writing code. A rule needs four things, and most proposals die at the first.

1. **A basis you can defend.**
   - `spec: MUST` or `spec: SHOULD`: quote the sentence, word for word, with a link to the page it is on. The keyword has to be in the sentence. Say which revision introduced it; a finding against a server that only speaks an older revision is labelled down.
   - `spec`: the spec states the fact (a default, a recommendation without a keyword), and you are arguing that it deserves a finding.
   - `opinion`: say what goes wrong for a model or a user when a server does this. "It is best practice" is not an argument.
2. **A deterministic check.** The same server gets the same finding every time. No model calls, no network beyond the target, no timing thresholds tighter than a slow CI runner can hold.
3. **Something safe to observe.** Rules are pure functions of the evidence. If the evidence does not exist yet, the probe that collects it must not change state on the server. Say what it sends.
4. **Evidence that it does not fire on good servers.** `npm run dogfood` audits nine pinned reference servers, in TypeScript and Python, old and new. A `MUST` or high-severity finding on any of them fails the run, and is far more likely to be the rule's bug than theirs.

## What the pull request contains

- The rule, in `src/rules/`, with `cites` if it claims MUST or SHOULD. `npm run check:refs` fetches every link and verifies every quote is still on its page.
- A fault flag in `test/fixtures/raw-server.mjs` that commits exactly this fault, and a test that the flag raises exactly this rule and nothing else.
- A test that the clean fixtures stay clean. `test/fixtures/sdk-server.mjs` is built on the official SDK and must score 100.
- `npm run docs:rules` and `npm run docs:checklist` rerun, and the rule added to the table in the README.
- A line in `CHANGELOG.md`. A new rule can turn someone's green CI red, so it goes under Added with its severity.

`npm run check` runs lint, types, tests, the build and a self-audit. `node scripts/mutate.mjs 40` flips operators in the rules and reports any the tests did not notice.

## Severity

High is for things that break a client or expose a user. Medium is for things a client will misbehave on. Low and info are for things worth knowing. Opinions are capped by what they cost: nothing of mine is high.

## Not wanted

Rules that need a model to judge. Rules about style. Audits of named third-party servers written up as findings: I test against them, and I report what I find to them, not about them.

## The README picture

The terminal picture at the top of the README is drawn from real output by `scripts/render-hero.mjs`. If you change what the tool prints, run `npm run build && npm run hero`, look at the four files in `.github/readme/`, and commit them. It audits the filesystem reference server, so it needs the network, and the report includes a response time, so it is not checked in CI. The header of the script says what is cut and what styling is added.

## The playground

`web/` is the browser version: a static site, published to GitHub Pages by `.github/workflows/site.yml` from the same commit as everything else. Its build and test tools have their own `web/package.json`, so installing mcp-pedant from git does not pull in a bundler and a browser driver.

```sh
npm ci --prefix web
npm run site         # build into site/
npm run test:web     # the built engine against the CLI, and the audit behind browser-style CORS
npm --prefix web run e2e:install   # once: the three browsers
npm run test:e2e     # the page itself, in Chromium, Firefox and WebKit
```

Two things hold it together, and a change that breaks either is a bug.

- **It runs the CLI's code.** `src/browser.ts` is the entry with nothing of Node behind it. The page does not have its own rules, its own grading or its own wording, and `web/test/parity.test.ts` loads the built `engine.js` and requires the same report as the CLI for a record of every fault the fixture can commit. A new rule needs nothing done here.
- **It does not claim what it was not shown.** A browser reports a CORS refusal, a failed preflight and a dropped connection as the same error. `web/engine/audit.ts` turns every such reply into "not observed" before any rule runs, and the report lists it. If you add a probe, check what a page sees when the reply is hidden, and add the case to `web/fixtures/cors-server.mjs`.

The page's Content-Security-Policy is in `web/build.mjs` and is asserted, character for character, in `web/test/build.test.ts`. The engine runs in a sandboxed frame because Ajv needs `eval` and the page must not have it; do not merge the two.
