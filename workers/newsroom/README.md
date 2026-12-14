# The Panther Vision newsroom

Deploy this Worker independently of the Pages site. Use Wrangler from this folder. The production D1 database already has schema.sql, photos.sql, announcements.sql and passwords.sql applied. Do not commit staff data, database snapshots, invitation keys or secrets. Use a separate local database for tests.

## Access

Sign in using the email on the staff roster and a personal password. New staff receive a 48-hour setup link. Existing staff switching from access keys can use Forgot password. Self-service links expire after 30 minutes. Staff → Manage → Email password link sends a new link without changing the current password. Links are invalidated on password save or account changes. Never forward a link. Password changes sign out all previous sessions. Sessions last 12 hours.

The browser uses PBKDF2-SHA256 (600,000 iterations) with a per-password salt before submitting a login proof over HTTPS. Treat proofs like passwords and never log request bodies. The Worker stores an HMAC verifier using PASSWORD_PEPPER. Keep this random secret stable across deployments. Losing or replacing it requires all staff to reset their passwords. Use a separate secret for local development.

Administrators manage all other accounts. Advisors manage editors and staff. Editors-in-chief manage levels below them. Managing editors can oversee all stories. Section editors review their desk. Other staff see their own work. Staff names and reporting lines are visible to the team. Only administrators, advisors and editors-in-chief see colleagues' email addresses. Reassign open work and direct reports before deactivation. Use a consistent semester label to filter the archive.

## Publishing and email

An approval enables the publishing handoff for senior staff other than the author. Decap requires separate GitHub credentials. The approved text can be transferred through the new entry URL fragment, which may be retained in browser history. For sensitive copy use the clipboard on a trusted device instead. Check author, date, facts, links, embedded content and image before publishing. Transfer the photo separately. Confirm the final URL back in the newsroom. Private photographs are converted to WebP and kept in D1, one per assignment. Save the original elsewhere.

Resend sends individual messages from newsroom@thepanthervision.com, with replies routed to visions@pccc.edu. Verify the domain and set the Worker secrets RESEND_API_KEY (sending access limited to the verified domain) and MAIL_ENABLED=true. Disable delivery by removing MAIL_ENABLED. Never commit or paste keys into email.

Staff invitations are sent immediately when the editor chooses email and confirms. Passwords are never emailed. Previous invitations are not resent. Staff must redeem an invitation before queued notifications can be delivered. Announcements are visible only to the author and the recipients selected at posting. The author can track explicit acknowledgments and close an announcement. Email acceptance does not establish delivery or readership. For open emailed announcements requesting acknowledgment, an outstanding recipient gets up to two follow-ups after 24 and 72 hours from the original submission. Mail is processed every 15 minutes in groups of 15. Assignment deadlines and Monday bulletins are evaluated at 14:15 UTC.

The mail.sent column holds the acceptance timestamp or NULL for queued, -1 for claimed or uncertain, -2 for skipped and -3 for failed. Temporary failures use stable Resend idempotency keys and up to four attempts inside 20 hours. Run node mail.test.mjs on Node 23.7 or newer to simulate the transport and check permissions, acknowledgment and deduplication.

## Deployment

Run wrangler dev --local --local-protocol https for local development. Use HTTPS for the secure session cookie. Run wrangler deploy only after local verification. Check the production login, unauthenticated rejection and the /newsroom redirect after updates.
