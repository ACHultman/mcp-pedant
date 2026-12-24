import { byId } from "./dom.js";

/** Filtering for the rules page. The page is complete without it: every rule is in the HTML. */
const query = byId<HTMLInputElement>("q");
const count = byId("count");
const boxes = [...document.querySelectorAll<HTMLInputElement>("input[name=basis]")];
const rules = [...document.querySelectorAll<HTMLElement>("article.rule")];

function apply(): void {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  const bases = new Set(boxes.filter((box) => box.checked).map((box) => box.value));
  let shown = 0;
  for (const rule of rules) {
    const text = (rule.textContent ?? "").toLowerCase();
    const visible = bases.has(rule.dataset["basis"] ?? "") && words.every((word) => text.includes(word));
    rule.hidden = !visible;
    const entry = document.querySelector<HTMLElement>(`.toc li[data-rule="${CSS.escape(rule.id)}"]`);
    if (entry) entry.hidden = !visible;
    if (visible) shown += 1;
  }
  count.textContent = `${String(shown)} of ${String(rules.length)} rules`;
}

query.addEventListener("input", apply);
for (const box of boxes) box.addEventListener("change", apply);
apply();
