# Orchestra

Use Node 26.15.1 with T3 CLI 0.1.18 installed. Run `vp i --frozen-lockfile`, then `(cd apps/web && vp build)` and `node orchestra/cli.mjs serve` from the checkout. The server and web client run from this fork. Use the private pairing link printed in your terminal. The server runs on loopback port 47839 with its own home in `~/.orchestra-t3`. No remote listener, scheduled task or updater is installed. Only run trusted workflow files from this checkout.

In another terminal run `node orchestra/cli.mjs smoke`. Open Workflows → Needs you and answer the local test question. Repeat with the same key to inspect the same run. Use `list` or `questions` for JSON. Stop the server with Ctrl+C.

## Connections

- Open Settings → Providers on this server. Sign in to each provider separately. A local Antigravity installation can still need a separate Google sign-in inside T3.
- Run `node orchestra/cli.mjs doctor`. A CLI version and cached limit windows alone do not prove that a turn can run.
- Register the isolated project once with `T3CODE_HOME="$HOME/.orchestra-t3" t3 project add "$HOME/.orchestra-t3/probe"` after creating that empty directory. Each `probe codex`, `probe claudeAgent`, or `probe antigravity <available-model-id>` sends one test request to the selected provider. Check for ORCHESTRA_OK. No fallback account or model is chosen.
- To check a paired phone, run `smoke phone-1`, open that question on the phone, reconnect, answer once and check `list` on the host. Leave remote access off unless explicitly authorized. A desktop response does not validate a phone.

## Review a committed file

From the root of a Git repository run `node /path/to/t3code/orchestra/cli.mjs review fixture.txt "마지막 세 숫자를 확인하세요"`. Select a non-sensitive UTF-8 text file from HEAD (12,000 characters or fewer). The selected committed text and request go to Claude and stay in local workflow history and the private request directory. Do not submit credentials, patient information or other confidential data. Uncommitted edits are excluded.

Each request is keyed by repository, commit, path and request text. A new request at the same revision needs distinct instructions. Agents work in the dedicated probe folder under approval-required mode. Do not authorize tool requests for this review. No repository edits, publication or deployment are part of the workflow.

In **Needs you**, choose 검증 to compare the report to the snapshot in an independent session. 수정 요청 continues the reviewer, 새 검토 starts over. Both require a reason. After two revisions, choose 검증, 보류 or 취소. A changed HEAD invalidates verification. Inspect the exact task with `node orchestra/cli.mjs trace <run-id>`. Missing provider mappings are flagged. Weak native turn references are not identities for billing.

## Decision inbox

Run `node orchestra/cli.mjs inbox [project]` to see workflow questions across the host and provider questions in one project (default: the probe folder). Open provider questions in their original thread. Workflow cards show plain text evidence separately from the action and its scope. The initial review expires after 24 hours. A held review has a new decision ID and seven days to respond. Old decisions cannot authorize a later attempt. Duplicate or malformed display labels fall back to the complete plain body.

Use the local web interface for the fork's cards. Installed mobile clients retain the fallback body. Building the mobile source is required for the new native layout. No phone pairing is required for local use.

## Usage

Run `node orchestra/cli.mjs usage` for a read-only export of the dedicated host's review runs. To integrate with a local Python collector, install a reviewed copy of `orchestra_usage.py` next to it and call `refresh_orchestra(state_directory)`. The file `orchestra.latest.json` replaces the previous snapshot atomically. Do not add snapshots or combine them with a second measurement of the same sessions.

The task list shows input excluding cache reads plus output. Creation is already included in T3 input. Review and verification are worker roles. Only explicit coordinate and relay stages are management. This ratio excludes any outside chat used to create a task. Decision counts include CLI answers. Missing usage is partial, never a claim that an unknown provider was free. The figures are tokens, not subscription charges.

## Read-only event intake

Use a private host policy at `~/.orchestra-t3/intake/<id>.json` with owner-only permissions (0600). Example for a test SPACE:

