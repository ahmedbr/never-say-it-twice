**Their words:**

why the other 2 tasks are still pending?

**What I did:**

- I checked the CI run for the last push. Both Linux jobs had passed, and both macOS jobs were still queued, waiting for GitHub to start a macOS machine. The macOS jobs on the commit before had passed, and that commit had the same code; only the README and the work log changed after it.
- I reran `./check` on the pushed `main`: "All good".
- I gave them the submission details: project name, summary, description, repo link, and answers to the organizers' questions.

**Files changed:** this work log entry

**Where it stands:** Done, apart from the two queued macOS jobs, which a background check is waiting on. Next, they submit in the hackathons app.
