---
name: release
description: >-
  Release tested changes from the dev branch to main (Production), deploy to GAS MAIN,
  and push to GitHub origin/main after explicit user confirmation. Use when the user
  invokes /release or asks to release dev to production.
---

# Release `dev` → `main` (GAS MAIN + GitHub)

## Procedure

1. **Check branch & working tree:**
   - Run `git status -sb`.
   - Must be on branch `dev`. If not on `dev`, stop and report the current branch.
   - If there are uncommitted changes on `dev`, list them concisely and ask the user whether to commit them to `dev` first (with a suggested commit message) before releasing. Do not proceed until `dev` is clean.

2. **Inspect release diff (excluding Dev-only config):**
   - Run `git diff --stat main..dev -- . ":(exclude).clasp.json" ":(exclude)gdp.js"`.
   - If empty, inform the user there are no new changes on `dev` to release and stop.

3. **Request explicit confirmation (MANDATORY):**
   - Show the brief list of changed files and ask the user in 1 line to confirm merging `dev` → `main`, deploying GAS `MAIN`, and pushing `origin/main`.
   - Stop and wait for the user's confirmation before running the release.

4. **Execute release after confirmation:**
   - Run `node release.js -y` (optionally passing a concise commit message string, e.g. `node release.js -y "release: <summary>"`).
   - That script checks out `main`, merges `dev` (`--no-commit --no-ff`), keeps `main`'s `.clasp.json` and `gdp.js`, commits, runs `node gdp.js` (deploying to GAS `MAIN`), runs `git push origin main`, and switches back to `dev`.

5. **Verify & report:**
   - Confirm `git status -sb` shows branch `dev` with a clean working tree, and report the deployment and push result concisely in Vietnamese.
