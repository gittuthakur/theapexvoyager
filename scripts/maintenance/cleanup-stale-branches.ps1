[CmdletBinding()]
param(
    [switch]$Execute
)

$ErrorActionPreference = 'Stop'
$Repo = 'gittuthakur/theapexvoyager'
$ProtectedBranches = @('main', 'staging', 'wip/hbx')

# Exact branch heads audited on 17 Dec 2026. If any branch has moved since
# this inventory, the script skips it rather than deleting new work.
$ExpectedHeads = @{
    'ai-lead-agent-phase1' = 'b4a838f40e5caacaf87987eb6b3afd8569196300'
    'ai-lead-agent-privacy-hardening' = 'd165dcd4706aacfef772fa10c6f1c733c8e8dac9'
    'c3-b1-photo-provenance' = '9bdc2bf727a35e3842ca98c580987dc606e816c6'
    'c3-b2-0-photo-read-safety' = '866b6153962a5d177caf10cd83c88cf9f0bd58ce'
    'c3-b2-1-photo-shadow' = 'c9d3b8ac472c826bbbf6b20f3ca790a9705dab9b'
    'c4-b1-region-api-guard' = '4c725a7266eba5ce6a7f2da6f1d375d09dc9b976'
    'c4-b2-1-budget-core' = '801a49d7e6c9e45ff7b6aa68c43384f2ec38b6c1'
    'c4-b2-2a-mongo-budget-store' = '3b6ae94df422654d4a1146a4da3ddd84591297ab'
    'c4-b2-2b-mongo-contract-tests' = '84aafc856274486aae3a85ec04d73caf760f7e53'
    'c4-b2-2b2-test-timeout-fix' = '4036d5ad80a2a8703271d8601d481caead2d8c83'
    'c4-b2-3-shadow-integration' = '4af31284ef6023c3cf4cbf18c8eb39d543f65ad0'
    'd1-credited-photo-gallery' = '5c5c87a5a6cb3f38d4fbf6c5eebd2a683ee128d8'
    'd1-fresh-photo-fetch' = '5749b8fd9388c385846481469bc624d2b574eb24'
    'd1-google-maps-attribution' = 'd57f5290c22ab2da2354c4706bde6c64d6794519'
    'd1-photo-attribution-data' = 'e98cf7cc029d48c3299a15bac11cc5256e6264e8'
    'd2-social-image-safety' = 'a531ec1026b68c6e073231e93da686c421ec8ddb'
    'feat/agent-automation-readiness' = '55e94802725ddbeaa75e2453b4ec253b4cef50f6'
    'feat/agent-command-center-team' = '7bd2022807c63fc5a26cafddbd9226302c5eb2a0'
    'feat/agent-team-business-intelligence-automation' = '40a8df51c444c4ee90ddcf7ec697ade425d2f93d'
    'feat/ai-lead-triage-queue' = '812faed67e1b5cf013844e5e2eb8f0ba1c1cc3a2'
    'feat/apex-agent-team-foundation' = '76adee0362e1acd3d215c63705ccc1b6f44a5edc'
    'feat/apex-lead-agent-rules-mode' = '8c94af4bf3aa7f6fa1794f8ff1c063b040b2e6fa'
    'feat/cashfree-sandbox-payment-gateway' = 'f9c13e9be1125d0fae90071be9869b8dbae38cbf'
    'feat/compliant-place-photo-display' = 'e04402e3c5cdc998307a91bca631b9de8a5784f0'
    'feat/crm-booking-reference-display' = 'a74fae9fca27dcb1396ea76d57f8ce4f73fbce7c'
    'feat/crm-duplicate-lead-navigation' = '705490c42014d5fd9645ea5ecc69b501740980f8'
    'feat/crm-lead-assignment-visibility' = 'ce4322831732603db4d13daf90c3e2678e7690ea'
    'feat/crm-manual-payment-tracking' = '61126d8c3a38d7c96ccda5b4c234f51cae66f21b'
    'feat/crm-manual-payment-tracking-current' = '78e81a90ba951e863f22652787961eb2b9ebc677'
    'feat/crm-unassigned-overdue-queues' = 'a79508131b7e64b989a6b0661e9f5c12891521f6'
    'feat/google-ads-lead-conversion' = 'c296e4fc9d719254f247cf353f58ba8cf92505c9'
    'feat/google-ads-lead-webhook' = 'e1acc1d973f71df0ab03ba3de0e7867bb4f39f58'
    'feat/manual-payment-reporting' = 'f666df2a12a6a5e50e581192f5f6d7aacbea70b4'
    'feat/meta-click-to-whatsapp-attribution' = '16159bad4109dcf13e2df50b21b8cc2183e5297b'
    'feat/whatsapp-ai-assistant' = '987e759d38758e636b81f2a4d985e02629534085'
    'feat/whatsapp-ai-sales-agent' = '5a22f14a631c0161565387231337f568230e2a30'
    'feat/whatsapp-no-cost-sales-rules' = 'ddf825cf472489bea2bbbf950329745f878fef9c'
    'fix-a-destinations-google-cost' = 'f20ebb1619eb422bdf17fa7e1e85751dac25b5e6'
    'fix-b-photo-exclusions' = 'b1e4be90915649769e0eced7b8962a681a94397c'
    'fix-bookings-route-export' = 'b287e93f4e61540e22de61563d487438da0f3d9d'
    'fix/legacy-photo-route-display-time-guard' = '517639d068156e9492ff19d3faa56f3ba5904105'
    'fix/parse-traveller-counts-for-ai-and-quote' = '2d1b6fb8a40de1af64c7c7b467423fa2f9d2496b'
    'fix/quote-traveller-mismatch-guard' = 'cce6efba789eca29df437c0b9ab4847bb1535b56'
    'fix/whatsapp-chat-history-validation' = '32941cd62644fb50b4b8ba9f95e29a3ddd8ef278'
    'fix/whatsapp-handoff-state' = 'f63485deb85581cf97c1b6b4e1b2eb343247337d'
    'opt-photo-payload-400' = 'dde7abbf069943816027c93e5861a82220d64822'
    'p5-disable-stay-prefetch' = '46a6bb94e8afcb1a9cf667506086bb3153eedee8'
    'p5-stays-load-more' = '571d1281a2299ebe870fafab182a97e803a32bee'
    'perf/lead-agent-rules-cron-batch' = '9a2ad01e4a0618ae4902162f05257cbf5da1d10c'
    'phase-b-port-07c7532' = '3654a910e3adce9d8e7b0b01d46d1011d7391c64'
    'photo-cost-protection-p1' = '2202e8fc39cc594e1f100fa8efabdb8c4a3a9d63'
    'photo-fallback-stage1' = 'f2c5400f2e00dc7dbe4acab653c761e6600dfb1a'
    'photo-proxy-diagnostics' = '08d52436bb93475201d1d03d15a5226507711910'
    'pr-a/ai-travel-assistant' = '17acb0530f0c84a4543983f3736d65796934fe3c'
    'pr-b/ad-tracking-gating' = '31a8f041f4c7c1eaa6f60a94d0145c35e815f056'
    'review/c4-b2-3-preview-photo-mock' = '9cbb7e7da26fb0c9a255832bf9b690485a3ff75b'
    'search-accuracy-p1' = '20819cbf811c798ebf011b0a8c8064924e0702a9'
    'search-accuracy-p2' = 'b6724a40dc2612a69b10d970a0cdd0858ee08a02'
    'search-accuracy-p2-hotfix' = 'df1ed95b7d20acad235863f6b37333ca0d40175e'
    'search-accuracy-p3-impl' = 'e49ceb0319f8fafe44d4577550d7a1f91c1bd698'
    'search-p4-stays' = '2e769c910cf7f9c2dd4820c4c9f684fbb50a8c1d'
    'search-p5-stage1' = 'a59ffefb1948356dc931dff202934b50b5a14939'
    'search-p5-stage2' = '019ef70cbf8a31f2ed2b9023ca5163ac417fae18'
    'search-p5-stage3a' = 'acc97d702fcbf825bfa3a75f3b4e1c8e008a9aa5'
    'search-p5-stage3b' = '22a2f23d3eeba262307de301696b14ed962add19'
    'search-p5-stage3e' = 'bc7151d5d13438d1e682604bd75602114ebe74bd'
    'search-p5-stage3h' = '35df790ea9d56c63326d29dc44b293d065db2616'
    'search-p5-stage4' = '5e5d67e5ebde0e99d5c0facf235591e83637c1d8'
    'search-phase-a' = 'e9079e6113c3285c652d79043173271b86ec3da6'
    'search-phase-b2' = '9a1b60dbe2d92f76cb848aada3acf2c0b4388062'
    'stays-photo-preserve' = '2a22b96a5ba0388c8a359d821d738e7d54380971'
    'stays-s1-discovery-ux' = '92f0dcc5ab6ad5251218d5107793735f016a2782'
    'transport-t1-supplier-readiness' = '3459e631efcd3a9f5f83fe3828368528dbd98d2d'
    'ui-navbar-responsive-fix' = '085473a2cd857e00fe164dfc0fe0d2a7f9b05ce1'
}

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    throw 'GitHub CLI (gh) is required. Install it from https://cli.github.com/ and run gh auth login.'
}

