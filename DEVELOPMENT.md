# Development Guide

This guide covers development of CK Party Night Tickets, the Quasar/Vue ticketing application in this repository. See [README.md](README.md) for the product overview and [functions/README.md](functions/README.md) for backend details.

## Prerequisites

- **Node.js 22** to match the Cloud Functions runtime, Docker image, and CI. The frontend also accepts Node.js 24, but the functions package declares Node.js 22.
- **Yarn Classic 1.x**. Both the repository root and `functions/` have their own `package.json` and `yarn.lock`.
- **Firebase CLI** for emulator tests and backend deployment.
- **Java 21** for the Firestore emulator, matching CI.
- **redis-server** for the stock gate's emulator tests (`apt install redis-server`, `brew install redis`); they run it themselves behind a local stand-in for Upstash's REST API.
- **Docker and Docker Compose** if using the container-based frontend workflow.
- Access to a suitable Firebase project for browser testing and staff administration.

Check the tools needed for your workflow:

```bash
node --version
yarn --version
firebase --version
java -version
```

## Local setup

Run commands from the repository root unless a section states otherwise.

### Native frontend development

Install both dependency sets using the committed lockfiles:

```bash
yarn install --frozen-lockfile
yarn --cwd functions install --frozen-lockfile
```

Start the Quasar development server:

```bash
yarn dev
```

Open the URL printed by Quasar, normally `http://localhost:9000`. Source changes hot-reload. Stop the server with `Ctrl+C`.

### Docker frontend development

```bash
docker compose up --build
```

Open `http://localhost:9000`. Compose mounts the repository at `/app` and keeps the container's Linux frontend dependencies in a separate volume. After changing frontend dependencies, recreate that volume:

```bash
docker compose up --build -V
```

The image installs the root dependencies and runs the frontend dev server. Backend tests still need the `functions/` dependencies; emulator tests also need Firebase CLI and Java in the environment running them.

### Firebase connection

The frontend initializes Firebase in [src/boot/firebase.js](src/boot/firebase.js) and calls functions in `asia-east1`. It currently points to `cksc-ticket`. **Running the frontend locally still uses that project's live Firebase services.** There are no frontend emulator connection calls in the current boot file.

For isolated browser testing, configure a development Firebase project in `src/boot/firebase.js`, set the CLI project in `.firebaserc`, and configure its Google sign-in, rules, functions, and test data. Changing `.firebaserc` alone does not change the browser's Firebase project.

Email and QR destinations use the hardcoded `SITE_URL`, independently of the Firebase project. To test those links against a development frontend, update it in both `src/config/app.js` and `functions/lib/constants.js`.

The production functions only accept Turnstile tokens solved on `tickets.cksc.tw` (`TURNSTILE_HOSTNAMES`), so with `ENFORCE_TURNSTILE=true` orders and survey answers cannot be sent from `quasar dev` against the live project.

## Finding the right code

| Area | Location and responsibility |
| --- | --- |
| Screens and navigation | `src/pages/`, `src/layouts/MainLayout.vue`, `src/router/routes.js`, `src/router/index.js` |
| Reusable UI | `src/components/` |
| Shared frontend state | `src/stores/auth.js`, `src/stores/shop.js`, `src/stores/toast.js` |
| Firebase access helpers | `src/services/`: orders, ticket types, shop settings, published content, sales archives / purges, and survey responses |
| Shared screen behavior | `src/composables/`, including admin order handling, the order purge, the sales report and reactive time |
| Sales report | `src/pages/AnalyticsPage.vue`, `src/components/analytics/` (SVG charts use attributes, not CSS, so the PDF export keeps them), `src/utils/salesAnalytics.js` (pure report), `src/utils/salesImport.js` (Excel import) |
| Styling | `src/css/app.scss` for global styles; page styles in `src/css/` imported by the corresponding Vue files |
| Site values and form options | `src/config/app.js`, `src/data/` |
| Frontend utilities | `src/utils/`: Taiwan dates, QR codes, PDFs, analytics, redirects, text, and debounce |
| Static frontend assets | `public/` (no `404.html`: Cloudflare Pages then serves `index.html` for every path) |
| Backend entry point | `functions/index.js`, which re-exports functions implemented in `functions/lib/` |
| Backend emails and images | `functions/templates/` and `functions/templates/assets/` |
| Database access and indexes | `firestore.rules`, `firestore.indexes.json` |
| Build and deployment configuration | `quasar.config.js`, `firebase.json`, `.github/workflows/deploy.yml` |

