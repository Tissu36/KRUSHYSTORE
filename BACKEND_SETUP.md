# KRUSHYSTORE backend setup

This repository's storefront uses Supabase for authentication, PostgreSQL, row-level security, and listing image storage. Vercel provides two serverless API routes:
- `GET /api/config`: returns only the Supabase project URL and publishable key.
- `GET /api/cosmetics?name=...`: proxies the public Fortnite cosmetics search endpoint.

SellAuth hosted checkout is included as a server-configured external link. It remains hidden until a real checkout URL is configured.

## 1. Create a dedicated Supabase project

Use a project dedicated to KRUSHYSTORE. Do not reuse another app's database. In the Supabase SQL Editor, run `supabase/schema.sql`.

The schema creates:
- `profiles` and private `user_roles`
- `listings` with pending/approved/rejected moderation states
- `listing_reports`
- the public `listing-images` Storage bucket
- RLS policies on every public table and Storage object policy

## 2. Configure authentication

In Supabase Authentication settings:
- Enable Email + Password.
- Set the Site URL to the deployed KRUSHYSTORE domain.
- Add the deployed domain and local development URL to the redirect allow list.
- Configure email delivery before requiring email confirmation in production.

The frontend supports sign-up, sign-in, sign-out, email confirmation, and session persistence.

## 3. Configure Vercel

Add these Environment Variables to the Vercel project for Production, Preview, and Development:

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | Project URL from Supabase API settings |
| `SUPABASE_PUBLISHABLE_KEY` | The project's publishable key (`sb_publishable_...`) |

Redeploy after adding the variables. The publishable key is intentionally public and is safe only because RLS is enabled. Never place a Supabase secret/service-role key in the browser or GitHub.

## 4. Promote the first administrator

1. Sign up on KRUSHYSTORE using the email that should own the admin account.
2. Confirm that email and sign in once so the profile and member role are created.
3. In Supabase SQL Editor, run this statement after replacing the address:

```sql
update public.user_roles r
set role = 'admin'
from auth.users u
where r.user_id = u.id
  and lower(u.email) = lower('YOUR_ADMIN_EMAIL');
```

Only the database owner should run this promotion query. Admin authorization is read from `user_roles`, never from editable user metadata.

## 5. Deploy the moderation Edge Function

Deploy `supabase/functions/admin-listings/index.ts` as the `admin-listings` Edge Function. Keep JWT verification enabled. The function validates the caller's JWT, checks their database role, and only then uses the server-side service role to read the moderation queue or approve/reject/remove listings.

The Supabase hosted Edge Function runtime supplies project environment variables. If your project uses custom secret names, configure the expected server-side secret without exposing it to the browser.

## 6. Configure SellAuth checkout

1. Create or open your SellAuth shop at [SellAuth](https://mysellauth.com/).
2. Connect the payment providers you want to offer in SellAuth, such as PayPal and any supported crypto methods. The payment methods visible to buyers depend on what is enabled and approved in that shop.
3. Create a hosted checkout link for the product you intend to sell.
4. In Vercel, add this Environment Variable for Production (and Preview if needed):

| Name | Value |
| --- | --- |
| `SELLAUTH_CHECKOUT_URL` | The complete HTTPS hosted checkout link copied from SellAuth |

5. Redeploy KRUSHYSTORE. The SellAuth section will reveal its checkout link when the URL is valid.

Important: this is one standalone hosted checkout URL. It is not connected to individual marketplace listing prices, order tracking, escrow, or automatic delivery. Do not describe it as a complete listing purchase flow until those features are implemented and tested.

This integration uses SellAuth's hosted checkout link, so no SellAuth API key is needed in the browser. Never paste an API key or webhook signing secret into frontend code or GitHub. If you later move to SellAuth's server-side Checkout API, its API key must be stored only as a server-side Vercel environment variable.

## 7. Marketplace terms and seller acknowledgement

The storefront includes a Marketplace Terms & Risk Disclosure. Sellers must tick the acknowledgement before a listing can be submitted. The disclosure is informational and does not make third-party account transfers permitted or remove legal obligations. The listing stores the acknowledged terms version and timestamp. This is a record of the seller's acknowledgement, not a guarantee that any transaction is lawful or that KRUSHYSTORE has no legal responsibilities. Have a qualified lawyer review the terms before launch.

The marketplace disclosure explains that external platforms may restrict account transfers, that KRUSHYSTORE cannot guarantee continued access or transferability, and that sellers remain responsible for accurate listings and their own obligations. It does not override platform terms or statutory consumer rights.

## 8. Verify

- Create a regular account and confirm it can submit a listing.
- Confirm a regular account cannot see unapproved listings or approve its own listing.
- Promote an admin using the SQL above.
- Confirm the admin dashboard can approve/reject a pending listing.
- Confirm approved listings appear publicly and rejected/pending listings remain private.
- Confirm a seller can upload only into their own UUID folder in `listing-images`.

## 9. Privacy and support contact

The storefront displays a privacy notice describing the account, listing, screenshot, report, hosting, and payment-provider data flows. Before public launch, publish a working support contact and define how users can request access, correction, or deletion of their information. Confirm the privacy notice and retention practices with a qualified professional for the operator's jurisdiction.

## 10. Scope and limitations

- SellAuth hosted checkout is wired through a server-side Vercel configuration endpoint; it is not active until the owner supplies the shop's hosted checkout URL.
- Fortnite cosmetics metadata is not proof that a seller owns a cosmetic or account.
- Account ownership, recovery access, and transferability cannot be verified by the public cosmetics API.
- Never request or collect passwords, recovery codes, private email access, or other account credentials from sellers or buyers.
- The disclaimer is not a liability waiver and does not make prohibited transactions permissible.
- Check Epic Games' current terms before enabling account-transfer listings.