```json
{
  "id": "example",
  "action": "review",
  "provider": "claudeAgent",
  "repo": "/absolute/path/to/isolated/repo",
  "file": "fixture.txt",
  "request": "Check the wording in this example. Report mismatches only.",
  "space": "spaces/EXAMPLE",
  "after": "2026-12-01T00:00:00Z",
  "contains": ["example", "wording"]
}
```

Only the local request and committed file are submitted for review. Messages are untrusted triggers. Do not use real customer data in the selected file or request. A keyword match cannot grant deployment, write, or send permissions.

- `node orchestra/cli.mjs events chat example /private/spaces.json /private/messages.json` previews two private Google Chat exports. DMs and incomplete pages are rejected.
- `node orchestra/cli.mjs events live-chat example` invokes the trusted absolute Node adapter configured in `ORCHESTRA_CHAT_READER`. The adapter takes `output.json spaces` or `output.json messages spaces/ID --since ISO --limit 1000`. Temporary downloads are removed after matching. Supply a read-only account and narrow the time window before starting.
- For `events pr example`, replace the three Chat fields with `"github":"org/repo","number":123`. This runs `gh pr view` only. An open PR with failed checks and the same local HEAD is required to dispatch.
- Add `--dispatch` to submit a review, and `--watch` for foreground checks every 60 seconds. Nothing is scheduled at login. Start in preview. Multiple unseen matches fail closed. A rule is a trust boundary. A newly matching message or edited message can spend one review, even if the wording in the file is unchanged.
- `events pause` blocks new assignments across watchers. It does not abort existing T3 runs. Use `events status` to see recent hashed receipts, `events resume` to reopen intake and Ctrl+C to stop a watcher. Receipts commit after T3 accepts a run. T3 uses the same event key on retry.

## Candidate inbox

Use a private intake rule with id, space and after, then run `node orchestra/cli.mjs intake scan <rule> [--watch]` and `intake list`. Only SPACE messages are considered. Candidates retain opaque IDs, revision, importance, timestamps and category. A keyword match never grants execution rights. Check the source conversation for corrections before selecting a revision. Withdrawal in a separate reply needs human review. No writer runs from a scan.

## Delivery

A reviewed worker supplies a Git patch. Keep the patch, PR body and policy outside the repository under `~/.orchestra-t3/delivery/<id>.patch`, `.md`, `.json` (0600). The local policy pins the candidate and revision from intake, allow value `draft-pr`, absolute repo, github owner/repo, base main, baseSha, feature branch, exact files, patchSha256, subject and checks (nonempty arrays of argv). These checks are trusted host commands. Never copy commands from chat or CI. Use an isolated clean worktree already on the selected feature branch.

Run `deliver apply <id>` to validate and stage the patch, then `deliver gate <id>` to run the approved checks and commit. Review the diff. Only `deliver publish <id> --head <verified-sha>` may push and open a draft. Use `deliver status <id>` to inspect receipts. The pause switch and candidate revision are checked before delivery. No automatic merge or deployment.

## CI recovery

`ci <policy>` inspects only the PR recorded by delivery. `--watch` waits for running checks. A missing registration or an unfinished result exits 8, a stale branch or SHA exits 3. Check required status and review policies separately before merging.

Only pass `--repair` after approving a private `<id>.repair.json` alongside the delivery policy. It pins the exact head, complete failures list, allowed files, commit subject and command argv. A trusted formatter or local repair tool may run once per failing head. A stale remote, unrelated files, failing checks, pause, or missing approval prevent the push. Inspect the checkout after an interrupted attempt. Never derive repair commands from logs. No automatic merge.

## Review delegation

`realign --days 30` reads the local review decisions without exporting messages, reasons or account IDs. Only attributed client decisions count toward suggestions. Five distinct successful runs on a common workflow version with verification-only decisions and no notes can suggest reviewing that narrow permission. The threshold is a starting heuristic. `--present` sends an aggregate to the local Needs you inbox. Feedback stays in the workflow history. No command in this report changes the delegation policy.