The frontend uses Vue single-file components with the Composition API and `<script setup>`, Pinia stores, and JavaScript ES modules. Follow neighboring files' conventions. Keep reusable Firebase operations in services and reusable logic in composables or utilities. Backend modules use explicit `.js` import extensions.

The root `format` script invokes Prettier across the repository. Prettier is not declared in the current package manifests, so that command requires it to be available separately. If formatting, scope changes to the files you intend to edit.

## Application and data flow

### Sign-in and roles

Buyers and staff sign in with Google on `/login`. [src/stores/auth.js](src/stores/auth.js) loads the Firebase account and its optional `users/{uid}` staff profile. Ordinary buyers do not need a `users` document.

| Role | Main capabilities |
| --- | --- |
| Signed-in buyer | Purchase with a verified account email and read their own orders |
| `manager` | Open individual orders, mark delivery/check-in, access staff survey views, and prepare/send notifications |
| `admin` | Manager capabilities plus list all orders, change payment status, delete unpaid orders, and resend confirmation emails |
| `super_admin` (舞會總副召) | Admin capabilities plus manage ticket types, shop opening, staff accounts, stories, and lineup; read 銷售報表 (`/super_admin/analytics`), import earlier years and purge every order; cancel orders, alone, ticked together or 逾期 after their notices, and mark their refunds (`/admin/cancel`); correct the details a buyer typed at checkout on the order's page (編輯購票資訊, `updateOrderDetails`); keep the 公關票 officers and their quotas, send 公關票 outside any quota, and make sign-up links whose sign-ups they approve, reject and send (`/super_admin/guests`). Cannot grant the `developer` role, or change or delete a developer's account or invite |
| `developer` (開發者) | Everything `super_admin` can do, plus invite other developers and change or delete developers' accounts and invites |
| Seller (on `sellers/{email}`) | Not a staff role: register tickets to sell on `/sell` (學弟登記賣票). Super admins keep the list on `/admin/sellers`; admins see registrations there and record pickup and payment |
| `admin` and above, on the street | 路宣登記 on `/admin/street`: register tickets sold for cash and handed over as paper tickets (no buyer details, no email). Super admins open it, choose its ticket type and see every sale and each admin's cash on `/super_admin/street` |
| `admin` and above, 報帳 | Claim back what they spent on `/admin/reimburse` (name, whole NT$ amount and invoice photos or PDFs, optional note), see their own claims and withdraw pending ones. Super admins approve, pay out, reject or delete any claim and see the party's profit on `/super_admin/reimbursements` |
| Officer (on `officers/{email}`) | Not a staff role: give out 公關票 on `/officer` within the quota super admins set, by name and email or as one-time invite links |
| Guest (any signed-in account) | Not a staff role: claim a 公關票 invite link on `/invite/:id`, or sign up on a sign-up link on `/join/:id` (changeable until reviewed); the ticket goes to their account email |

Route guards control navigation. Firestore rules and backend role checks enforce data access. When changing permissions, keep [src/router/index.js](src/router/index.js), [src/data/roles.js](src/data/roles.js), [firestore.rules](firestore.rules), and [functions/lib/common.js](functions/lib/common.js) aligned.

For a new development project, bootstrap the first developer by adding `users/{uid}` with `role: "developer"` in the Firebase console, using the account's Authentication UID. Start from a developer, not a super admin: super admins cannot grant the developer role, so developers could then only be added in the console. That account can invite staff on `/admin/account`, or from the terminal with `yarn staff` (see the README's Staff Accounts; against the emulator, set `FIRESTORE_EMULATOR_HOST` and say which developer you are with `--as <email>`). Invitations live at `pendingUsers/{lowercase-email}`; the invitee's first sign-in creates their staff document and consumes the invitation in one batch, and that is the only way a client can create a staff document. Nobody may change their own role or delete their own account, so a developer is only ever removed by another developer who stays, and the last developer can never be removed.

### Checkout

