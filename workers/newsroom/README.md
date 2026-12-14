# The Panther Vision newsroom

Deploy this Worker independently of the Pages site. Use Wrangler from this folder. The production D1 database already has schema.sql and photos.sql applied. Do not commit staff data, database snapshots, invitation keys or secrets. Use a separate local database for tests.

## Access

A staff member signs in with their email and a one-time invitation. This is an email identifier and random key, without mailbox verification. Deliver the invitation privately to its intended owner. After the first sign-in the member saves the newly issued personal key. If a key is lost, a higher role can use Staff → Manage → Replace access key. The replacement expires after 48 hours and invalidates existing sessions. Sessions last 12 hours. Keep a second trusted administrator available for recovery.

Administrators manage all other accounts. Advisors manage editors and staff. Editors-in-chief manage levels below them. Managing editors can oversee all stories. Section editors review their desk. Other staff see their own work. Staff names and reporting lines are visible to the team. Only administrators, advisors and editors-in-chief see colleagues' email addresses. Reassign open work and direct reports before deactivation. Use a consistent semester label to filter the archive.

## Publishing and email

An approval enables the publishing handoff for senior staff other than the author. Decap requires separate GitHub credentials. The approved text can be transferred through the new entry URL fragment, which may be retained in browser history. For sensitive copy use the clipboard on a trusted device instead. Check author, date, facts, links, embedded content and image before publishing. Transfer the photo separately. Confirm the final URL back in the newsroom. Private photographs are converted to WebP and kept in D1, one per assignment. Save the original elsewhere.

Automatic email stays off until an authorized operator configures a verified sender and the secrets MAIL_FROM and RESEND_API_KEY with wrangler secret put. When enabled, email runs in a daily batch at 14:15 UTC, up to 30 messages per run. The queue includes assignments, review activity, deadline and overdue notices and a Monday reminder. Invitation keys are always shared manually. Review sender limits and obtain approval before enabling delivery.

## Deployment

Run wrangler dev --local --local-protocol https for local development. Use HTTPS for the secure session cookie. Run wrangler deploy only after local verification. Check the production login, unauthenticated rejection and the /newsroom redirect after updates.
