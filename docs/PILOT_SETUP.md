# Local pilot: admins, partner approval and operating controls

This guide covers partner approval and operating controls. Deployment follows the repository's configured Git/Vercel workflow.

See [printing from the owner workspace](OWNER_PRINTING.md) for the web Print file control, page ranges, printer settings and manual verification.

## Create an administrator

1. Run the API and web app using `docs/LOCAL_SETUP.md`.
2. Create a separate **Customer** account for the reviewer, then sign out.
3. Promote that existing account against the database you explicitly choose:

```powershell
npm --prefix server run admin:promote -- --email "reviewer@example.com" --mongo-uri "mongodb://127.0.0.1:27017/paprint"
```

For `npm run demo`, use the **Local demo database for admin promotion** URI printed by the running demo instead. Its port changes when restarted; its saved data remains in the demo database. Keep the demo running while executing the promotion command. Do not substitute an Atlas/production URI when testing locally.

Promotion revokes that account's existing sessions. Sign in again to open **Partner approvals**. Public signup and profile updates cannot grant admin access. Owner accounts, including accounts linked to a shop, cannot be promoted; create a separate customer account. There is no default admin password or automatically created administrator.

## Review a partner

An owner saves business details, uploads separate front and back photos of the same valid owner ID, and submits the registration. The admin dashboard shows both photos privately for review. Previously submitted applications can still be reviewed using their saved documents.

- **Approve partner** records the decision and keeps the shop closed. The owner must open it under **Shop profile → Operating settings**.
- **Reject for correction** requires a reason. The owner sees it in registration, can correct details and replace either ID photo, and can resubmit. The reason stays visible until resubmission; review history is retained.
- Decisions record reviewer, time, and submission version. Duplicate or stale decisions return a conflict; refresh before reviewing again.
- Approved identity details and ID photos are locked. Owners can change hours, contact number, per-page rates, and open/closed status.
- Closing prevents new quotes/bookings, while existing orders can still be downloaded, printed, paid and collected.
- **Delete shop** is available from the registration details, including Draft. Confirm to remove the shop from discovery and stop new bookings. PaPrint retains the owner account, existing orders, and stored registration records.

The admin dashboard uses normal account login and checks the current database role on every protected admin request. Customers, owners, guest sessions and PIN sessions cannot use admin routes. Private storage locations are never returned.

Approved owners can add up to five JPG, PNG, or WebP photos under **Shop profile**, each up to 3 MB. The first photo appears on the customer card. All photos appear in Shop details. **Preview customer card** uses the same card layout as the customer app. Owner ID photos have separate private access for the shop owner and PaPrint reviewers.

## Booking and payment behavior

PDFs are saved and shown in the customer's selected order. Page ranges count continuously across that order: with two two-page PDFs, `2-3` means the last page of the first PDF and the first page of the second. Staff still apply settings when printing; PaPrint does not control a printer.

The app sends its reviewed total as `expectedAmount`. If the server calculates a different price, it returns HTTP 409 with `code: PRICE_CHANGED`, `amount`, and `pages`. The app shows the new total and requires another confirmation. Retried successful bookings keep the original order and total. Historical orders are not repriced or reordered. Older API clients can omit `expectedAmount` and retain their existing behavior.

Payment remains cash on pickup. Both owner and optional PIN workflows require Ready for pickup → payment confirmation → Collected. GCash is not offered in checkout; customers pay in cash at the shop when collecting their prints.

Unpaid Preparing orders can now be cancelled by their customer or rejected by their approved shop with a reason. These terminal outcomes show no payment due and remain in History. See [order outcomes](ORDER_OUTCOMES.md) for confirmation screens, endpoint details and race handling.

## Track partner commissions

1. Agree on the commission rate, remittance schedule, and refund and dispute process with the shop. Open **Administration → Commissions → View statement** for the approved partner and save its rate. The rate starts unset and applies to bookings created after it is saved.
2. Book a paid pickup through that shop. Finalizing the cash payment places the sale and its commission in the payment month in Philippine time. The commission uses the price and rate saved at booking, rounded to the nearest centavo per order. The summary includes only pickup payments with a recorded payment date.
3. Select a statement month and enter the agreed due date. Owners can see the same statement under **Shop workspace → Commissions**. Walk-in sales and unpaid orders are outside the commission total. On the current statement, admins can review orders still unpaid three days after they were marked ready.
4. After receiving a remittance, record the amount and transfer or receipt reference. For a refund or a mistaken entry, use a credit or debit and record the reason and reference. Entries post in the month they are recorded. Any remaining balance carries forward, and an extra payment creates a credit balance.