1. `ProductPage.vue` loads ticket settings and collects buyer details and consent.
2. `src/services/orderService.js` persists the payload and `requestId` per account before calling `createOrder`. Automatic retries, manual retries and reloads reuse it until success or an authoritative rejection.
3. `functions/lib/orders.js` takes the UID and verified email from authentication, validates the shop opening and ticket configuration, and reserves stock and buyer allowance in a Firestore transaction.
4. The function saves the order and returns `{ id }`. A repeated request with the same ID returns the already-created order.
5. The order-created trigger enqueues a deterministic confirmation job. The shared scheduled worker records SES acceptance or a failed/uncertain outcome. The email's QR code opens `/admin/orders/{id}?c={ticketCode}`; staff scan it with the phone's camera app or with `/admin/scan`, which reads it in the page (BarcodeDetector, or jsQR where that is missing) and opens the same URL.

Keep price, eligibility, sale windows, stock limits, and purchase limits authoritative on the server. Changes to validation belong in [functions/lib/orderValidation.js](functions/lib/orderValidation.js) and its tests, with matching frontend feedback where needed. Preserve the same request ID when retrying an uncertain checkout result.

Campus-only tickets require both the school `建國中學` and an account at `@gl.ck.tp.edu.tw`. A ticket type's optional `studentOnlyUntil` (學生優先購買至) lets only school accounts (domain `edu.tw` or ending in `.edu.tw`) buy it before that time, then everyone. Other accounts may buy it before that time by signing the 學生身分切結書 (`studentDeclared: true`); such orders count as 學生 and show 學生（切結） to staff. School accounts buying such a type must send `studentConfirmed: true` (the buyer ticks 「我確認我是在學學生…」), before and after that time. `createOrder` marks every order `buyerType: 'student' | 'public'` from the account email (staff only: the check-in desk, the admin list and the Excel export; never the buyer) and the items of such types `checkId`, so the check-in desk asks 學生 buyers for a student ID before they are collected. Teachers and university students have school accounts too; the check at pickup is what holds. Deploy the functions before setting this field: an older `createOrder` ignores it. Per-person ticket allowance is counted by account email. Every checkout also sends the buyer's birthday (`customerBirthday`, 民國 `yyy/mm/dd`; `src/utils/birthday.js` and `cleanBirthday` in `orderValidation.js` read it alike): the same name and birthday buys a type with one account only (一人一帳號, `checkPersonAccounts`), so another account is refused that type and the types that exclude it. The order keeps `customerBirthday` and `personKey`; staff see the birthday on the order, at the pickup desk and in the Excel export. Deploy the site before the functions: a page loaded before it has no birthday field, and the new `createOrder` refuses an order without one. A type ticked 領票須查驗身分證或健保卡 (`requireIdCard`) adds a 身分證／健保卡 row to the pickup checklist (`src/utils/pickupChecks.js`): staff compare the card with the order's name and birthday and press 已核對證件, which `updateOrderDelivery` requires (`requiresIdCard` in `functions/lib/studentCards.js` and `src/utils/buyerIdentity.js`, kept alike). The desk camera (`StudentCardScanner.vue` with `idCard`) looks for that order's name and birthday on the card with Tesseract's `chi_tra` model (`src/utils/idCardOcr.js`): a line with the birthday's three numbers ticks the row, as `idCardRead` `birthday` or `name_birthday` (`name` for orders without a birthday), recorded as `idCardVerification: scanned_…`. It reads the card the student card reader flattened, or the middle of the frame, either way up, a different one each frame until one reads; the read starts as soon as the card is flattened, alongside the student card's number (or instead of it when the order waits for no student card), in two workers. Each frame it first reads the lines the desk needs, cut out of the card where both cards print them (`cardStrips`, by `CARD_PRINT`: the name and the two lines under it, the birthday among them) and read one line at a time, both ways up until the way is known; the whole card is read as well only when those lines do not have the birthday. The model cannot read every letter of a name (睿, 宥 and 蓁 are always misread, 喆 and 堃 it does not know): `lineHasName` takes any one letter in such a letter's place when two other letters of the name are read, by the `READABLE_LETTERS` of `src/utils/ocrLetters.js`, measured with `scripts/measure-ocr-letters.mjs` (run it again if `tesseract.js` or its `chi_tra` data changes); a name with fewer than two readable letters is compared by eye, and the scanner says so, and the reader is loaded as soon as a ticket type has `requireIdCard`. With no order shown the scanner emits each frame's dates and text (`id-card-found`); `PickupStation.vue` asks `findStudentOrders` for the orders of those birthdays once, and opens the one whose name the frames have. Buyer order-list queries must filter on `userId`; Firestore rejects queries that could return another buyer's orders.

### Key Firestore records

