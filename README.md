# Alphas Wealth Management

Personal wealth dashboard: React + Vite on Vercel, with Supabase for sign-in and data.

## Run locally

```bash
npm install
npx supabase start        # needs Docker; applies supabase/migrations
cp .env.example .env.local # fill in the URL and publishable key that start printed
npm run dev
```

## Deploy

1. Apply every file in `supabase/migrations`, in order, to the Alphas Supabase project.
2. In Supabase, Authentication > URL Configuration, set the Site URL to the Vercel address.
3. In Vercel, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, then redeploy. They are read at build time.
   Or connect the two projects with Supabase's Vercel integration, which fills in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`; the app accepts those too.

Row level security limits every table to the signed-in owner. Never commit statements or the Supabase secret key.
