**Their words:**

review the challenge brief that i shared before tnad check if you're following every single instruction within it

**What I did:**

- I checked the brief and the original starter spec against the code and the repo, one instruction at a time.
- I found four gaps in my code and fixed them. Scoped rules were listed in prompts about anything, which breaks "leave it out everywhere else". Lessons only showed up after the failing command ran again. A blocked rule was written twice (in `CLAUDE.md` and in `on-demand.md`). Hand-written lines with an end condition were never checked.
- I added four tests for these. All 15 tests pass, and `./check` shows no FAIL.
- I updated three lines in `README.md` to match.
- I listed for them what is still open: macOS/Linux testing, the push to their own repo with `bin/nsit` marked executable, the install line, the optional video, and that I set the marketplace owner to their git user name.

**Files changed:** `solution/lib/core.js`, `solution/lib/hooks.js`, `tests/jobs.test.js`, `README.md`

**Where it stands:** Waiting for them: the repo link and permission to commit and push. Not tested on macOS or Linux.
