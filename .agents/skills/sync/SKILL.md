---
name: sync
description: >-
  Sync the dev branch (and fast-forward local main) with GitHub when switching between
  machines. Use when the user invokes /sync or asks to push/pull dev across computers.
---

# Sync `dev` & `main` Across Machines (`/sync`)

> **First-time setup on a brand-new machine (before `/sync` is available locally):**
> ```bash
> git clone -b dev https://github.com/hocnguyen1903-ui/COCAINE.git
> cd COCAINE && npm install && npx clasp login
> git fetch origin main:main
> ```

## Procedure

1. **Inspect current state:**
   - Run `git status -sb` and `git fetch origin`.
   - Ensure current branch is `dev`. If not on `dev`, warn the user and ask before switching or acting.

2. **If there are uncommitted local changes on `dev` (leaving this machine):**
   - List the modified/untracked files briefly and ask the user in 1 line to confirm committing them (with a suggested commit message) and pushing `origin/dev`.
   - Wait for confirmation, then run `git add -A`, `git commit -m "<message>"`, and `git push -u origin dev`.

3. **If working tree is clean on `dev`:**
   - Check remote tracking & divergence (`git rev-list --left-right --count HEAD...origin/dev 2>$null` or `git ls-remote --heads origin dev`).
   - **If `origin/dev` does not exist yet OR local `dev` is ahead of `origin/dev`:**
     - Run `git push -u origin dev` (leaving this machine).
   - **If local `dev` is behind `origin/dev`:**
     - Run `git pull --ff-only origin dev` (arriving at this machine).
   - **If local `dev` has diverged (both ahead & behind):**
     - Stop and report to the user instead of force-pushing or auto-rebasing without permission.
   - **Keep local `main` in sync (safe fast-forward only):**
     - Run `git fetch origin main:main` (if it fails because `main` is checked out or non-fast-forward, warn briefly; do not overwrite `main`).

4. **Verify & report:**
   - Run `git status -sb` and reply concisely in Vietnamese with the sync result (pushed or pulled, and whether local `main` is up to date).