Reconcile actual transfers before recording a remittance. The monthly statement shows the balance and due date for its selected period. Use the current month to see what remains outstanding today.

### Customer-reported cash pickups

- The customer can report that they collected the prints and paid the booked total from any active cash order. The shop sees the report in **Orders**, and PaPrint sends a phone alert to registered owner devices. The report shows the deadline in Philippine time.
- The shop has two hours from the report to confirm the cash or dispute it with a reason. Confirmation completes the order and records payment immediately. At the deadline an undisputed report becomes a collected, paid order. The order records whether the shop, PaPrint, or the automatic process confirmed it.
- A dispute stays unpaid until resolved in **Administration → Cash disputes**. An admin records a reason and can confirm payment or dismiss the report. Dismissal returns the order to normal fulfillment at its prior stage. A pending or disputed report pauses cancellation, rejection, and changes to the print stage.
- Commission uses the original booking price and locked rate. The payment enters the statement once at the shop confirmation time, automatic deadline, or admin confirmation time. Shop-only cash confirmation remains available through the usual Ready for pickup controls.

## Optional legacy-PIN testing

Shared-PIN access is **disabled by default**, including previously issued PIN tokens. For an explicit local legacy test only, set these before starting the API:

```powershell
$env:ENABLE_LEGACY_SHOP_ACCESS = "true"
$env:SHOP_PIN = "your-local-test-pin"
npm run demo
```

Legacy sessions require an approved shop. `POST /api/orders/:id/payment` confirms a ready order's pickup payment for the PIN session's own shop. Owner accounts use their existing workspace payment endpoint. Remove the setting and restart to disable all PIN sessions again. Normal owner login needs no shared PIN.

## Added API routes

| Method and route                                 | Access and purpose                                           |
| ------------------------------------------------ | ------------------------------------------------------------ |
| `GET /api/admin/shops?status=submitted`          | Admin list; also accepts approved/rejected/draft             |
| `GET /api/admin/shops/:id`                       | Admin registration details and review history                |
| `DELETE /api/admin/shops/:id`                    | Admin; remove a shop from listings and close new bookings    |
| `GET /api/admin/shops/:id/documents/:documentId` | Admin-only private registration PDF                          |
| `GET /api/admin/shops/:id/owner-id/:side/:photoId` | Admin-only ID image                                          |
| `POST /api/workspace/owner-id/:side`             | Upload or replace the front or back ID photo on a draft or rejected registration |
| `POST /api/workspace/photos`                     | Add a public gallery photo to the signed-in owner's approved shop |
| `DELETE /api/workspace/photos/:photoId`          | Remove a gallery photo from the signed-in owner's approved shop |
| `POST /api/admin/shops/:id/decision`             | Admin; decision approved/rejected, reason, submissionVersion |
| `PATCH /api/workspace/operations`                | Approved owner; hours, contact, monoRate, colorRate, open    |
| `DELETE /api/workspace/documents/:documentId`    | Own draft/rejected registration only                         |
| `POST /api/orders/:id/payment`                   | Enabled legacy session; ready pickup payment for own shop    |

## Verification

Approval-dashboard check (22 October 2026): Submitted, Approved and Rejected tabs switch correctly. The selected status is retained in the page URL when opening a registration and refreshing. Switching tabs clears the previous registration selection. Verified with disposable local registrations; TypeScript, lint and web export pass.

Run `npm test`, `npm run typecheck`, `npm --prefix mobile run lint`, and `npm --prefix mobile run build:web`.

Tests create an isolated temporary MongoDB and never use the demo database. On a restricted Windows runner, WiredTiger can fail with `MoveFileExW: Access is denied` in the sandbox's temporary directory; loopback may also fail with `EACCES`. Run the tests in a normal local terminal with filesystem/loopback access instead of changing database permissions or deleting demo data.

Manual acceptance: register a partner, reject it with a reason, replace a document, resubmit, approve, open the shop, book, start printing, mark done, confirm payment and collect. Verify a changed checkout price requires confirmation again and closing a shop still permits existing-order fulfillment. Physical printing and phone push delivery require separate device checks.
