This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Sign-in

The app uses Supabase Auth with Google only. There is no email or password form.

1. In Google Cloud, create an OAuth **Web** client. The authorized redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`. It is not this app's `/login`.
2. In Supabase Auth, turn the email provider off. Enable Google and paste the client id and secret. Add this app's `/login` URL to the redirect allowlist (for local dev, `http://localhost:3000/login`). Do not set an `hd` hosted-domain hint.
3. Session time-box, inactivity timeout, and Auth Hooks are paid settings and are left off. The API enforces 10 hours from the JWT `amr` timestamp itself.
4. Invite people by inserting a lowercase email into `public.allowed_emails` (`backend/sql/allowed-emails.sql`). A rejected Google login still creates an `auth.users` row; delete it in the dashboard if you want it gone.

```sql
insert into public.allowed_emails (email) values ('person@example.com');
delete from public.allowed_emails where email = 'person@example.com';
```

Env (see `.env.example`):

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — the anon key, never the service-role key
- `NEXT_PUBLIC_AGENT_API`
- `NEXT_PUBLIC_VAULT_TOKEN` — only `next dev`, and only when there is no Supabase session. A production build does not read it.

Signed-out visitors go to `/login`. Sign out calls `POST /v1/auth/revoke`, clears the local Supabase session, and deletes saved product connections and the AI provider key.

After sign-in, chat stays closed until this browser has a provider key (Bifrost, Claude, or another OpenAI-compatible gateway). The key is sealed with AES-256-GCM and sent only on chat and gateway requests.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