& gh auth status --hostname github.com | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'GitHub CLI authentication failed.' }

$branchJson = & gh api --paginate "repos/$Repo/branches?per_page=100"
if ($LASTEXITCODE -ne 0) { throw 'Could not list live GitHub branches.' }
$liveBranches = $branchJson | ConvertFrom-Json
$liveHeads = @{}
foreach ($item in $liveBranches) {
    $liveHeads[$item.name] = $item.commit.sha
}

$openPrJson = & gh pr list --repo $Repo --state open --limit 100 --json headRefName
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect open pull requests; no branches were changed.' }
$openHeads = @()
if ($openPrJson) {
    $openHeads = @($openPrJson | ConvertFrom-Json | ForEach-Object { $_.headRefName })
}

$eligible = [System.Collections.Generic.List[string]]::new()
foreach ($branch in ($ExpectedHeads.Keys | Sort-Object)) {
    if ($ProtectedBranches -contains $branch) {
        throw "Safety stop: protected branch unexpectedly appears in candidate list: $branch"
    }
    if (-not $liveHeads.ContainsKey($branch)) {
        Write-Host "Already absent: $branch"
        continue
    }
    if ($openHeads -contains $branch) {
        Write-Warning "Skipped because it has an open PR: $branch"
        continue
    }
    if ($liveHeads[$branch] -ne $ExpectedHeads[$branch]) {
        Write-Warning "Skipped because its head changed after the audit: $branch"
        continue
    }
    $eligible.Add($branch)
}

Write-Host ""
Write-Host "Repository: $Repo"
Write-Host "Protected: main, staging, wip/hbx"
Write-Host "Verified deletion candidates: $($eligible.Count)"
$eligible | ForEach-Object { Write-Host "  - $_" }

if (-not $Execute) {
    Write-Host ""
    Write-Host "DRY RUN ONLY. No branches were deleted."
    Write-Host "Review the list, then run again with -Execute to perform the cleanup."
    exit 0
}

Write-Host ""
$confirmation = Read-Host "Type DELETE $($eligible.Count) STALE BRANCHES to continue"
if ($confirmation -cne "DELETE $($eligible.Count) STALE BRANCHES") {
    Write-Host 'Confirmation did not match. No branches were deleted.'
    exit 1
}

$deleted = 0
foreach ($branch in $eligible) {
    & gh api --method DELETE "repos/$Repo/git/refs/heads/$branch"
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "Deletion failed; stopping immediately at $branch."
        throw "Branch cleanup stopped after $deleted successful deletion(s)."
    }
    $deleted++
    Write-Host "Deleted: $branch"
}

Write-Host ""
Write-Host "Cleanup finished. Deleted $deleted stale branch ref(s)."
Write-Host "The protected branches main, staging and wip/hbx were not touched."
