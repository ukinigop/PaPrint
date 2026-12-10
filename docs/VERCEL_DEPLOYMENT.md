# Deploy PaPrint to Vercel

This repository is configured as one Vercel project: the Expo web export is the frontend, `/api/*` is the Express API, and MongoDB Atlas holds both order data and private PDF files in GridFS. The native iPhone/Android app remains an Expo app and can use the deployed API.

See the [release readiness record](RELEASE_READINESS.md) for the reviewed baseline, verification, remaining access checks and rollback procedure.

## 1. Prepare MongoDB Atlas

Create an Atlas database, a database user with read/write access only to the PaPrint database, and a connection string naming that database, for example `mongodb+srv://USER:PASSWORD@CLUSTER/paprint`. URL-encode special characters in the password. Configure Atlas Network Access to allow the Vercel runtime's outbound connections using your selected network setup. Atlas must be reachable from both the deployment and the computer used for seeding. Never put the connection string in `EXPO_PUBLIC_*` variables or Git.

## 2. Initialize the shop list

For a fresh partner-registration deployment, leave `SEED_SAMPLE_SHOPS` unset or `false`. Owners register shops and an admin approves them; the owner then opens the shop for bookings. Set it to `true` only when sample, unowned shops are intentionally wanted for a demonstration. Existing shops are preserved.

Alternatively, seed from your computer:

Copy `server/.env.example` to `server/.env` and set `MONGODB_URI` to Atlas. Run from the repository root:

```powershell
npm ci --prefix server
npm --prefix server run seed
```

This seeds sample shops if the database has no shops and creates the unique index used to prevent duplicate bookings. Replace sample shops with real partner data when available. Local demo records are not automatically migrated to Atlas.

## 3. Import the repository in Vercel

Import `ukinigop/PaPrint`. Use the repository root (`.`), **not** `mobile` or `server`. Framework preset: **Other**. Node.js: **22.x**. The committed `vercel.json` supplies:

- Install: `npm ci && npm ci --prefix mobile`
- Build: `npm run build`
- Output: `mobile/dist`
- API entry point: `api/index.js`

Do not override these settings with a Next.js preset.

## 4. Add server environment variables

Set the following in Vercel Project Settings → Environment Variables for the desired deployment environment:

| Variable                    | Value                                                          |
| --------------------------- | -------------------------------------------------------------- |
| `MONGODB_URI`               | Atlas connection string with the database name                 |
| `JWT_SECRET`                | A stable, randomly generated secret of at least 32 characters  |
| `ENABLE_LEGACY_SHOP_ACCESS` | Leave unset/false; legacy PIN sessions are disabled by default |
| `SHOP_PIN`                  | Optional; required only when ENABLE_LEGACY_SHOP_ACCESS=true    |
| `SEED_SAMPLE_SHOPS`         | `true` to initialize sample shops on first connection          |
| `CORS_ORIGIN`               | Optional exact web origin if using a separate frontend domain  |
| `GOOGLE_CLIENT_ID`          | Google Cloud OAuth client ID for a Web application             |
| `GOOGLE_CLIENT_SECRET`      | OAuth client secret. Set on the server only                    |
| `GOOGLE_REDIRECT_URI`       | HTTPS site origin followed by `/api/auth/google/callback`      |

Keep `JWT_SECRET` stable across redeployments so existing sessions retain access. Use a separate Atlas database and different credentials for previews if you enable them. No `EXPO_PUBLIC_API_URL` is needed for the hosted website: it automatically uses the same domain for `/api`. No `UPLOAD_DIR`, MongoDB binary, or local demo secret is needed on Vercel.

