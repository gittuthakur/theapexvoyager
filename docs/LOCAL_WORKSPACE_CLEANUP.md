# Local Workspace Cleanup — verified inventory

**Audit snapshot:** 17 December 2026 (Asia/Kolkata)  
**Applies to:** the owner's Windows development workspace. This document contains folder names and status counts only; it contains no secret values, customer records or absolute local paths.

## 1. What is complete

- Website remote repository `gittuthakur/theapexvoyager` has exactly three branches: `main`, `staging`, `wip/hbx`.
- There are zero open Pull Requests.
- The owner ran the guarded local cleanup script. It removed **48 verified clean, merged worktrees** and their matching local branch refs. One removed worktree was nested under the website repository's `.tmp` folder, so 47 were immediate child directories and one was nested.
- The separate CRM SaaS repository was not touched by that cleanup.
- `main` and `staging` point to the same audited commit `b8f0fc0fc34ab6cd3e66d1ee839d2eb19eb46e97`.
- The `staging` Preview deployment for that commit is READY and the GitHub Lead analysis tests workflow run 493 succeeded.

## 2. Main website checkout — preserve

The primary website checkout is on local commit `7cbb9a2` with **229 changed/untracked files**, an ignored `.env.local`, and a large ignored-file set. The current GitHub `main` is `b8f0fc0`; the local checkout's HEAD is an ancestor of the remote main, so it is behind the remote while containing a large local working diff.

**Do not run `git pull`, `reset`, `clean`, reclone, overwrite or delete this checkout until its full diff and untracked files have been backed up and reconciled.** The changes include quotation/supplier-management modules, HBX booking/voucher code, provider and booking flows, Meta CAPI and other work. The exact integration decision must be based on actual source diffs and tests, not just filenames.

## 3. Remaining website worktrees

These 18 additional website worktrees were present in the readiness inventory after the 48-worktree cleanup. They are not safe to delete yet.

| Worktree | Branch / HEAD | Local state | Next handling |
|---|---|---|---|
| `ai-travel-assistant` | `ai-travel-assistant-mvp` | 7 changed/untracked items; local `.env.local`; commit is not an ancestor of main | Preserve; inspect code and tests; keep secrets local and migrate only after checking which keys are still needed. |
| `compliant-place-photo-display` | `feat/compliant-place-photo-display` | 5 untracked pilot screenshots; code commit is an ancestor of main | Archive pilot evidence; then this worktree can be removed after verifying the evidence copy. |
| `crm-ui-release-17d16b` | `release/crm-ui-17d16b` | 8 changed/untracked lead-CRM UI files | Review against main CRM UI, merge only non-duplicate code, run CRM tests. |
| `homepage-redesign` | detached HEAD `07c7532` | 29 changed/untracked files including homepage components and destination imagery | Preserve; compare each file with main; merge as one reviewed homepage package. |
| `integration-worktree` | `integration/production-readiness` | 76 changed/untracked files across booking, HBX, Meta CAPI, supplier and voucher flows | Highest-priority integration review; split into logical changes and run targeted tests before merging. |
| `opt-photo-payload-400` | `opt-photo-payload-400` | 3 untracked QA artifacts | Archive evidence separately; no source merge implied by these files. |
| `photo-fallback-stage1` | `photo-fallback-stage1` | 20 changed/untracked items, mostly QA evidence plus generated Next metadata | Archive QA evidence; regenerate generated metadata where appropriate; verify source commit is already merged before removing. |
| `places-ui-kit-prototype` | `places-ui-kit-prototype` | 4 untracked source/test files; local `.env.local` | Decide whether preview UI belongs in main; preserve the local config separately. |
| `quote-ref-lint-17d16b` | `fix/quote-ref-lint-17d16b` | 1 modified file: `lib/useJourneyQuote.ts` | Diff against main and run quotation tests before merging. |
| `search-accuracy-p1` | `search-accuracy-p1` | No source changes; local `.env.local` and one ignored item | Preserve local config until reviewed; then remove worktree if not needed. |
| `search-accuracy-p3` | detached HEAD `32273cc` | 16 changed/untracked files in expert and transport search, tests and docs | Preserve; review and merge the search feature as a tested unit. |
| `search-phase-b-plan` | `search-phase-b2` | No source changes; local `.env.local` and one ignored item | Preserve local config until reviewed; then remove worktree if not needed. |
| `theapexvoyager/.tmp/attribution-17d17c` | `feature/attribution-17d17c` | 8 changed items plus 3 ignored items | Preserve; review attribution changes and ignored artifacts. |
| `theapexvoyager/.tmp/attribution-build-17d17e` | detached HEAD `e424db4` | 12 changed items plus 1 ignored item | Preserve; review build/attribution changes and ignored artifact. |
| `wip-crm-ui-archive` | local-only `wip/crm-ui-archive-17d16` | Clean working tree; commit is not an ancestor of main | Preserve local commit in a Git bundle before removing its worktree/ref; review whether it contains unique UI history. |
| `wip-hbx` | `wip/hbx` | Clean working tree; isolated HBX branch | Keep the branch. Its separate worktree folder can be removed only if the owner no longer needs a dedicated HBX checkout. Do not merge the branch wholesale. |
| `wip-layout-shared` | local-only `wip/layout-shared` | Clean working tree; commit is not an ancestor of main | Preserve local commit in a Git bundle and review before removing its worktree/ref. |
| `wip-meta-pixel-capi` | local-only `wip/meta-pixel-capi` | Clean working tree; commit is not an ancestor of main | Preserve local commit in a Git bundle and review before removing its worktree/ref. |

