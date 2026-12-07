# Merge guardrails (fix plan item 1)

Fauzan, 6 Dec 2026: "Branch protection on main so a PR merges only after CI passes, plus an AI security review step he
reads before merge."

## What is in the repository

- **`ci_passed`** (last job of `.github/workflows/ci.yml`): one check that passes only when every other CI job passed.
  Branch protection requires this single name, so a new CI job is covered once it is listed under `ci_passed`
  (`scripts/ci-passed.test.mjs` fails if one is missing).
- **AI security review** (`.github/workflows/security-review.yml`): on every pull request from this repository, Anthropic's
  security review action (pinned to one commit) reads the changes and comments its findings on the pull request. It
  changes nothing, approves nothing and merges nothing. It is not a required check: Fauzan reads the comments before he
  merges. Off until the repository secret `CLAUDE_API_KEY` is set (an Anthropic API key, billed to that account per
  review); without it the job passes and says it is off.

## What is set on GitHub (after this pull request merges)

Branch protection on `main`, set with the GitHub API by the repository admin:

- required status check `ci_passed`, and the branch must be up to date with `main` before merging;
- changes reach `main` only through a pull request; no force-push and no deletion of `main`;
- admins are held to the same rule (no bypass).

No required reviewer count: Fauzan is the only reviewer and GitHub does not let an author approve their own pull request.
To undo: Settings > Branches > main > Delete, or `DELETE repos/{owner}/{repo}/branches/main/protection`.
