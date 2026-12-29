# The server

One Cloudflare Worker serves the app (from `../docs`) and keeps accounts: emailed sign-in codes, passkeys, syncing, and 30 days of older versions. The free plan is enough for a family.

## Setting it up

1. In the Cloudflare dashboard: **Workers & Pages → Create → Import a repository**, and pick this one.
   - Project name: `sharp-composer`
   - Production branch: the one GitHub Pages uses. If there is no place to pick it, create the project anyway, then set it under **Settings → Build** and deploy again. `main` has no `server` folder, so a first deploy from there fails, which does no harm.
   - Root directory: `server`
   - Build command: leave empty
   - Deploy command: `npx wrangler deploy`

   The first deploy makes the database and connects `sharp.jimmypautz.com`. After that every push to the branch goes live by itself.
2. In the Worker: **Settings → Variables and Secrets**, add as type **Secret**:
   - `BREVO_API_KEY`: a Brevo API key
   - `INVITED` (optional): the only email addresses that may sign in, separated by commas. Without it anyone can sign in, up to 120 codes a day altogether
3. In Brevo: **Senders, Domains & Dedicated IPs**. If `jimmypautz.com` is authenticated there, nothing is needed. Otherwise add `sharp@jimmypautz.com` as a sender.
4. Open `https://sharp.jimmypautz.com/api/health`. It should say `"email":true` and `"invited":"anyone"`, or how many addresses are on the list.

## Moving to another address

Add the new address to `routes` in `wrangler.toml`. Accounts and scores stay. Passkeys belong to one address, so people sign in once with an emailed code and add a new one.

## Trying it here

`npm run build && node scripts/accounts.cjs` in the main folder runs the real server with an empty database and plays two devices that share an account. `npm run dev` in this folder starts it for use by hand; sign-in codes are printed instead of emailed, and `INVITED` goes in `.dev.vars`.

## Backups

D1 keeps every change for 7 days on the free plan (30 on the paid one): `npx wrangler d1 time-travel restore sharp --timestamp=…` turns the whole database back. `npx wrangler d1 export sharp --remote --output=sharp.sql` saves a copy, which holds people's email addresses and scores, so keep it private.
