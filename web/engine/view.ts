import { BASIS_LABEL, exercisedLines, grouped, lines, NOT_OBSERVED_TITLE, remark, summaryLine, type Report } from "../../src/browser.js";
import type { ReportView } from "../shared/protocol.js";

/**
 * The report as the page will draw it. Grouping, wording and the closing
 * remark come from `src/report.ts`, the same functions the terminal output
 * uses, so the two cannot say different things about one server.
 */
export function viewOf(report: Report): ReportView | null {
  if (report.fatal !== null || !report.grade) return null;
  return {
    target: report.target,
    identity: [report.server.name ?? "(unnamed server)", report.server.version].filter(Boolean).join(" "),
    transport: report.transport,
    eras: report.exercised.eras,
    letter: report.grade.letter,
    score: report.grade.score,
    summary: summaryLine(report),
    groups: grouped(report.findings).map((group) => ({
      id: group.head.id,
      severity: group.head.severity,
      basisLabel: BASIS_LABEL[group.head.basis],
      title: group.head.title,
      lines: lines(group),
      rationale: group.head.rationale,
      fix: group.head.fix,
      ref: group.head.ref,
      cites: group.head.cites ?? [],
    })),
    did: exercisedLines(report),
    didNot: report.exercised.notObserved ?? [],
    didNotTitle: NOT_OBSERVED_TITLE,
    remark: remark(report),
    elapsedMs: report.elapsedMs,
  };
}
