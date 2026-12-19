# Provisioning wizard

`scripts/provision.sh` is an interactive terminal wizard. It walks a human through creating the Neon project, the Data API, Neon Auth, and the Google OAuth client, and writes each pasted value to `.env.local`. Re-running it offers to keep existing values rather than create duplicate cloud resources.

## Sub-features

- `fresh-run` walks five stages, writes each answer to the env file, and ends with "Setup complete".
- `hidden-secrets` keeps `DATABASE_URL`, the Auth secret and the Google client secret from being echoed.
- `optional-blank` leaves the optional Neon Auth secret unwritten when it is left blank.
- `opens-consoles` opens the Neon and Google Cloud consoles in the browser.
- `rerun-idempotent` makes a re-run that keeps everything leave the same KEY=VALUE pairs with no duplicates.

## How to get to it (user POV)

- Run `./scripts/provision.sh` from the repo root.

## Driving it with verify.mjs

Preconditions: tmux is installed. The driver puts shims for `open`, `xdg-open` and `wslview` on `PATH` that log URLs instead of opening a browser. It sets `ENV_FILE` to a file in the evidence folder, so the real `.env.local` is never read or written, and it checks that afterwards.

- **Fresh run.** `provision-drive.sh` answers every prompt with fake values. The pane shows `WIZARD_EXIT=0` and "Setup complete", and the env file holds each key.
- **Secrets.** The secret value never appears in `transcript.txt`, the tmux capture.
- **Re-run.** Answer `y` to both "keep it" prompts and press Enter elsewhere. The sorted env file is unchanged and the line count is the same.
- Run `--only provisioning`. Evidence is `provisioning/results.txt`, `transcript.txt`, `opened-urls.txt`, and the env file with values redacted.

## Gotchas

- Long prompts wrap at the pane width. Capture with `tmux capture-pane -J`, or prompt matching fails.
- `write_env` re-appends a key it rewrites, so a re-run can reorder lines. Compare sorted contents.
- Never log typed answers to the transcript. It would leak the secrets the wizard hides.
- The console steps themselves (creating real Neon and Google resources) are human-only and out of scope.
