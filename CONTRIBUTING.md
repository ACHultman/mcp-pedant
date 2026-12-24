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
