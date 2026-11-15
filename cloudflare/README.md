# Staff pages' code on Cloudflare Pages

Who may see what is decided by `firestore.rules` and the functions' own role
checks. This only keeps the staff pages' code (how 後台 works: its queries,
fields and tools) away from everyone who is not staff.

## How it works

1. **Build** (`staffChunks.js`, a Vite plugin added in `quasar.config.js`).
   Each lazily loaded page in `src/router/routes.js` gets the rank the router
   guard asks for: 0 public, 1 `/admin` (友校幹部 and above), 2
   `requiresAdmin` (建班幹部), 3 `requiresSuperAdmin` (舞會總副召). Chunks of
   our own code that only pages of rank ≥ n load are named
   `assets/admin/<n>/…`. Anything a public page loads stays in `assets/`, and
   so do chunks of only third-party packages (exceljs and the like: public
   code, cached by Pages).
   After the build, those chunks are moved out of the static files into
   `dist/spa/_worker.js/staffFiles.js`. `wrangler pages deploy` never uploads
   `_worker.js/` as a static file, so no spelling of the path can fetch them
   from Pages.
   A module that public code imports lazily for staff only is listed in
   `lazyModules` in `quasar.config.js` with its rank (the layout's scan desk).
   The build fails if any chunk would load one ranked above it (other than a
   lazy route page or one of those), so a public page can never end up
   needing hidden code.

2. **Worker** (`_worker.js`, copied to `dist/spa/_worker.js/index.js`).
   `_routes.json` runs it only for `/__session` and `/assets/admin/*`; every
   other request is served by Pages as before and counts nothing against the
   Functions quota.
   - `POST /__session` with `Authorization: Bearer <Firebase ID token>`: checks
     the token's signature (Google's keys), project and expiry, reads the role
     from `users/{uid}` through the Firestore REST API with that same token
     (the rules let staff read their own document), and for staff sets
     `__Secure-staff=<token>` (HttpOnly, Secure, SameSite=Strict,
     `Path=/assets/admin/`, until the token expires). `DELETE` clears it.
   - `GET /assets/admin/<n>/…`: the same checks on the cookie's token, then
     the file if the role's rank is at least n; 401/403 otherwise. Roles are
     read again at most once a minute per worker instance, so a removed staff
     member loses access within about a minute.
   No secrets or settings are needed. `FIREBASE_PROJECT_ID` overrides
   `cksc-ticket`.

3. **Client** (`src/services/staffSession.js`). The router sets the cookie
   before opening a staff page and doesn't prefetch staff pages until it is
   set. The auth store renews it with every new ID token and clears it on
   sign-out. If a page's code still fails to load, the router reloads the
   page once. All of this is off in `quasar dev` and the emulator test site,
   which serve every chunk.

## What stays visible

- `src/router/routes.js`: staff page paths and names, and the hidden files'
  names in the main chunk.
- Our modules that public pages load too. `STAFF_CHUNKS_REPORT=1 yarn build`
  lists the ones staff pages use; they are shared on purpose (Firebase setup,
  dates, schools, roles, the buyer's own order calls in `orderService.js`).

## Keeping staff code hidden

- A page for both buyers and staff is two pages: `/orders/:id` is
  `OrderDetailPage.vue`, `/admin/orders/:id` is `AdminOrderDetailPage.vue`.
- What only staff call goes in staff-only modules (`orderAdminService.js`, not
  `orderService.js`). When a public page needs one small thing from a staff
  module, move that thing to a module of its own and re-export it
  (`src/data/emailStatus.js`, `src/utils/serialText.js`).
- After changing imports, `STAFF_CHUNKS_REPORT=1 yarn build` shows what
  public pages now carry.
- Staff pages' CSS (class names only).
- Anything a staff member's browser loaded.

## Checking a deployment

Without a staff cookie, every staff chunk must answer 401:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://tickets.cksc.tw/assets/admin/1/AdminPage-XXXX.js
```

(The file names are in `dist/spa/_worker.js/staffFiles.js` after `yarn build`.)

Every Pages deployment also stays at its own `<hash>.tickets.pages.dev`
address, and those made before this worker (2026-11-14) serve the staff
chunks as plain static files. Keep **Settings → General → Enable access
policy** on in the Pages project, which puts those addresses behind
Cloudflare Access, or delete the old deployments
(`wrangler pages deployment delete`).