The two nested attribution worktrees count as part of the 18 website worktrees, but they are physically below the main website checkout's `.tmp` directory rather than immediate child folders.

## 4. Separate CRM SaaS workspace — preserve separately

The second project is the private repository `gittuthakur/theapexvoyagerCRM` and its local root `travel-crm-saas`. It has **9 local changed files**, `.env.local` and a `.local` directory containing local MongoDB data/credentials.

A separate CRM worktree named `crm-unified-lead-foundation` belongs to this CRM repository (not the website repository). It has **10 local changed/untracked files** on local branch `feat/unified-lead-foundation`.

Keep the CRM root and its database isolated. Review and integrate the 10-file CRM worktree into the CRM root only; never merge it into the website repository. The CRM README describes this as a synthetic local-development proof of concept, not a production SaaS release.

## 5. Correct target structure

The target is two Git repository roots:

1. `theapexvoyager` — main website and operational website CRM.
2. `travel-crm-saas` — separate Waypoint CRM proof of concept.

Inside the website repository, keep only `main`, `staging` and `wip/hbx` as long-lived branches. The separate CRM repository keeps its own `main`. Temporary local worktree folders should be removed only after a verified backup and source-level review.

## 6. Required order before removing remaining worktrees

1. Create a private local Git bundle for each repository so all current commits and local refs are preserved.
2. Save binary-capable `git diff HEAD` patches for all dirty worktrees and copy all non-ignored untracked source files into a local archive. Keep `.env.local`, `.local`, MongoDB data and QA screenshots in a private local backup; never upload secrets here.
3. Reconcile the main website checkout with remote main without overwriting its 229 local changes. Review the 76-file integration worktree first, then homepage, search, CRM UI, quotation and attribution packages.
4. Review the separate CRM worktree and merge its useful changes only into the CRM repository.
5. Archive QA evidence and obsolete local config. Remove clean worktrees only after verifying their required commit and data are in the backup.
6. Remove remaining worktree directories using `git worktree remove`, not Windows Explorer. Keep `wip/hbx` as a branch even if its separate worktree directory is no longer needed.
7. Re-run a local repository/worktree inventory and confirm the two repository roots and intended long-lived branches.

**Current decision:** Remote branch cleanup and 48 local worktree removals are complete. Local consolidation to exactly two repository roots is **not yet complete**. No remaining dirty or unmerged worktree should be deleted until the backup and source review are done.

