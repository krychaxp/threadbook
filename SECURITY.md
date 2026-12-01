# Security Policy

Report a vulnerability privately through [GitHub Security Advisories](https://github.com/krychaxp/threadbook/security/advisories/new). Include the affected version or commit, the impact, and enough detail to verify the issue with test data. Remove credentials, private book contents, and personal data from submissions.

## Scope

ThreadBook includes a browser reader and service workers, a Next.js server, and an optional Supabase account backend. Sensitive assets include sign-in sessions, synced books and notes, push subscriptions, and server-side credentials for Supabase, Web Push, and AI Gateway.

## Security properties

- An account can access only its own library, settings, notes, files, and push subscriptions.
- Privileged operations verify the relevant server authorization. The app verifies the account and claims a quota before requesting an AI quiz or sending test push messages.
- Privileged keys stay server-side. OAuth returns to a configured origin or local development.
- Guest reading works locally. The quiz confirmation explains which passages will leave the device.
- Builds from untrusted pull requests run with read-only permissions and without production credentials.

Report issues that cross these boundaries, including unauthorized data access, credential exposure, or unbounded use of paid services. When investigating, use a local instance and accounts and files you control.
