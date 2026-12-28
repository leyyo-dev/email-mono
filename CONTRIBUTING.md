# Contributing

A Leyyo monorepo (the leyyo `mon` rules). Its packages live in `workspaces/<folder>` and share one
version; the root `workspaces` field lists them in build order. The developer tools (bump, commit,
publish, banner, generate) come from the global leyyo CLI (`npm i -g @leyyo/cli-runner`); nothing
a CI runs needs it.

## Dependencies

- `@leyyo/core` comes from the registry; it is a peer dependency of every package, and a dev
  dependency for its own tests.
- Inside this repository packages resolve to their source through the `@leyyo/email-mono`
  condition (tsconfig `customConditions`, Vitest `resolve.conditions`), in builds to `dist/`.
  Every Leyyo monorepo has its own condition, so packages of another one resolve to their `dist/`.

## Code

English, JSDoc on every export, `.ts` extensions in relative imports, `import type`, full
strictness, no `any`, standard TC39 decorators, `@leyyo/core` imported first. FQNs come from each
package's `src/leyyo/namespace.ts` (`FQN.of('X')`, prefix `leyyo.email`), made with `leyyo g fqn leyyo.email -w base`.

- E-mail senders are data sources (the leyyo `dsr` rule, `prv.6.1`): a driver `Email{Driver}`
  extends `EmailBase`, its setup `EmailSetup` (`.configure(...)`, `.native(...)`, `.optional()`,
  `.hook(...)`, `.attach()`); its config `Email{Driver}Config` (`EMAIL_{DRIVER}_*`, with `FROM`
  for the default sender, `EAGER`) is on demand. A driver reads its options when it opens, never
  in its constructor.
- A connection opens on its first `send` or `ping` (the leyyo `dsr.3.8` rule); `EmailHost` checks
  the config and the sender of every connection at start (`$leyyo.verify()`) and opens only the
  eager ones (`eager`, `EMAIL_{DRIVER}_EAGER`, `EMAIL_EAGER` of `EmailConfig`, which wins). A driver
  loads its library or SDK in `open()` (`await import(...)`, types through `import type`), never at
  the top of a module, so importing the package loads none. Its `static defaultEager` is `false`
  unless it opens nothing real: `EmailMemory` sets `true`, so it opens at start when neither
  `eager` nor `EMAIL_EAGER` says otherwise.
- The base checks and normalizes every message (`WireEmail`) before a driver sees it; a driver
  never checks a message again and never sends one the base did not build. It implements `open`,
  `disconnect`, `deliver(native, wire, signal)`, `errorClassOf` and, when the provider has a free
  call, `pingServer`; it passes the `signal` of `callTimeoutMs` on to its client.