In Google Cloud, configure the consent screen for external accounts, create a Web application OAuth client, and register the exact `GOOGLE_REDIRECT_URI`. Request only `openid email profile`. Provide PaPrint’s homepage and privacy policy for Google’s production brand setup. The native app uses the same HTTPS callback through its system browser and returns via the registered `paprint` scheme in a development or standalone build. See [Google OAuth setup](https://developers.google.com/identity/openid-connect/openid-connect).

## 5. Prepare accounts and deploy

For a clean replacement of the guest/PIN prototype, select a fresh database name in `MONGODB_URI` on the same Atlas cluster. This leaves the old database available for recovery. Do not put credentials in Git. Preserve `JWT_SECRET`, keep `ENABLE_LEGACY_SHOP_ACCESS` unset/false, and leave sample seeding disabled.

For a new reviewer, sign in with Google and finish the profile. Run the admin promotion command from [pilot setup](PILOT_SETUP.md) against that explicitly selected hosted database, then sign in again. Existing password-based administrators use the shop owner and admin sign-in link. Owners register and submit front and back photos of the same valid ID for approval, then open their approved shop.

## 6. Deploy and verify

Deploy from Vercel after the configured changes have been pushed to GitHub. Check:

1. `https://YOUR-DOMAIN/api/health` returns `{"ok":true}`. The handler validates the environment and connects to Atlas before serving it.
2. Continue with Google as a customer, enter a full name and mobile number, and check that the profile shows the submitted name.
3. In a test environment, upload `samples/sample-print.pdf`, choose print options and a requested pickup time, then submit a print request.
4. Sign in as the assigned shop owner, preview the PDF, and send the quote. Check that the customer can then submit a GCash reference. Verify the reference as the owner before moving the order through Printing and Ready for pickup. Exchange a message in both directions.
5. Confirm pickup from the customer and shop views. Verify immediate completion with two confirmations and automatic completion after 30 minutes with one confirmation. Verify cancellation and rejection on separate requests awaiting quotes.
6. Check Vercel function logs if you get a 503; it indicates missing configuration or an unreachable database.

### Verify automatic cash confirmation

`vercel.json` registers `paprint-cash-confirmations`, a private Vercel Schedule that sweeps expired reports every 15 minutes. It uses the existing database connection configuration. In the project's **Observability → Schedules**, verify that the schedule is active and run it once against a preview database. Preview schedules start inactive. Use a sample cash order to verify the customer report, shop dispute, admin resolution, and an unanswered report after two hours. Confirm a duplicate run leaves the order and statement totals unchanged. See [Vercel Schedules](https://vercel.com/docs/schedules/manage).

The two-hour deadline is enforced by the API regardless of sweep timing. Order and commission screens also finalize expired reports when opened. For idle orders the database update happens on the next scheduled run and uses the original deadline as its effective time. Vercel adds dispatch jitter according to the plan. The long-running Node server also sweeps every minute. If running a separate scheduler, set `CRON_SECRET` to a random value of at least 32 characters and call `GET /api/jobs/finalize-cash` with that bearer secret. The private Vercel Schedule uses its platform trigger and needs no secret.

Shop workspaces display requests during their normal refresh. Validate background phone alerts on a real owner device that enabled phone alerts in a configured native build. Confirm on the device that tapping the alert opens the matching order.

### Verify automatic pickup completion

The first pickup confirmation stores a 30-minute deadline in MongoDB and publishes a delayed job to the `paprint-pickups` Vercel queue. The private `api/pickup-completion.js` consumer closes orders that are due. Check the production queue in Vercel after deploying. The existing scheduled sweep and order views also complete overdue pickups if a job is delayed. An order with zero pickup confirmations stays ready for pickup.

## Connect the phone app to the hosted API

Set `EXPO_PUBLIC_API_URL=https://YOUR-DOMAIN` in `mobile/.env`, restart Expo, and reload the phone app. A rebuilt standalone app must include this value at build time. This makes the backend accessible without keeping your computer's demo server running. Expo Go still needs its development server to load the app; standalone builds use EAS.

## Upload and prototype limits

PaPrint supports up to **five print PDFs per booking, 25 MB each**. The hosted app sends PDFs of 3 MB or more in 2 MiB requests to stay within Vercel’s default 4.5 MB function request limit. MongoDB expires unfinished upload parts after one hour. The API validates and assembles the original PDF before it can be booked, then streams previews and downloads to authorized users. The local demo accepts the same 25 MB limit. ID and shop photos have their own 3 MB limit.

Customers sign in with Google and use persistent sessions. The owner workspace checks account ownership against MongoDB. The legacy staff API is disabled by default and is available for local compatibility testing. Administrators approve or reject partner registrations in the approval dashboard. In-memory rate limiting is best-effort per Vercel instance. Background phone push requires Expo push credentials. [Pilot setup](PILOT_SETUP.md)

References: [Vercel function limits](https://vercel.com/docs/functions/limitations), [MongoDB GridFS](https://www.mongodb.com/docs/drivers/node/current/crud/gridfs/), [Expo web publishing](https://docs.expo.dev/guides/publishing-websites/).
