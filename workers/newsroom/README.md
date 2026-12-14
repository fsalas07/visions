# The Panther Vision newsroom

Deploy this Worker independently of the Pages site. Use Wrangler from this folder. The production D1 database already has schema.sql and photos.sql applied. Do not commit staff data, database snapshots, invitation keys or secrets. Use a separate local database for tests.

## Access

A staff member signs in with their email and a one-time invitation. This is an email identifier and random key, without mailbox verification. Deliver the invitation privately to its intended owner. After the first sign-in the member saves the newly issued personal key. If a key is lost, a higher role can use Staff → Manage → Replace access key. The replacement expires after 48 hours and invalidates existing sessions. Sessions last 12 hours. Keep a second trusted administrator available for recovery.

Administrators manage all other accounts. Advisors manage editors and staff. Editors-in-chief manage levels below them. Managing editors can oversee all stories. Section editors review their desk. Other staff see their own work. Staff names and reporting lines are visible to the team. Only administrators, advisors and editors-in-chief see colleagues' email addresses. Reassign open work and direct reports before deactivation. Use a consistent semester label to filter the archive.

## Publishing and email

An approval enables the publishing handoff for senior staff other than the author. Decap requires separate GitHub credentials. The approved text can be transferred through the new entry URL fragment, which may be retained in browser history. For sensitive copy use the clipboard on a trusted device instead. Check author, date, facts, links, embedded content and image before publishing. Transfer the photo separately. Confirm the final URL back in the newsroom. Private photographs are converted to WebP and kept in D1, one per assignment. Save the original elsewhere.

Microsoft 365 mail stays off until MS_TENANT_ID, MS_CLIENT_ID, MS_CERT_HASH, MS_SIGNING_KEY and MAIL_ENABLED=true are configured in Worker secrets. Use Exchange Online Application RBAC scoped to the Visions mailbox only. MS_SIGNING_KEY is base64 DER PKCS#8. MS_CERT_HASH is the base64url SHA-256 digest of the public DER certificate. Use MS_MAILBOX_ID if the mailbox UPN differs from the sender. Obtain the app ID and confirm scope with college IT before activation. Rotate the registered certificate before expiry. Do not store credential values in this repository.

When enabled, the staff form offers immediate email submission or manual key generation. Never put invitation keys in the database or a URL. Microsoft acceptance does not prove delivery. No old invitations are mailed retroactively. Delivery attempts for assignment and review activity run every 15 minutes, up to 15 messages each. The daily job at 14:15 UTC generates two-day and overdue reminders plus a Monday bulletin. The mail.sent field records the acceptance timestamp, NULL for pending, -1 for claimed or unconfirmed and -2 for stale. Check unconfirmed messages before any retry to avoid duplicates. Disable sending by removing MAIL_ENABLED. Run node mail.test.mjs on Node 23.7 or newer to test without sending real messages.

## Deployment

Run wrangler dev --local --local-protocol https for local development. Use HTTPS for the secure session cookie. Run wrangler deploy only after local verification. Check the production login, unauthenticated rejection and the /newsroom redirect after updates.
