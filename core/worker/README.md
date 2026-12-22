# Worker development and deployment

## Local development

From `core/worker`:

```powershell
npm install
npm run generate:types
npm run typecheck
npm test
npm run dev -- --port 8787 --persist-to C:\Users\ce\AppData\Local\Temp\opencode\oss-work-live-state
```

Open <http://127.0.0.1:8787/>. The development script explicitly sets
`ENVIRONMENT=development`, enabling the local-only `POST /api/v1/auth/dev-session`
endpoint. Local D1, KV, Durable Objects, Queues, Workflows, R2 and static assets
use Wrangler's local emulation. Apply D1 migrations before testing data-backed
features:

```powershell
npm exec wrangler -- d1 migrations apply oss-work-db --local --persist-to C:\Users\ce\AppData\Local\Temp\opencode\oss-work-live-state
```

The local browser agent is not implemented/connected yet. Browser-task API calls
therefore return an explicit unavailable response; this is not evidence of a
successful browser execution.

## Production deployment gate

The Worker can be typechecked and Wrangler can bundle it (`wrangler deploy
--dry-run`), but it is **not ready for a real production deploy** until the
operator:

1. Replaces the `xxx` D1 and KV IDs in `wrangler.toml` with provisioned resource
   IDs and confirms the Queue, R2, Workflow and Durable Object resources exist.
2. Applies migrations to the intended remote D1 database after reviewing and
   backing it up. Do not pass `--remote` until the target is confirmed.
3. Sets required secrets with `wrangler secret put` (at minimum a strong
   `JWT_SECRET`; also configure `VAULT_KEY`, `BACKUP_KEY`, callback/admin tokens,
   and provider/OAuth secrets for the features being enabled).
4. Rotates any provider key that was previously stored in the tracked local
   `.dev.vars` file. Removing it from the current tree does not erase Git history.
5. Confirms deployed Workflow event delivery, runner callback, OAuth redirect
   origins, frontend API origin, and the local-agent trust/approval path.

No production Worker has been deployed by these local-development commands.
