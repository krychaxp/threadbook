# ThreadBook

ThreadBook is a Polish-language PDF and EPUB reader with an optional in-browser Polish offline audiobook (Wilga TTS). Read a PDF in its original layout or browse an EPUB as a feed. The reader saves a guest library, reading progress, bookmarks, and notes locally in IndexedDB. An optional Supabase account syncs those across devices (default cloud quota: `5 books / 50 MB` per account).

[Live demo](https://threadbook.krystianfrydryk.pl)

![ThreadBook PDF reader on desktop](e2e/visual/__snapshots__/desktop/reader-pdf-original.png)

## Run locally

Install Node.js 26 LTS (≥ 26.15.0) and the pnpm version listed in [package.json](package.json).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000) and import a PDF or EPUB. Guest reading works without an account or environment file.

## Self-hosting

```sh
pnpm build
pnpm start
```

Copy [.env.example](.env.example) to `.env.local` for optional integrations (note: `pnpm run st` for DB type generation reads `.env`, not `.env.local`, and requires `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_ACCESS_TOKEN` in `.env` or exported in the environment). Set `NEXT_PUBLIC_SITE_URL` to your public HTTP(S) origin before building, for example `https://reader.example`. It sets the canonical URL, sitemap, and OAuth redirect origin. Use HTTPS for a deployed instance and configure Preview environments with their own origins and credentials.

### Cloud library and Google sign-in

1. Create your own Supabase project and set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in the app. A legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY` is supported as a fallback.
2. Link the CLI to your project and apply the migrations in [supabase/migrations](supabase/migrations).

   ```sh
   pnpm exec supabase login
   pnpm exec supabase link --project-ref YOUR_PROJECT_REF
   pnpm exec supabase db push --remote
   ```

3. Configure the [Supabase Google provider](https://supabase.com/docs/guides/auth/social-login/auth-google). Add your app origin as the Supabase Site URL and allow the exact app callback `https://reader.example/auth/callback?next=/profile`. Add the equivalent localhost callback to your development project when developing locally.

Keep the `books` bucket private. The migrations grant access to each account's own library, settings, and files.

### Active recall, Web Push and analytics

| Feature             | Configuration                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI active recall    | Set the server-only `AI_GATEWAY_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Requires an authenticated account and the `request_quotas` migration.                                                                                                                                                                                                                                 |
| Web Push            | Generate VAPID keys with `pnpm dlx web-push generate-vapid-keys`. Set `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (for example `mailto:admin@reader.example`), and `SUPABASE_SERVICE_ROLE_KEY` (required by `POST /api/push/test` for `request_quotas`, otherwise returns HTTP `503`). The configured site origin can also serve as the VAPID subject. |
| Scheduled reminders | Set `SUPABASE_SERVICE_ROLE_KEY` and a random `CRON_SECRET` on the server. Enable `pg_cron` and `pg_net`, then follow [cron_setup.sql](supabase/cron_setup.sql) using your own URL and matching secret in Supabase Vault.                                                                                                                                                        |
| Analytics           | Set `NEXT_PUBLIC_GTM_ID` to use your own Google Tag Manager container. Vercel Analytics and Speed Insights load only on Vercel.                                                                                                                                                                                                                                                 |

When someone submits an active-recall check ("Co zapamiętałeś z tej strony?"), ThreadBook sends their written answer and/or voice recording (audio data URL), the book title, optional chapter title, the current page or fragment number, and excerpts of the current and adjacent pages or posts to Vercel AI Gateway. By default, the database permits up to 10 evaluations per account and 100 per installation per UTC day. Text evaluations try up to 3 models (`nvidia/nemotron-3.5-lightning-free`, `google/gemini-2.5-flash-lite`, `openai/gpt-4.1-nano`); voice/audio evaluations try up to 2 models (`google/gemini-2.5-flash-lite`, `google/gemini-2.5-flash`). Test push notifications allow one request per account and 30 per installation per UTC minute.

## Development

```sh
pnpm run typecheck
pnpm run lint
pnpm run format:check
pnpm run test
pnpm run knip
pnpm run st
pnpm exec playwright install chromium
pnpm run test:e2e
pnpm run test:visual
```

See [AGENTS.md](AGENTS.md) for architecture and agent conventions, and [CONTRIBUTING.md](CONTRIBUTING.md) for database tests and visual baselines. Follow [SECURITY.md](SECURITY.md) for private vulnerability reports.

## License

ThreadBook's original code is [MIT licensed](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for the licenses, source links, and voice attributions for the PDF and audiobook components. Import books you have permission to use.