## 7. Source-review ZIP inspection — 17 Dec 2026

The uploaded `workspace-source-review-20261217-025637.zip` passed ZIP integrity verification, but it contains only two repository-root snapshots:
- website root `theapexvoyager`, local HEAD `7cbb9a2`, 229 status entries (85 tracked changed paths, 175 non-ignored untracked paths, one excluded secret/local path).
- separate CRM root `travel-crm-saas`, local HEAD `8dfb793`, 9 tracked modified paths and no non-ignored untracked files.

**Capture limitation:** the ZIP does not contain any of the 18 additional website worktrees, nor the separate CRM `crm-unified-lead-foundation` worktree. The prior capture script scanned repository roots only and did not enumerate the registered Git worktrees. Thus this ZIP is a partial source review, not a complete consolidation archive. Do not delete or merge remaining worktrees on the basis of this ZIP.

### Website comparison with current remote main

The captured website root HEAD `7cbb9a2` is an ancestor of current `main`; remote `main` is 158 commits ahead. The 229 local status entries are working-tree changes on an old base, not 229 ready-to-merge commits. A blanket add/commit/push or copy-over would risk reverting current main code.

Exact Git blob matches between the captured local version and current remote `main` were confirmed for:
- `app/api/internal/quotations/route.ts`
- `services/supplier/supplier.service.ts`
- `app/api/internal/supplier-management/route.ts`
- `app/internal/supplier-management/SupplierDashboard.tsx`

These do not need to be merged again.

Captured local variants differ from current main for `package.json`, `next.config.mjs`, `services/quotation/quotation.service.ts` and `app/internal/quotations/QuotationBuilder.tsx`. In particular, the local package manifest pins older Mongoose/Nodemailer versions than current main. Keep current main's dependency manifest and lockfile; do not copy the old pair over it.

The local homepage snapshot introduces a separate composition (`HomeHero`, `HomeSignatureJourneys`, `HomeReviewsFaq`, slideshow and image overrides) and changes `app/page.tsx`. The current remote main homepage still uses the existing `HeroSection` composition; the new local home components are therefore candidates for a reviewed homepage redesign, not already-merged files. They need current-main rebase, asset/attribution verification, responsive review and build/tests before adoption.

The captured local snapshot also contains HBX booking/voucher source and a gated Meta CAPI endpoint that are not present at the same paths in current main. Treat them as review candidates; do not assume they are Production-ready. HBX must be reconciled with the separately retained `wip/hbx` history. The Meta CAPI file explicitly describes itself as internal-only and inert until its secret/token are configured; it must not be enabled without security and event-validation review.

### CRM comparison

The captured CRM root contains 9 modified tracked files, including `components/Workspace.tsx`, `components/LeadsWorkspace.tsx`, `lib/leadsView.ts`, `lib/repository.ts`, `lib/models.ts`, `lib/validation.ts`, tests and package files. All those files have different blobs from current remote CRM `main`; they are not safe to copy over the newer remote versions. Current remote `LeadsWorkspace` and `leadsView` already contain page-local sorting features (`sortLeads`, sort options/labels and pagination state). The local CRM package is older (Next 16.4.3 and Mongoose 9.9.2 in the captured copy); do not replace the newer remote package/lockfile with it.

The CRM child worktree `crm-unified-lead-foundation` was not captured. It remains a separate CRM-repository worktree and must be reviewed only against that CRM repository, never merged into the website repository.

### Capture artifacts not to merge

The website snapshot includes three malformed untracked names — `t --porcelain`, `tatus`, and `tatus --short` — whose contents are Git worktree/status listing output, not application source. It also includes a small `p.json` fixture and the `hbx-content-preview.ts` diagnostic script. The status-output files must be excluded from any source merge. Keep the diagnostic script only if its capped, secret-safe behaviour is still needed.

**No application source from this ZIP has been merged, pushed or deployed.** Only the operational documentation was updated. The next capture must enumerate every registered worktree from `git worktree list --porcelain` for both repository roots and capture committed branch diffs, working-tree diffs and safe untracked files separately.

