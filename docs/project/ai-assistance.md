# Use of AI tools

After the group submission, I used Claude (Anthropic) as a reviewer and debugging aid,
not as a replacement for my own work. I used it to:

- Audit the finished code base and point out gaps I could easily miss on my own, such as
  edge cases, mismatches between files, and checks that could quietly fail.
- Suggest where to look next: likely bugs, slow queries, security weaknesses and
  out-of-date dependencies.
- Help me understand why each problem happened, so I can explain and defend the fixes.

I decided what to fix, then reviewed, ran and tested every change before it went into
`main`. The findings and fixes are recorded in
[`audits/audit-2026-12-11.md`](audits/audit-2026-12-11.md).
