# The Panther Vision newsroom

Deploy this Worker independently of the Pages site. Use Wrangler from this folder. The production D1 database already has schema.sql, photos.sql, announcements.sql and passwords.sql applied; apply the additive `indexes.sql` migration (`wrangler d1 execute panther-newsroom --remote --file=indexes.sql`) to add query indexes without altering existing tables. Do not commit staff data, database snapshots, invitation keys or secrets. Use a separate local database for tests.

## Access

Sign in using the email on the staff roster and a personal password. New staff receive a 48-hour setup link. Existing staff switching from access keys can use Forgot password. Self-service links expire after 30 minutes. Staff → Manage → Email password link sends a new link without changing the current password. Links are invalidated on password save or account changes. Never forward a link. Password changes sign out all previous sessions. Sessions last 12 hours.

The browser uses PBKDF2-SHA256 (600,000 iterations) with a per-password salt before submitting a login proof over HTTPS. Treat proofs like passwords and never log request bodies. The Worker stores an HMAC verifier using PASSWORD_PEPPER. Keep this random secret stable across deployments. Losing or replacing it requires all staff to reset their passwords. Use a separate secret for local development.

Administrators manage all other accounts. Advisors manage editors and staff. Editors-in-chief manage levels below them. Managing editors can oversee all stories. Section editors review their desk. Other staff see their own work. Staff names and reporting lines are visible to the team. Only administrators, advisors and editors-in-chief see colleagues' email addresses. Reassign open work and direct reports before deactivation. Use a consistent semester label to filter the archive.

## Staff updates and review

Administrators can change another staff member’s email under Staff → Manage. The update signs the member out everywhere and invalidates earlier password links. Confirm the address before requesting a new setup or reset message.

Administrators and advisors can filter the Audit Log by story activity or mail delivery. Mail acceptance records the provider’s response. It does not confirm inbox delivery. The log omits message bodies and masks recipient addresses.

Use Stories to filter assignments or Calendar to open a deadline. Compare revisions shows consecutive saved snapshots. Older snapshots may lack titles.

## Publishing and email

An approval enables the publishing handoff for senior staff other than the author. Decap requires separate GitHub credentials. The approved text can be transferred through the new entry URL fragment, which may be retained in browser history. For sensitive copy use the clipboard on a trusted device instead. Check author, date, facts, links, embedded content and image before publishing. Transfer the photo separately. Confirm the final URL back in the newsroom. Private photographs are converted to WebP and kept in D1, one per assignment. Save the original elsewhere.

Resend sends individual messages from newsroom@thepanthervision.com, with replies routed to visions@pccc.edu. Verify the domain and set the Worker secrets RESEND_API_KEY (sending access limited to the verified domain) and MAIL_ENABLED=true. Disable delivery by removing MAIL_ENABLED. Never commit or paste keys into email.

Staff invitations are sent immediately when the editor chooses email and confirms. Passwords are never emailed. Previous invitations are not resent. Staff must redeem an invitation before queued notifications can be delivered. Announcements are visible only to the author and the recipients selected at posting. The author can track explicit acknowledgments and close an announcement. Email acceptance does not establish delivery or readership. For open emailed announcements requesting acknowledgment, an outstanding recipient gets up to two follow-ups after 24 and 72 hours from the original submission. Mail is processed every 15 minutes in groups of 15. Assignment deadlines and Monday bulletins are evaluated at 14:15 UTC.

The mail.sent column holds the acceptance timestamp or NULL for queued, -1 for claimed or uncertain, -2 for skipped and -3 for failed. Temporary failures use stable Resend idempotency keys and up to four attempts inside 20 hours. Run node mail.test.mjs on Node 23.7 or newer to simulate the transport and check permissions, acknowledgment and deduplication.

## Local HTTPS setup

Use Node 23.7 or newer (`node --test *.test.mjs`) and an isolated Wrangler persistence directory inside `workers/newsroom/` (gitignored under `.wrangler/`). Never copy production `.sqlite` files or secrets into local storage.

1. Create `workers/newsroom/.dev.vars` (gitignored) with a separate local random pepper and mail disabled (omit `MAIL_ENABLED` and `RESEND_API_KEY`):

   ```sh
   printf 'PASSWORD_PEPPER=%s\n' "$(openssl rand -hex 32)" > .dev.vars
   ```

2. Initialize a fresh isolated local D1 database with the five SQL files:

   ```sh
   for f in schema.sql photos.sql announcements.sql passwords.sql indexes.sql; do
     wrangler d1 execute panther-newsroom --local --persist-to .wrangler/local-dev --file="$f"
   done
   ```

3. Seed one synthetic first administrator (`admin@example.test`) and print a 15-minute, single-use local setup link. `local-setup.mjs` refuses to run on non-`https://localhost` / `https://127.0.0.1` origins, refuses live college/publication domains, and refuses to overwrite an already initialized `staff` roster:

   ```sh
   node local-setup.mjs --persist-to .wrangler/local-dev
   ```

4. Start the Worker over local HTTPS (required for the `__Host-newsroom` Secure cookie) using the same isolated persistence directory:

   ```sh
   wrangler dev --local --local-protocol https --persist-to .wrangler/local-dev
   ```

5. Open the printed `https://localhost:8787/#password=...` URL in a browser, choose a 15+ character password, and sign in normally. Running `node local-setup.mjs --persist-to .wrangler/local-dev` again afterwards fails safely without modifying existing accounts.

## Deployment

Deploy the Worker (`workers/newsroom`) and the Pages site (`_redirects`) independently, keeping `workers_dev = true` until the host migration window closes:

1. **Pre-deploy verification:** Verify `newsroom.thepanthervision.com` DNS/custom domain is active and TLS is valid, and run `node --test *.test.mjs` locally.
2. **Worker rollout (`workers/newsroom`):** Run `wrangler deploy` from `workers/newsroom/`. Previously sent `.workers.dev` invitations (48 hours), password resets (30 minutes), and existing `.workers.dev` sessions (12 hours) continue working while `workers_dev = true`, while newly issued links point to `https://newsroom.thepanthervision.com/`.
3. **Controlled check on the new host:** Before switching `_redirects`, visit `https://newsroom.thepanthervision.com/` directly, verify unauthenticated `POST /api` returns `401`, sign in with a controlled test account (or verify password recovery on that account) so `__Host-newsroom` is set on `newsroom.thepanthervision.com`.
4. **Pages rollout (`_redirects`):** Deploy the root Pages site so `/newsroom` and `/newsroom/` 302-redirect to `https://newsroom.thepanthervision.com/`, then verify both `/newsroom` and `/newsroom/` redirect targets and login flow.
5. **Monitoring & rollback:** Watch Worker logs and staff reports for 401/403 issues or old-host link clicks.
   - To roll back Pages routing only: revert `_redirects` to the previous target and redeploy Pages.
   - To roll back Worker link generation: revert `passwords.js` `base` and redeploy the Worker (note that any links issued for `newsroom.thepanthervision.com` during the window would require re-issuing if custom domain routing is removed).
6. **Retiring `workers.dev`:** Only set `workers_dev = false` and redeploy the Worker after verification succeeds **and** at least 48 hours have elapsed since the last `.workers.dev` invitation link was issued (longer if a rollback occurred).