| Record | Purpose |
| --- | --- |
| `settings/ticketTypes` | Ticket prices, stock, sale windows, eligibility, and purchase limits; shared by frontend and backend |
| `settings/shop` | Public `openAt` timestamp, written by super admins |
| `settings/scalperStats` | 黃牛列表 on `/scalpers`: public `tickets`, `confirmed` and `invalid`, the count of 抓到的黃牛票 on `/super_admin/scalpers` (`caughtTickets`, copied in `functions/lib/scalperStats.js` and checked alike by the consistency test), and `updatedAt`, when a number last changed. Written only by `updateScalperStats` (a record changed where it counts) and `refreshScalperStats` (every 15 minutes, for the orders' own changes) |
| `settings/serialRanges` | 票號清點 on `/super_admin/serialstock`: the paper tickets' number ranges as typed (`text`, one range a line, read by `src/utils/serialStock.js`), signed `updatedAt` / `updatedByUid`. Super admins only, read and write; until one is saved the page starts from `DEFAULT_RANGES_TEXT` in `src/services/serialRangeService.js` |
| `orders/{id}` | Buyer ownership, purchased items, payment/delivery state, ticket code, and email status |
| `orders/{id}/history/{eventId}` | Function-only append-only staff action history; staff may read it |
| `users/{uid}`, `pendingUsers/{email}` | Active staff profiles and invitations |
| `partyStories`, `partyLineup` | Scheduled public content |
| `surveyResponses` | Public survey submissions, written only by `submitSurvey` after its Turnstile check |
| `ticketSales/{typeId}/shards/{shardId}` | Backend stock counters, with caps on the parent ticket-sales document |
| `settings/sellerProgram` | Public seller program settings: `enabled`, the ticket type sellers take from (`ticketTypeId`, the 二售 type) and the shared `goal`; written by super admins |
| `sellers/{email}`, `sellerRegistrations/{id}`, `sellerStats/summary` | Seller list (super admins), registrations created by `registerSellerTickets` (admins flip `delivered` / `paid` or delete; deleting returns the tickets to stock), and the shared registered total |
| `officers/{email}` | 公關票 officers: `name` and `quota` written by super admins; `used` (tickets sent plus those held by open invite links) only by the functions, and a quota cannot go below it |
| `officerInvites/{id}` | 公關票 invite links, written only by the functions; the random id is the secret in the link. `status` `open` or `claimed` (with `orderId`, `claimedByUid`); revoking an open one deletes it and gives its tickets back. A super admin's link has `council: true`, no officer and takes no quota |
| `settings/streetSale` | Public 路宣登記 settings: `enabled` and the ticket type sold (`ticketTypeId`); written by super admins. The sales are orders with `streetSale: true`, school `路宣` and `promoterEmail` / `promoterName`, created only by `registerStreetSale` |
| `reimbursements/{id}`, `reimbursementFolders/{year}` | 報帳 claims, created only by `submitReimbursement` after it uploads the invoices to the council's Google Drive: `name`, `amount` (whole NT$), `note`, `category` (科目, from `REIMBURSEMENT_CATEGORIES` in `src/data/reimbursements.js`; super admins may change it alone), `year` (the party's, from `EVENT_DATE`), `status` (`pending`, `approved`, `paid`, `rejected`), the submitter and `invoices` (Drive file id, name, type, size, link). Admins read their own (lists must filter on `submitterUid`) and withdraw them while pending; only super admins change the status, which adds `reviewedAt` / `reviewedByUid` / `reviewedByName`. Deleting a claim trashes its invoices. Approved and paid claims are the expenses in the profit (`src/utils/reimbursements.js`) and in the 收支表 laid out like the council's 總預算表 (`src/utils/partyStatement.js`; Excel by `src/utils/statementExcel.js`, PDF by `src/utils/pdf.js`). The year's Drive folder id is function-only |
| `officerInviteNotes/{id}` | A link's optional note (what it is for), written only by `createOfficerInvite`; kept apart from the link and the order, which the guest reads, so only its officer and super admins see it |
| `guestTicketNotes/{id}` | 公關票備忘 on `/super_admin/guests`: tickets set aside by hand, `label` (who for, up to 50 characters), `quantity` (1–500) and `serialText` (their 票號 as typed, up to 200 characters, `''` when not given), with `createdAt` and signed `updatedAt` / `updatedByUid`. A record only: it sends nothing, takes no stock or quota, and its 票號 are on no order, so 入場驗票 does not find them. Super admins read and write them from the page |
| `guestSignupLinks/{id}` | 公關票登記連結, created only by `createGuestSignupLink`: `title` (shown to whoever signs up), `quantity` (tickets per person), `open`. The random id is the secret in the link, so any signed-in account holding it reads it; super admins list them and change only `open`. An imported list (匯入表單回覆 on `/super_admin/guests`, made by `importGuestSignups`) has `source: 'import'`, stays closed and takes no sign-ups |
| `guestSignupLinks/{id}/signups/{uid}` | One account's sign-up on a link: `name`, `email` (the account's), `note`, `status` (`pending`, `approved`, `rejected`, `sent`), `updatedAt` (when the guest last wrote it). Created and changed while pending only by `submitGuestSignup`; super admins list a link's sign-ups (one link at a time, never as a collection group), move them between pending, approved and rejected (with `reviewedAt` / `reviewedByUid` and `reviewedUpdatedAt`, which must equal the `updatedAt` they saw, so a sign-up changed since is refused) and delete rejected ones; only `sendGuestSignupTicket` marks it `sent` (with `orderId`) as it creates the order. If an admin deletes that order, `reopenGuestSignup` puts the sign-up back to pending with `deletedOrderId` (a purge leaves it sent). The guest reads their own by its path. An imported list's sign-ups are a form's replies, keyed by email (`form-…`) with `imported: true`, `phone`, `cohort` (屆數), `attending` and `respondedAt` and no uid, with `form` keeping what the sheet said, written only by `importGuestSignups` and `updateImportedSignup` (a super admin's correction of name, email, phone, 屆數 or note, which later imports keep) (`src/utils/guestImport.js` reads the Excel in the browser); their tickets go to the form's email with no account owning the order (`userId` null, `signupId` the sign-up) |
| `buyerPurchases`, `personPurchases`, `orderRequests`, `rateLimits`, `stockReleases`, `notificationJobs`, `mailQueue`, `mailQueueControl`, `invitationRequests`, `officerReleases`, `streetSaleRequests` | Backend-only allowance, one-account-per-person (name and birthday), recovery, rate-limit, stock-release, campaign, mail-worker, 公關票 retry, quota-release and 路宣 retry bookkeeping |
| `salesArchives/{year}`, `.../rows/{n}`, `.../archivedOrders/{id}` | A past sale: summary with `openDate` / `closeDate`, sale rows without buyers' details (what the report compares), and the purged orders themselves. Written only by `purgeOrders` / `importSalesArchive`; super admins read them |
| `ticketEntries/{stack#number}` | 入場驗票 on `/admin/entry` (`functions/lib/ticketEntries.js`): one per paper ticket let in, keyed by its stack and its number without leading zeros (`stack` is `_` for a number on no order): `serial`, `orderId`, `customerName`, `unregistered`, `active`, `enteredAt` / `enteredByUid` / `enteredByName`, `undoneAt` / `undoneBy…`, `updatedAt`; its `events` subcollection records each enter and undo, and the order's `history` gets `action: 'entry'`. Written only by `markTicketEntry` / `undoTicketEntry`; managers and above read them. `lookupTicketEntry` finds a number on `orders` and `cancelledOrders` by `serialKeys` (as typed: 0620 or 620) and reads the 疑似黃牛 and 確認黃牛 `scalperReports`. `ticketEntryIndex` gives managers and above the page's own copy: every order with `serialKeys` (cancelled ones too) as `{ id, cancelled, invalid, order, tickets }` with only what the page shows of an order, those `scalperReports`, the order ids they name that are gone, and `settings/serialRanges`' text; `createEntryIndex` (`src/utils/ticketEntries.js`) looks numbers up in it with the same rules (`functions/test/unit/consistency.test.js` and the emulator test hold the two together) and tells the camera which numbers are a ticket or were printed, so a number that is neither takes a frame more. Deploy the functions before the site: without `ticketEntryIndex` the page says 票號名單下載失敗 and asks `lookupTicketEntry` for each ticket as before |
| `scalperReports/{id}` | 黃牛紀錄 on `/super_admin/scalpers`: super admins' and developers' notes on suspected resold orders and paper ticket numbers (`orderId`, `serials`, a copy of the buyer's `customerName` / `customerEmail`, `source`, `note`, `status` `suspected` / `confirmed` / `cleared`, signed `created…` / `updated…`, and up to 10 `photos`). Written by the page itself, except the screenshots: `addScalperReportPhotos` puts them in the council's Google Drive (folder `CK Party Night 黃牛紀錄 {year}`, `scalperReportFolders`) and adds them, and a record started from a tip (記入黃牛紀錄) gets copies of the tip's screenshots; the page may only take some off, and `trashScalperReportPhotos` moves those taken off, or all of a deleted record's, to the Drive's trash. Nobody else reads them, and they never change an order. Looking up a ticket number asks `orders.serialKeys` on every ticket type's stack and 二售票 (`src/services/scalperService.js`) |
| `watermarkTokens/{code}`, `watermarkEvents/{id}` | 截圖浮水印 ([docs/screen-watermark.md](docs/screen-watermark.md)): each browser tab's code with its account, registered by the browser itself (create only, for the signed-in account), and the times a page's watermark was taken off or hidden. Only super admins read them, on `/super_admin/trace` |
| `orderPurges/{purgeId}`, `systemLogs/{id}` | A purge run's progress (followed live by `/admin`) and the audit log of purges and imports; function-written, super-admin readable |
| `mcpAccess/{uid}` | MCP 唯讀連線 (`functions/lib/mcp`, [functions/README.md](functions/README.md#mcp-唯讀連線-ai-tools)): `revokedBefore` (set to the write's own time) and `revokedByUid`. The account's AI-tool grants approved before then stop working. Any super admin or developer writes it, for any account, on `/super_admin/mcp`; the `mcp` function reads it on every request |

Create orders through `createOrder` (or, for 公關票, the callables in `guests.js`); clients cannot create or update them directly. A 公關票 is an NT$0, already-paid order with `complimentary: true`, school `公關票`, an id starting `PR` and the officer who gave it out (`officerEmail`, `officerName`; null when a super admin sent it); it takes no stock, deleting it gives its tickets back to that officer's quota and is left out of payment notices, and its email is an invitation instead of the purchase confirmation. Staff collection and payment use the expected-state callables in `orderActions.js`, with trusted attribution and atomic audit writes. Order deletion triggers stock and allowance release and invalidates shard caps. Client writes to backend bookkeeping collections are denied.

清除所有訂單 deletes through `purgeOrders` only: it deletes exactly the orders in the browser's Excel backup, archives every one before deleting any, then deletes each with its archived copy and stock release in one transaction (its `stockReleases` marker stops `releaseOrderStock` from releasing twice). An interrupted run resumes with the same `purgeId`.

刪除所有測試票訂單 (`/admin`, super admins) goes through `deleteTestOrders`: a dry run counts the orders whose every ticket is a type that is a 測試票 (`admins_only`) now, then the confirmed call deletes them, paid, collected and cancelled ones included, each with its stock release in one transaction like a purge but without archiving. Orders that also hold other tickets are left alone.

`/super_admin/analytics` listens to every order (one read per order when it opens). Keep the admin order list on bounded pages.

Admin reads use bounded live pages and filter-specific server aggregates. Name/email/phone search applies to the visible page; exact order ID lookup covers any order. Full Excel export explicitly paginates the selected filters and loads ExcelJS only when requested. Order value and collected payment are distinct in both UI and export.

In ticket configuration, `unlimitedStock` controls total stock, while `unlimited` controls the per-person allowance. Keep those flags distinct when changing the management form or validation. A type with missing or zero stock sells nothing unless `unlimitedStock` is true.

Published stories require `enabled == true` and a `publishAt` timestamp at or before the query time. Published lineup queries also filter on `publishAt`. Use [src/services/contentService.js](src/services/contentService.js) so public queries match the rules. Legacy string publication dates need migration through the content administration flow.

Settings and published content are public data. Follow the existing use of `updatedByUid` rather than placing staff names or email addresses in those documents.

### Dates, shop opening, and shared values

Admin date inputs mean Taiwan time (`Asia/Taipei`, UTC+08:00), regardless of the developer's or user's device timezone. Use [src/utils/datetime.js](src/utils/datetime.js) and [functions/lib/time.js](functions/lib/time.js) for parsing and formatting. Shop opening and publication dates use Firestore timestamps; ticket sale datetime strings include the Taiwan offset.

Before shop opening, routes marked `meta.shop` redirect buyers to `/comingsoon`, the layout reacts to opening-time changes, and `createOrder` rejects checkout. Staff bypass the shop-opening gate. `settings/shop.openAt` overrides the built-in default.

Update both sides of these shared values together:

| Value | Files to keep aligned |
| --- | --- |
| Site URL and default shop opening | `src/config/app.js`, `functions/lib/constants.js` |
| School codes, school lists, home school, and school account domain | `src/data/schools.js`, `functions/lib/constants.js` |
| Ticket eligibility identifiers | `src/data/ticketTypes.js`, `functions/lib/constants.js` |
| Event date and venue | `src/config/app.js`, `EVENT_META` in `functions/templates/shared.js` |
| Taiwan datetime parsing | `src/utils/datetime.js`, `functions/lib/time.js` |
| Survey options and accepted values | `src/data/surveyQuestions.js`, `firestore.rules` |

[functions/test/unit/consistency.test.js](functions/test/unit/consistency.test.js) checks the frontend/backend constants and date parsing. Rules tests check survey options against the rules.

## Backend settings and email

The backend uses the Firebase Functions v1 API, Node.js 22, and region `asia-east1`; `createOrder` is a 2nd gen function so that one instance serves many checkouts at once.

`functions/.env` is intentionally tracked for non-secret deploy-time settings. Definitions and defaults are in [functions/lib/params.js](functions/lib/params.js):

| Setting | Default | Purpose |
| --- | --- | --- |
| `CREATE_ORDER_MIN_INSTANCES` | `0` | Keep checkout instances warm |
| `LOGIN_CODE_MIN_INSTANCES` | `0` | Keep the school email sign-in instances warm |
| `ORDER_LIMIT_PER_ACCOUNT` | `0` | Limit orders per account per ten minutes; zero disables the limit |
| `SES_RECIPIENTS_PER_SECOND` | `14` | Share pacing across confirmations, resends and notification recipients |
| `ENFORCE_TURNSTILE` | `false` | Require a Cloudflare Turnstile token for `createOrder`, `submitSurvey` and `submitPartySurvey` |
| `TURNSTILE_HOSTNAMES` | `tickets.cksc.tw` | Site hostnames whose Turnstile tokens are accepted; never `localhost` |
| `STOCK_GATE` | `false` | Let `createOrder` turn buyers away by a ticket count in Redis (Upstash) before reading the stock; see `functions/README.md` |
| `GATE_PASS` | `false` | Experimental: require a pass from the stock gate Worker (`/worker`) on `createOrder` instead of calling Redis; see `functions/README.md` |

These are code defaults; the project's deployed values may differ. Changes require redeploying functions.

Credentials are in `functions/.env.cksc-ticket`, which is never committed. The AWS SES email ones are `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION`; the Turnstile secret key is `TURNSTILE_SECRET`; the stock gate's Upstash database is `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Keep credentials out of `functions/.env`, which is committed. The sender is configured in [functions/lib/mailer.js](functions/lib/mailer.js). See [functions/README.md](functions/README.md) for the full list, the setup and function-specific details.

Bulk notifications prepare a frozen audience, then enqueue deterministic batches. `getOrderNotificationStatus` polls progress while a scheduled shared worker sends independently of the browser. `accepted` means SES acceptance, not inbox delivery; `uncertain` stops automatic resend and requires outcome review. See `functions/README.md` for leases, pacing and rollout requirements. Use injected-transport emulator tests to verify delivery changes without sending live email.

## Validation

Run the checks relevant to your change from the repository root:

| Command | Checks | Requirements |
| --- | --- | --- |
| `yarn test` | Browser checkout/campaign recovery and backend units, including validation, mailer, notifications and shared-value consistency | Root and functions dependencies; no emulator |
| `yarn test:rules` | Firestore permissions, ownership, role boundaries, and survey validation | Root dependencies, Firebase CLI, Java |
| `yarn --cwd functions test:emulator` | Checkout/recovery, concurrent stock limits, the Redis stock gate, atomic staff actions, shared mail queue and 學校信箱驗證碼登入 (Firestore and Auth emulators) | Functions dependencies, Firebase CLI, Java, redis-server |
| `yarn --cwd worker test` | The stock gate Worker: ID token checks, Redis admit, sold-out memory, CORS | redis-server (no install needed to test; `yarn --cwd worker install` for `wrangler`) |
| `yarn --cwd worker bench` | Worker cost per checkout and a local sale opening (see `worker/README.md`) | redis-server |
| `yarn --cwd functions test:load` | Concurrent checkout load scenarios; each gets a fresh emulator | Functions dependencies, Firebase CLI, Java; run when changing stock/concurrency behavior |
| `yarn build` | Production frontend compilation into `dist/spa` | Root dependencies |

Rules, checkout emulator tests, and load scenarios use the `demo-cksc-ticket` project. The checkout tests wrap the backend functions and connect them to the Firestore emulator; they do not run the frontend or exercise real Google sign-in and SES. Run them through their scripts so the emulator environment is set correctly.

The Cloudflare Pages workflow runs unit, rules, and checkout emulator tests before building and publishing. Load tests are available locally and are not part of that workflow.

For frontend changes, also check the affected screens in the browser: mobile layout, keyboard navigation, loading/error states, sign-in redirects, and the appropriate buyer/staff role. For checkout UI changes, verify the opening gate, ticket eligibility, order confirmation, and buyer order detail using development data. For QR/PDF changes, inspect the generated output as well as the screen.

Stock changes need particular care: the backend currently uses 50 shards per ticket type. Do not lower `SHARD_COUNT` after sales exist. Every checkout transaction reads `settings/ticketTypes`, so saving that document during a sale opening adds contention. Read the stock migration and deployment notes in `functions/README.md` before changing that design or rolling back a sharded implementation.

## Build and deployment

Build the frontend natively:

```bash
yarn build
```

Or through the frontend container:

```bash
docker compose run --rm app yarn build
```

Both produce `dist/spa`. The Docker service is a development server; the production frontend is the static build.

The checked-in workflow [.github/workflows/deploy.yml](.github/workflows/deploy.yml) publishes that build to **Cloudflare Pages** when changes reach `main`, after tests pass. Vue Router uses history mode; with no top-level `404.html`, Cloudflare Pages answers every path with `index.html` (status 200). Adding a `404.html` to `public/` would turn that off. If changing routing or hosting paths, verify direct navigation to nested routes.

The build also hides the staff pages' code from everyone else: chunks only staff pages use are moved out of the static files into a Pages worker (`dist/spa/_worker.js/`) that serves them only with a staff session cookie. See [cloudflare/README.md](cloudflare/README.md). `STAFF_CHUNKS_REPORT=1 yarn build` lists which of our modules staff pages use still ship to everyone.

**Firebase backend changes deploy separately.** Confirm the intended project and complete relevant tests before running deployment commands. The configured project is `cksc-ticket`; for a development project, substitute its ID explicitly:

```bash
firebase login
firebase deploy --project <project-id> --only firestore:rules,functions
```

`firebase.json` runs the functions unit tests as a predeploy check. If changing `firestore.indexes.json`, deploy indexes explicitly too:

```bash
firebase deploy --project <project-id> --only firestore:indexes
```

**Never deploy the site to Firebase Hosting.** It has no worker, so the staff pages' code would be public there. `firebase.json` points Hosting at `hosting-redirect/` instead: `cksc-ticket.web.app` and `cksc-ticket.firebaseapp.com` only redirect to `tickets.cksc.tw`. Hosting can't be turned off, since sign-in uses `cksc-ticket.firebaseapp.com/__/auth/`, which Firebase serves before the redirect. After changing it, check that Google sign-in on the site still works. Static response headers (HSTS, framing) are in [public/_headers](public/_headers).

## Troubleshooting

| Symptom | Checks |
| --- | --- |
| Google sign-in fails | Check the selected web app, Google provider, authorized domain, and popup handling; embedded app browsers may need Safari or Chrome |
| Redirect to `/comingsoon` | Check `settings/shop.openAt` and the fallback `SHOP_OPEN_AT`; ordinary buyers are gated before opening |
| Empty ticket list | Check that `settings/ticketTypes` exists, contains valid types, and their sale windows have not ended |
| Checkout fails | Confirm verified sign-in, deployed `createOrder` in `asia-east1`, shop/ticket sale windows, eligibility, allowance, stock, and the Turnstile check; inspect the returned callable error |
| Firestore `permission-denied` | Check the current staff role, buyer `userId` filter, permitted update fields, and public-content query filters against `firestore.rules` |
| Missing-index error | Check `firestore.indexes.json` and deploy the required indexes to the selected project |
| Missing confirmation email | Check the order's `emailStatus`, function logs, and SES and credentials setup; an admin can resend the confirmation |
| Emulator tests fail to start | Check Firebase CLI and Java, install both dependency sets, and run through the documented scripts |
| Container dependencies appear stale | Rebuild with `docker compose up --build -V` after updating the root manifest and lockfile |

For backend logs:

```bash
firebase functions:log --project <project-id>
```
