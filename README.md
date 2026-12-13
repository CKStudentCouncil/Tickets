# CK Party Night Tickets

CK Tickets is the official Quasar/Vue 3 ticketing site for CK Party Night, run by the Taipei Municipal Chien Kuo High School Student Council.

Everyone signs in with Google on `/login` to buy tickets, and sees their orders again by signing in with the same account on any device. Invited staff (managers, admins and super admins) use the same login to check tickets in, manage orders, send notifications and edit site content.

## Highlights

- Ticket types (price, sale window, eligibility, stock, per-person limit) configured in the admin UI
- 學生優先購買 on a ticket type: until a set time only school accounts (`edu.tw`) may buy it, then everyone, from the same stock; school-account buyers tick a box confirming they are students. Orders are marked 學生 or 社會人士 from the account email for staff only, and the check-in desk asks 學生 buyers of such tickets for a student ID before they are collected
- Server-side order validation in a Cloud Function transaction, so tickets cannot be oversold
- Confirmation email with a QR code that door staff scan into the admin order view, with the phone's camera app or the in-page scanner on `/admin/scan`
- 紙本票號 at pickup: the camera reads the number off the paper ticket being handed over (the first of a run; the rest count on), with typing as the fallback when it cannot. A number that reads either way up is taken when one way is next to where the stack was, else staff tap the one on the ticket
- 手機掃描、電腦處理: a computer on `/admin/scan/desk` shows a pairing QR code; a phone that scans it on `/admin/scan` sends the tickets it reads to that computer, which opens them for check-in (`scanLinks` in `firestore.rules`, valid 12 hours). Unpaired phones keep opening orders themselves
- A 購票教學 (buying guide) that opens on a visitor's first visit and from the ? in the header afterwards (steps in `src/data/buyGuide.js`)
- Role-based administration for managers, admins, and super admins
- Atomic QR collection and payment updates with staff audit history
- Shared queued AWS SES delivery for confirmation and payment / pickup emails
- Live, paginated admin orders with separate order-value and collected-payment totals
- Search all admin orders by name, phone, email, order ID, school/class details, office, or ticket name
- 編輯購票資訊 for super admins and developers on an order's page (`/admin/orders/:id`): correct the name, phone, birthday, school, class, seat number or office the buyer typed at checkout (not the account email, tickets or money). The previous and new values, who changed them and an optional reason are kept in the order's history; a new name or birthday is compared again for 一人一帳號
- Party introduction, lineup pages and a user survey managed from the admin UI
- 銷售報表 for super admins: live sales against an earlier year (全期 / 同期, by day of the sale), recent windows against the window before, identities, order values, ticket types and marketing charts, with PDF export and 匯入往年資料
- 違規、取消與退款 for super admins and developers on `/admin/cancel`: cancel one order, several ticked together in the admin order list, the 逾期 ones (unpaid after a payment notice, or not collected after three pickup notices, as the 銷售條款 allow), 同名同生日 ones (orders sharing a buyer's name and birthday, where a 無效訂單通知 can be sent first so they cannot be collected), or 姓名異常 ones (names that are not 2 to 4 Chinese characters), with a reason and, for paid orders, the refund owed. A cancelled order moves to `cancelledOrders` with who cancelled it and why; its tickets and the buyer's allowance come back, its QR code shows 已取消 at the desk, the buyer gets a 訂單取消通知 email (unless turned off) and sees it and the refund on their orders. The page counts the orders and tickets cancelled; admins mark refunds handed back; money kept from cancelled orders counts in the 收支表. Paid orders can no longer be deleted, only cancelled. Each order records the payment and pickup notices that reached it
- 清除所有訂單 for super admins: Excel backup, then a Firestore archive (`salesArchives`), then deletion with stock release and an audit log; nothing is deleted unless the backup and archive succeed
- 路宣登記 for admins: tickets sold for cash on the street and handed over as paper tickets at once, registered on `/admin/street` with a price board and a change calculator. Each is a paid, collected order from stock under the identity 路宣, with nothing about the buyer and no email; only super admins see the totals (`/super_admin/street`, and 路宣 in the 銷售報表)
- 公關票 by officer quota: super admins give each officer (幹部) a quota; officers send free tickets on `/officer`, by name and email or as one-time invite links that guests claim on `/invite/:id`, and super admins may send one directly or make a link outside any quota. Links can carry a note only the officer and super admins see. Each has the same QR code and check-in as an order
- 公關票登記連結 for super admins: one link for a group on `/super_admin/guests`; each person signs in and signs up on `/join/:id` with their name and an optional note, super admins approve or reject each sign-up, then send the approved ones their ticket (to their account email, in the council's name, outside any quota). A link can be closed to new sign-ups and opened again; rejected sign-ups can be deleted, and one whose ticket is deleted comes back for review
- 報帳 for admins: claim back what they spent on the party on `/admin/reimburse`, with the name of whoever spent it, a whole NT$ amount, a 科目, an optional note and 1–5 photos or PDFs of the invoices. The invoices are saved to the council's Google Drive (`ckhssc@gl.ck.tp.edu.tw`) before the claim is; a pending claim can be withdrawn, which moves its invoices to the Drive's trash
- 報帳管理 for super admins on `/super_admin/reimbursements`: approve, pay out or reject claims and correct their 科目, see who is still owed, and the party's profit (orders, 路宣 and 學弟賣票 less the approved claims, collected so far and projected). Its 收支表 lays the same figures out like the council's 總預算表 (款 / 項 / 目 / 節: ticket sales by type, claims by 科目) and downloads as Excel or PDF
- 檢舉黃牛 for anyone signed in on `/report`: where the scalper was seen, the seller's account, the asking price and what happened, with links to the posts and/or 1–6 screenshots (at least one of the two), plus an order number or paper ticket numbers if known. Screenshots are saved to the council's Google Drive before the tip is, and say nothing of who reported; an account sends at most 10 a day. The reporter follows the status and a reply under 我的檢舉, and may withdraw a tip nobody has handled yet
- 黃牛列表 for everyone on `/scalpers`, signed in or not: the 抓到的黃牛票 of 黃牛紀錄 (tickets on 疑似黃牛 and 確認黃牛 records, each once), how many are 確認黃牛 and how many 已失效, live, with nothing of the orders or records behind them. `updateScalperStats` counts again when a record's status, order, numbers or notice change, and `refreshScalperStats` every 15 minutes for orders cancelled, made invalid or edited
- 黃牛檢舉 for super admins and developers on `/super_admin/scalper-tips`: the tips with their links and screenshot previews, other tips on the same seller, order or ticket number, a status and a reply for the reporter, and 記入黃牛紀錄, which opens `/super_admin/scalpers` with the tip filled in and its order looked up
- 入場驗票 for all staff (managers and above) on `/admin/entry`: at the party's door the camera reads the red number on each paper ticket, or staff type it. The reader runs in the browser: it finds the number's white label on the ticket (`src/utils/ticketLabel.js`; tilted, at a slant, in shadow, under warm or dim light), draws it flat, turns it the right way up by the small print above it, and reads it with Tesseract (`src/utils/ticketSerialOcr.js`). A number is taken once two frames agree on it, about a tenth of a second, and never from a frame Tesseract is unsure of; `scripts/measure-ticket-ocr.mjs` measures it on photos of real tickets. The page keeps its own copy of every ticket recorded on an order (`ticketEntryIndex`, fetched when it opens and every five minutes) and listens to the entries, so it shows a ticket the moment its number is read, and asks `lookupTicketEntry` as well, whose answer takes the copy's place where it differs. The page shows whose ticket it is and whether it may come in: 可入場, 已入場過 (when and by whom, so a copied or passed-back ticket is caught), 黃牛票，不得入場 (an order or number on a 疑似黃牛 or 確認黃牛 黃牛紀錄), or refused for an order cancelled, made invalid or unpaid. A number recorded on no order can still come in once staff confirm the ticket is genuine. Each ticket comes in once, checked again in one transaction (`markTicketEntry`), so two doors cannot both let it in; whoever let it in, or an admin, can undo it. The count and the latest entries are live for every door. A ticket held upside down is read the right way up; where the print does not tell (another ticket design, glare), a number that reads as another upside down (0620 and 0290) is settled by which one is a ticket
- 票號清點 for super admins and developers on `/super_admin/serialstock`: type the paper tickets' number ranges, one a line (`301-500 早鳥`, `北一 1153～1256`), and see every number against the numbers recorded at pickup: which are still to be handed out (to copy as ranges), whom each went to, numbers on two orders or on an order of another ticket type or school than the range names, collected orders with no number recorded, and recorded numbers in no range. The ranges are saved for every super admin
- AI 資料連線 (MCP) for super admins and developers: connect Claude or another MCP client and ask about anything in the system, read-only: every Firestore collection, Auth accounts, Storage, the Drive invoices and screenshots, and the functions' logs. Tools sign in through OAuth on `/mcp/authorize`; grants are revoked on `/super_admin/mcp`. Setup in [functions/README.md](functions/README.md)
- Launch gate that redirects visitors to `/comingsoon` before the sale opens

## Tech Stack

- Vue 3, Quasar 2, Vue Router, Pinia
- Firebase Authentication, Cloud Firestore, Cloud Storage, Cloud Functions, Hosting, Analytics
- AWS SES for email delivery
- exceljs, file-saver, html2pdf.js, qrcode

## Project Structure

```text
src/
├── pages/          # Route-level screens
├── layouts/        # MainLayout (header, navigation, footer)
├── components/     # AppToast, CountdownText
├── composables/    # useAdminOrders (admin order list, stats, Excel export), useNow
├── services/       # orderService, ticketTypeService, shopService, contentService (Firestore / callable access)
├── stores/         # auth (user + role), shop (opening time), toast
├── data/           # schools, survey questions, ticket eligibility
├── utils/          # datetime, text, qrcode, pdf, analytics, redirect, debounce
├── config/         # site URL, Turnstile sitekey, default opening time, party date and venue
└── router/         # routes and navigation guard

functions/          # Cloud Functions, see functions/README.md
firestore.rules     # Firestore security rules
public/             # Static assets (logo, posters, icons)
```

## Requirements

- Node.js 22 or 24
- Yarn 1.x (`corepack enable`)
- Firebase CLI for Firebase deployment
<!--
## Local Development

### 1. Install Dependencies

```bash
yarn install
```

### 2. Start the Development Server

```bash
yarn dev
```

This launches the Quasar/Vite development server.

## Production Build

Create a production build with:

```bash
yarn build
```
-->
## Local Development With Docker

The Docker image runs the Quasar **dev server** for local development only; production is the static build in `dist/spa` served by Cloudflare Pages.

Requires [Docker Desktop](https://www.docker.com/products/docker-desktop/).

```bash
docker compose up --build
```

Open http://localhost:9000. The source folder is mounted into the container, so edits hot-reload. Stop with `Ctrl+C`; after changing dependencies, rebuild with `docker compose up --build -V` (`-V` recreates the container's `node_modules`).

## Production Build

Create a production build with:

```bash
docker compose run --rm app yarn build
```

The output lands in your local folder:

```text
dist/spa
```


## Tests

```bash
yarn test                            # checkout/campaign recovery and backend units (no emulator needed)
yarn test:rules                        # Firestore rules, needs Java for the emulator
yarn --cwd functions test:emulator    # checkout, atomic staff actions, mail queue, 報帳 and 檢舉黃牛 (fake Drive), needs Java
cd functions && yarn test:load        # load test: hundreds of simultaneous checkouts, needs Java
```

To try ticket pickup by hand, `yarn test:site [學號]` runs the whole site at
http://localhost:9000 against local Firebase emulators (needs the Firebase CLI,
Java and `yarn --cwd functions install`). It signs in test staff accounts
(`admin@test.local`, `manager@test.local`) and adds one order for each kind of
pickup, for the 學號 given (your own, to scan your student card). Nothing
touches the live project, and everything is gone when it stops.

## Firebase Configuration

The application is configured to use Firebase through:

```text
src/boot/firebase.js
```

If you are using a different Firebase project, update the Firebase configuration and make sure the correct project alias is configured in:

```text
.firebaserc
```

Example:

```json
{
  "projects": {
    "default": "cksc-ticket"
  }
}
```

Before running Firebase commands, authenticate and select the appropriate project:

```bash
firebase login
firebase use <your-project>
```

## Cloud Functions & Email

See [functions/README.md](functions/README.md) for the function list, queued-mail outcomes, release order, and AWS SES secrets (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`). Ordering and staff status changes need the functions deployed; queued mail also needs the scheduled worker running.

報帳 invoices and 檢舉黃牛 screenshots go to Google Drive through an OAuth grant from `ckhssc@gl.ck.tp.edu.tw`, kept in the `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET` and `DRIVE_REFRESH_TOKEN` secrets. Setting it up takes a few minutes in the Google Cloud console and one sign-in as that account (`yarn --cwd functions drive:auth`); the steps are under [Google Drive (報帳 invoices)](functions/README.md#google-drive-報帳-invoices).

## Ticket Eligibility and Purchase Limits

All checks run on the server (`functions/lib/orderValidation.js`). `createOrder` only accepts signed-in callers with a verified email, and the order email is always the account's email (the form has no email field).

- **本校學生 (campus-only) tickets** need a Google account on `@gl.ck.tp.edu.tw` (`SCHOOL_ACCOUNT_DOMAIN`) **and** the school 建國中學 (`HOME_SCHOOL`). Any other account, and students of the partner schools, teachers and parents, are refused.
- **Per-person limits** are counted per account email (`buyerPurchases/{sha256(email)}`). For 本校學生 tickets that is one school account per student.
- **一人一帳號**: every checkout asks for the buyer's birthday (民國 `yyy/mm/dd`). The same name and birthday buys a ticket type with one account only (`personPurchases/{sha256(name|birthday)}`), so a second Google account does not get around the limit: it is refused that type, and any type that excludes it (排斥票種), until the first account's orders are deleted or cancelled. Types without a per-person limit are not refused. Names are compared by their letters and digits (spaces, punctuation and capitals do not matter). Nothing proves the name and birthday typed are the buyer's own; staff see both on the order and at the pickup desk to compare with an ID. Orders placed before this have no birthday and are not counted.

- **領票須查驗身分證或健保卡**: a ticket type ticked so in 票種管理 (`requireIdCard`, meant for 一般二售票) is collected only after staff compare the buyer's ID card or NHI card with the order's name and birthday and press 已核對證件 at the pickup desk (`updateOrderDelivery` refuses without it; an admin may override with a reason). On `/admin/scan` the camera reads the card too (`src/utils/idCardOcr.js`, in the browser; the picture is not uploaded or kept), before or after the QR code. With the order shown, a card with the order's birthday on it ticks the row by itself and says whether the name was read as well. With no order shown, the dates on the card find the orders of buyers born then (`findStudentOrders` with `birthdays`), and the one whose name is on the card is opened with the row ticked; the QR code is still scanned. The reader cannot read every letter of a name (睿, 宥, 喆…): such a name counts as on the card when at least two of its other letters are read in their places, and a name it cannot find at all is compared by eye (the scanner says 姓名請目視核對). Whether the photo is the person is always for staff to see. A phone paired with a computer does not read ID cards; the computer's row has the button. The product page tells buyers to bring the card. It goes by the types as they are set now, so it also covers orders already placed.
- **友校二售票 and 一般二售票 count as one** because each lists the other under 排斥票種: an account holding one cannot buy the other, and neither can another account under the same name and birthday.

Staff still check student IDs at pickup and at the door. The sales policy (`SalesPolicyPage.vue`, 第二條第二、六、七款 and 第四條第五、六款) says so, and buyers must tick 同意條款 before ordering.

Buyers read their orders straight from Firestore: `orders/{id}.userId` is the buyer's uid, and the rules allow a signed-in user to read only orders with their own `userId` (lists must filter on it).

## Bot Protection (Turnstile)

Cloudflare Turnstile keeps scripts out of the three places that write on a visitor's behalf. Each page shows the widget above its submit button and sends its token with the call; the function checks it with Cloudflare's siteverify (hostname in `TURNSTILE_HOSTNAMES`) before it stores anything:

| Page | Function | Action |
| --- | --- | --- |
| Product page, above 確認送出訂單 | `createOrder` | `checkout` |
| `/survey` (購票系統問卷, no sign-in needed) | `submitSurvey` | `survey` |
| Party survey (舞會滿意度調查) | `submitPartySurvey` | `party_survey` |

Clients cannot write `surveyResponses` or the party survey's responses directly (`firestore.rules`), so the survey answers must go through these functions and their check. The site used to run Firebase App Check (reCAPTCHA Enterprise) as well; it was removed because reCAPTCHA bills past 10,000 assessments a month, while Turnstile is free and already guards every write above.

1. Cloudflare dashboard → Turnstile → add a widget in **Managed** mode with the hostnames `tickets.cksc.tw`, `localhost` and `127.0.0.1`.
2. Put its sitekey in `TURNSTILE_SITE_KEY` in `src/config/app.js` and deploy the site.
3. Set its secret key as a Secret Manager secret (the prompt hides what you type): `firebase functions:secrets:set TURNSTILE_SECRET`. Do this before the next functions deploy, which fails while the secret is missing.
4. Set `ENFORCE_TURNSTILE=true` in `functions/.env` and redeploy the functions.

`TURNSTILE_HOSTNAMES` lists only the production hostname, so the production functions reject tokens solved on `localhost`: with `ENFORCE_TURNSTILE=true`, orders cannot be placed from `quasar dev`.

## Staff Accounts

The first developer must be created by hand: in the Firebase console add `users/{uid}` with `role: "developer"`, using the uid shown under Authentication.

Super admins (shown as 舞會總副召) and developers (開發者) have the same access, except that only developers can invite other developers or change or delete a developer. A super admin or developer invites staff on `/admin/account` (stored as `pendingUsers/{email}`). The invited person then signs in with Google on `/login` using that email, which activates the account with the invited role. (`/admin/login` still redirects to `/login`.) Anyone else who signs in is a buyer and has no `users` document.

### From the terminal (developers)

Developers can also invite staff of any role, 友校幹部 (`manager`), 建班幹部 (`admin`), 舞會總副召 (`super_admin`) or 開發者 (`developer`), one or many at a time, from the terminal ([functions/scripts/staff.js](functions/scripts/staff.js)). Each invite is the same `pendingUsers/{email}` that `/admin/account` makes, and it activates the same way on that account's first Google sign-in. Run it on your own computer, from the repository root:

```bash
yarn --cwd functions install            # once
gcloud auth application-default login   # once, as your 開發者 Google account

yarn staff                                          # asks for the emails (and names) and role
yarn staff add someone@gmail.com 王小明 super_admin  # one person; the name is optional
yarn staff add a@gmail.com 王小明 b@gmail.com Lin Amy c@gmail.com admin   # several, one role
yarn staff add --file people.csv                    # everyone in a list, each with their own role and name
yarn staff list                                     # every account and invite
```

Each name goes right after its email, on one line; it may have spaces (`Lin Amy`) and can be left out. The role can go anywhere on the line, as its value, its number (1 `manager` … 4 `developer`) or its Chinese name. The first question takes the same kind of line, so emails, names and even the role can all be typed at once. If the emails are typed there without any names, the tool asks for all the names once, on one line, in the same order: `王小明, Lin Amy, 陳大文` (commas between them; spaces work too when no name has a space in it; Enter skips). Nothing is asked when everything is on the command line.

A list file has one person a line: email, role, name, separated by commas or tabs (a CSV, or cells copied from a Google Sheet) or by spaces. The name is optional. The role can be left out when one is given after the file (`yarn staff add --file people.csv admin`), which then goes to every line without one. A first line naming the columns (`email`, `role`, `name`, or `信箱`, `角色`, `姓名`) lets them come in any order, and other columns are ignored. Lines starting with `#` are skipped.

```csv
email,role,name
someone@gmail.com,super_admin,王小明
other@gmail.com,建班幹部,陳大文
friend@gmail.com,manager,
```

Before inviting, the tool shows everyone it is about to invite and asks for `y`; `--yes` skips that (needed when input is not a terminal). A list file with any mistake (not an email, not a role, one email twice with different roles) invites no one: every mistake is shown with its line. Emails that already have an account or an invite are left as they are and listed; change or delete those on `/admin/account`. `--project <id>` picks another Firebase project than the `.firebaserc` default.

The tool writes with the Admin SDK, so the Firestore rules do not apply to it. Instead it checks that the Google account you signed in with is a `developer` in that project's `users`, and refuses otherwise. It also needs IAM access to the project's Firestore (Owner, Editor or Cloud Datastore User). Each invite is also recorded in `systemLogs` (`type: 'staff.invite'`, with who made it). If Firestore complains about a quota project, run `gcloud auth application-default set-quota-project cksc-ticket`.

## Deployment

### Cloudflare Pages

The frontend is published to the Cloudflare Pages project `tickets` (secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) through:

```text
.github/workflows/deploy.yml
```

The workflow installs dependencies, builds the Quasar application, and publishes the generated files from:

```text
dist/spa
```

There is deliberately no top-level `404.html`: without one, Cloudflare Pages serves `index.html` with status 200 for every path, so links such as `/orders/<id>` open directly.

### Firebase

The frontend is hosted on Cloudflare Pages; deploy only the rules and functions:

```bash
firebase deploy -P cksc-ticket --only firestore:indexes,firestore:rules,functions
```

A functions deploy fails while any secret a function declares is missing, the Drive secrets included. Until they are set, deploy the other functions by name (`--only functions:createOrder,functions:…`).

## Main Routes

| Route | Description |
|---|---|
| `/` | Storefront home |
| `/product/:id` | Ticket type detail and order form |
| `/order-success` | Order confirmation |
| `/login` | Google sign-in for buyers and staff |
| `/orders` | The signed-in buyer's orders |
| `/orders/:id` | Order detail (the buyer's own, or any for staff) |
| `/intro`, `/performer`, `/about` | Party introduction, lineup, about |
| `/survey` | User survey |
| `/report` | 檢舉黃牛: report a scalper with links or screenshots, and follow your reports |
| `/scalpers` | 黃牛列表: how many 黃牛票 were caught, for everyone (no sign-in needed) |
| `/admin` | Admin dashboard / notifications |
| `/admin/scan` | In-page camera scanner for ticket QR codes; paired with a computer, it sends them there |
| `/admin/scan/desk` | 電腦接收掃描: pairing QR code for a phone, opens the tickets it scans |
| `/admin/entry` | 入場驗票: reads each paper ticket's number at the door and lets it in once |
| `/admin/orders/:id` | Staff order view (ticket QR codes link here) |
| `/admin/management` | Ticket type settings |
| `/admin/account` | Staff accounts |
| `/admin/reimburse` | 報帳申請: claim back what you spent, with the invoices (admins) |
| `/super_admin/analytics` | 銷售報表 (super admins) |
| `/super_admin/reimbursements` | 報帳管理: review claims, the party's profit and its 收支表 (super admins) |
| `/super_admin/scalper-tips` | 黃牛檢舉: the tips sent from `/report`, their status and a reply to the reporter (super admins) |
| `/super_admin/guests` | 公關票: officers and their quotas, notes of tickets set aside by hand (公關票備忘), direct sends, council invite links, sign-up links and their review, and every ticket (super admins) |
| `/officer` | 公關票 for officers: send tickets and make invite links within their quota |
| `/invite/:id` | 公關票 invite link: the guest signs in and claims the ticket (not in the menu) |
| `/join/:id` | 公關票登記連結: the guest signs in and signs up, then sees the review's outcome (not in the menu) |
| `/comingsoon` | Pre-launch landing page |

## Application Notes

### Launch Gate

Super admins set the opening time on `/admin/management` (stored in `settings/shop`; 立即開賣 uses the server's clock). Until a time is saved, `SHOP_OPEN_AT` in `src/config/app.js` (and its copy in `functions/lib/constants.js`) is the default.

Before the opening time:

- visitors are sent to `/comingsoon` (`src/router/index.js`, routes with `meta.shop`), which takes them back to the page they asked for once the shop opens;
- visitors already in the shop are sent back if the opening time turns out to be later (`src/layouts/MainLayout.vue`);
- `createOrder` refuses orders.

Staff accounts bypass all three.

## Maintainers

This project is maintained by the **Taipei Municipal Chien Kuo High School Student Council**.

## Developers

### Chris Sun

- 79-2 Student Council Student Assembly Deputy Speaker
- 80-1 Student Council Chairman (President)
- 80-2 Student Council Speaker

### Jim Tang

- 80-1 Student Council Executive Department CIO
- 80-2 Student Council Executive Department IT Associate
- 81-1 Student Council Executive Department IT Associate


### Dong Chen
- 80-2 Student Council Executive Department IT Associate
- 81-1 Student Council Executive Department CIO
---

**CK Party Night Tickets**  
Taipei Municipal Chien Kuo High School Student Council
© 2026 CK Tickets. All rights reserved.