# Contributing to NovaArc

Thank you for helping. NovaArc is open source under the [Apache License 2.0](LICENSE) and maintained by [NovaFekra FZC](https://novafekra.com). By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to help

| You want to… | How |
|---|---|
| Report a bug | Open a [bug report](../../issues/new?template=bug_report.yml) |
| Suggest a feature | Open a [feature request](../../issues/new?template=feature_request.md) |
| Report a vulnerability | Email privately, see [SECURITY.md](SECURITY.md) |
| Contribute code or docs | Open a pull request |

For anything larger than a small fix, please open an issue first so we can agree on the approach.

## Development setup

You need Node.js 20.15.1 (the CI version; `>=18.18.0` minimum), pnpm 9.4.0 and a Chromium-based browser.

```bash
pnpm install
cp .env.example .env.local   # then fill in at least OPENROUTER_API_KEY
pnpm run dev
```

Never commit `.env.local`, API keys or tokens.

## Workflow

1. Fork the repository and branch from `main` as `<type>/<short-description>`, for example `fix/chat-resume-loop`.
2. Keep each pull request to one logical change.
3. Run the checks:

   ```bash
   pnpm run typecheck
   pnpm run test
   ```

4. Open a pull request against `main`. Say what changed, why, how you tested it, and note any migrations or new secrets.

Commit messages and PR titles follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `revert`), with a lowercase summary.

## Sign your work (DCO)

Contributions are accepted under the Apache License 2.0. Sign off each commit to certify the [Developer Certificate of Origin](https://developercertificate.org/), that you have the right to submit it:

```bash
git commit -s -m "fix(chat): resume interrupted generations"
```

## Code standards

- TypeScript with `strict` checking; avoid `any`.
- Server-only code goes in `*.server.ts` or `app/lib/.server/`.
- Style with UnoCSS and the existing design tokens.
- User-facing strings go through `app/lib/i18n`. Add each key to both `en.ts` and `ar.ts`.
- Never log secrets, tokens or user content.
- Lint with `pnpm run lint:fix` on the files you touch. The existing code base does not yet pass lint as a whole, so CI does not enforce it.

## Testing

Bug fixes include a test that fails without the fix. Tests live in `app/tests` or next to the code as `*.spec.ts`. Tests that call real external services are named `*.live.spec.ts` and do not run by default. Manual scenarios are in [MANUAL_TESTS.md](MANUAL_TESTS.md).

## Working on the AI layer

Prompts and skills (`app/lib/.server/llm`) are product code: include before and after output examples when you change them. Changes to the `<novaArcArtifact>` / `<novaArcAction>` format must update `app/lib/runtime/message-parser.ts` and its tests.
