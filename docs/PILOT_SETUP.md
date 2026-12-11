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

An owner enters the GCash business name and mobile number, uploads the shop's GCash merchant QR and both sides of one valid owner ID, and submits the registration. The admin dashboard shows the payment details and ID photos privately for review.

- **Approve partner** records the decision and keeps the shop closed. The owner can open it from **Orders** or **Shop profile**.
- **Reject for correction** requires a reason. The owner sees it in registration, can correct details and replace either ID photo, and can resubmit. The reason stays visible until resubmission; review history is retained.
- Decisions record reviewer, time, and submission version. Duplicate or stale decisions return a conflict; refresh before reviewing again.
- Approved owners can submit changes to their shop name, representative, email, contact number, hours, and estimated rates under **Shop profile → Edit shop details**. Admins review these under **Shop detail changes** and can edit details directly from the shop registration. Storefront location requests appear under **Location changes**. Booking status takes effect immediately.
- Closing prevents new quotes/bookings, while existing orders can still be downloaded, printed, paid and collected.
- **Delete shop** is available from the registration details, including Draft. Confirm to remove the shop from discovery and stop new bookings. PaPrint retains the owner account, existing orders, and stored registration records.

The admin dashboard uses normal account login and checks the current database role on every protected admin request. Customers, owners, guest sessions and PIN sessions cannot use admin routes. Private storage locations are never returned.

Approved owners and admins can add or remove up to five JPG, PNG, or WebP gallery photos and choose the cover. Each photo can be up to 3 MB. Changes take effect immediately. The cover appears on the customer card and all photos appear in Shop details. Owner ID photos have separate private access for the shop owner and PaPrint reviewers.

## Booking and payment behavior

PDFs are saved and shown in the customer's selected order. Page ranges count continuously across that order: with two two-page PDFs, `2-3` means the last page of the first PDF and the first page of the second. Staff still apply settings when printing; PaPrint does not control a printer.

The app sends its reviewed total as `expectedAmount`. If the server calculates a different price, it returns HTTP 409 with `code: PRICE_CHANGED`, `amount`, and `pages`. The app shows the new total and requires another confirmation. Retried successful bookings keep the original order and total. Historical orders are not repriced or reordered. Older API clients can omit `expectedAmount` and retain their existing behavior.

### GCash pilot checklist

1. Applicants enter the shop's GCash business name and mobile number in **Business details** and upload its QR under **ID & GCash QR**. Approved shops manage GCash under **Shop profile → GCash payments**. Turning off GCash pauses new bookings and lets the owner update the account and QR. Each existing order keeps its original payment details.
2. The customer pays the exact total using the shop's QR or mobile number and submits the 13-digit reference from their GCash history.
3. In **Shop workspace → Orders → Payments**, match the reference and amount against the shop's successful GCash transactions. Confirm the payment to record the sale and enable printing. Review each reference once per shop.
4. When a payment cannot be matched, report the issue. In **Administration → GCash payments**, an admin can review submitted references, confirm a match, or dismiss the report so the customer can correct the reference. Printing remains unavailable while payment is unresolved.

Legacy cash orders follow Ready for pickup → payment confirmation → Collected. GCash payments go directly to the shop. Verify transfers manually and reconcile the agreed commission against the PaPrint statement.

Unpaid Preparing orders can now be cancelled by their customer or rejected by their approved shop with a reason. These terminal outcomes show no payment due and remain in History. See [order outcomes](ORDER_OUTCOMES.md) for confirmation screens, endpoint details and race handling.

## Track partner commissions

**Administration → Commissions** shows each shop's confirmed PaPrint revenue for the selected month and its final revenue after PaPrint's fixed 5% share. Owners see the same two totals for their own shop. Payments count in the month they are confirmed in Philippine time. PaPrint rounds its share to the nearest centavo per order. Shops and PaPrint settle the share separately.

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
