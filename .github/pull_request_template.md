## Summary

<!--
INSTRUCTIONS: replace this comment with your answer.
Start with the main changes in short bullets, most important first.
Group related work into a single bullet and leave out routine implementation details.

Example:
- Added CSV export for filtered orders, using the filters already selected on the page.
- Restricted exports to users who already have permission to view orders.

Next, show the smallest view that makes the change clear. Skip preambles and keep prose brief. Pick one or two of::
- Pseudocode for logic or an algorithm
- A call tree for runtime control flow
- A component tree for UI structure (include state and module boundaries that matter)
- A shallow file tree for file responsibilities or a broad refactor
- A Mermaid diagram for component interaction or data flow
- A `diff` block of any of the above when the surrounding shape already exists and the point is what changed
Put each visual next to the short sentence it supports. Keep only the calls, files, props and states a reviewer needs.
Skip preambles and keep prose brief.
-->

## Why

<!--
INSTRUCTIONS: replace this comment with your answer.
Why are we making this change? Lead with the outcome a reviewer needs to know.
Then link the PBI or issue, or give the email subject or conversation, as a reference.
-->

## Evidence

<!--
INSTRUCTIONS: replace this comment with your answer.
Show concrete proof that the change works.
- UI changes: side-by-side screenshots or a short clip
- Other changes: link the relevant check, test run or console output, and name the test that failed before and passes now
Either way, say what you verified and what you didn't.

Before/After is optional. Use it only when there is a meaningful before state (a bug fix, a changed screen or output):

Show screenshots in table side-by-side. With columns for Before and After.

**Before:** <screenshot / clip / output / failing test run>

**After:** <screenshot / clip / output / passing test run>
-->

## Merge Danger

**Door:**

<!--
INSTRUCTIONS: put one word next to the label, then replace this comment with a short sentence or two if needed, or delete it.
The word: "Two-way" (cheap to roll back) or "One-way" (destructive or hard to reverse, e.g. data migrations, deletions, published contracts).
Explain underneath if it isn't obvious why.

Example:
**Door:** One-way

Drops the legacy `Orders.Status` column, so rolling back means restoring from backup.
-->

**Blast Radius:**

<!--
INSTRUCTIONS: put one word next to the label, then replace this comment with a short sentence or two if needed, or delete it.
The word: any single word that best describes the reach of this change.
Underneath, if needed: what could break, who would notice, and how would we undo it? Think broken consumers, layout shift, mobile responsiveness, data loss.

Example:
**Blast Radius:** Exports

A bug here would break CSV export for all customers. Revert the PR to undo it.
-->

**Security:**

<!--
INSTRUCTIONS: put one word next to the label, then replace this comment with a short sentence or two if needed, or delete it.
The word: any single word that best describes the security impact of this change.
Does this PR change a security boundary, permission, trust assumption or security-sensitive default?
If so, update THREAT_MODEL.md in this PR. Follow SECURITY.md to report possible vulnerabilities privately.
Underneath, if needed: the risk, how it's mitigated, and any security review done (e.g. Claude Code's /security-review, a dependency scan, or a security-focused colleague) and what it found. Think authentication and authorization, injection, secrets, personal data, new dependencies, and permission or infrastructure changes.

Example:
**Security:** Permissions

Adds an export endpoint, restricted to users who can already view orders. /security-review found no issues.
-->

<!--
Check out the relevant rules
- https://www.ssw.com.au/rules/use-pull-request-templates-to-communicate-expectations/
- https://www.ssw.com.au/rules/rules-to-better-pull-requests
- https://www.ssw.com.au/rules/write-a-good-pull-request
- https://www.ssw.com.au/rules/over-the-shoulder-prs
-->