- HTTP providers are called through `HttpClient` of `@leyyo/http` (`shouldSendCorrelationId`,
  `shouldPropagate` and `shouldSendToken` off but for the provider's own key), never through the
  provider's SDK; `classOfStatus(status)` of the base maps the statuses after the provider's own
  error names. SMTP is nodemailer, installed by its driver and re-exported only from its `/sdk`
  subpath (`@leyyo/email-smtp/sdk`), never from the main entry (the Gmail and Oracle drivers load
  its `MailComposer` in `open()` for MIME). A provider whose API signs every request in the
  `Authorization` header goes through `HttpClient` too, with its `signer` from
  `@leyyo/http-signers` (`docs/design.md` decision 15): Tencent Cloud (`tencentCloudSigner`), ACS
  (`azureHmacSigner`), Alibaba Cloud (`alibabaCloudSigner`); a bearer token goes through
  `tokenProvider`. Only two drivers keep the vendor's SDK: Amazon SES and Yandex Postbox the AWS
  SDK (for AWS's credential chain, decision 29) and Oracle the OCI SDK (OCI's signature is not
  among the signers, decision 30); always one attempt, the `AbortSignal` passed on, tested through
  the SDK's endpoint against a fake on a local HTTP server.
- A provider whose domain or account lives in one region (Mailgun, SparkPost) is reached through
  `baseUrl`; the package exports the address of each region (`EMAIL_{DRIVER}_EU_BASE_URL`).
- A driver maps every error of its library in `errorClassOf`, also an error of the platform
  (`HttpClientTimeoutError`, `HttpClientNetworkError`, an `HttpError` of a status): `mapError`
  hands everything but the package's own classes and a `DeveloperError` to it. What its provider
  cannot take that the base allows (a message without `to` for the HTTP APIs) it refuses with
  `EmailInvalidError` before the call. A provider without stored templates refuses a template
  message with `refuseTemplate(wire)` of the base, first in `deliver`; one whose templates are
  numbered takes the id through `numericTemplateId` (`docs/design.md` decision 25). A template's
  `data` is never logged. It never sends a message again on its own (`maxRequeues: 0`
  of nodemailer's pool).
- Error classes: one per kind (`err`), each in its own file, with its `en` text in
  `src/assets/i18n/en.json`; a test checks them. Only `EmailUnavailableError` marks an optional
  connection down; `EmailInvalidError` never reaches the provider and never changes the state.
- Every package registers itself with `packageGuard` in `src/leyyo/guard.ts`, the first import of its
  `index.ts`.

## Tests

- Vitest; tests live in each package's `test/` folder as `*.test.ts`, named by their id
  (`[email-t12] ...`, numbers from `commands/next-id.cjs` of leyyo/common-mono).
- `describe`/`test` are imported from `vitest` (never `it`); assertions use `node:assert`
  (`import { strict as assert } from 'node:assert'`), and `testMatch` of `@leyyo/core/testing`
  where it has no form. Never Vitest's `expect`.
- Test runs are quiet: test workers write nothing to stdout (`vitest.setup.ts`).
- The shared helpers come from `@leyyo/core/testing` (`testTool`, `testMatch`) and `@leyyo/test`
  (`guardSuite` for `guard.test.ts`, `dataSourceContractSuite` for the contract of the area in
  `workspaces/base/test/contract.test.ts`, run through `EmailMemory`); the example people and
  addresses come from `@leyyo/test-velo` (`veloPeople`, `.example` domains only).
- The base ships `EmailMemory` (`prv.6.8`, `prv.6.11`) under its `/testing` export; `emailSuite` is in
  `@leyyo/email-testing`, a dev dependency next to Vitest. Every driver runs `emailSuite` against its own connection: a fake of its library or an
  in-process server for the tests without an account, the real provider when its keys
  (`EMAIL_{DRIVER}_*`, `dsr.7.1`) are set, skipped otherwise. A driver whose provider cannot take
  a field of the suite's full message (DirectMail's `cc`) gives it in `refuses`; the suite then
  checks that the field is refused with `EmailInvalidError` before the call. The live test of a
  driver is `test/live.test.ts`, run when its keys and `EMAIL_{DRIVER}_TEST_TO` are set; it prints
  no value. A driver whose provider has a
  sandbox mode (a test key, a sandbox domain) uses it there.
- A live suite names what it runs against with `vitestKit.useRealRun(...)` of `@leyyo/test`. A
  full run with the driver's keys and `LEYYO_REAL_RUNS=1` (`LEYYO_REAL_RUNS=1 npm test`) records
  it in `docs/real-runs.json`; never record with a filter (`-t`, one file), and never write a
  line by hand.
- SMTP drivers test against an in-process `smtp-server` on a free local port; HTTP drivers against
  a fake of the provider's API on a local HTTP server (`vitestKit.useHttpServer` of `@leyyo/test`)
  through `@leyyo/http-fetch` (`test/fake-api.ts`). No test reaches the network.

## Before committing

`npm run check` must pass. Packages version on their own: every commit raises the version of
each package it changes and leaves the others as they are. Stage the files (`git add`), then
`leyyo commit "<message>"` raises the build number of the changed packages when needed
(`leyyo bump minor -w <workspace>` and the like for a bigger step). The pre-commit hook
(`leyyo guard`) refuses a commit that leaves a changed package at its version in `HEAD` or moves
the version of a package that did not change.
