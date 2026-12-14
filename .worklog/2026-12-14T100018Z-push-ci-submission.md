**Their words:**

After you finish your commit, push, running tests and CI ..etc you should do the following:
provide details for proxify for to submit:
1- project name
2- short summary
3- full description
4- repo link

5- Questions for “Never say it twice”
Written by the organizers for this challenge. Required questions must be answered to submit.

a. Plugin folder
Where .claude-plugin/plugin.json sits in your repo. Leave empty if it's in solution/.
b. Does ./check pass?*
Run it on your main branch before you submit.

c. Does your plugin call a model or the network?*
We read every entry before we run it on our account.

d. Supporting links (optional)
No file uploads – link to Google Docs, Drive folders, screenshots, anything public.

No links yet. Add your repository, demo or slides.

Answers to my two questions: here's the link https://github.com/ahmedbr/never-say-it-twice, and "Ahmet Birim (Recommended)" for the commit name.

**What I did:**

- I added a GitHub Actions workflow that runs the tests, a real `nsit` run and `./check` on Linux and macOS with Node 18 and 22.
- I asked for their repo link and the commit name. I set the git user name for this repo only to "Ahmet Birim", and put the repo into the README install line.
- I renamed the starter remote to `upstream`, added their repo as `origin`, and made four commits, with `bin/nsit` marked executable. I pushed `main`, keeping the history.
- I installed the plugin from their GitHub repo into a separate, throwaway Claude config folder. It installed, and the installed `nsit` was executable and worked.
- The first CI run passed on all four combinations. I updated the README's testing note. `./check` reported "All good".
- I wrote the submission details for them in my reply.

**Files changed:** `.github/workflows/test.yml` (new), `README.md`, local git config (user name, remotes)

**Where it stands:** Done once this last commit is pushed. Then they submit in the hackathons app. The demo video is optional and not made.
