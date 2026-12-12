# Decisions

Why this project is built the way it is, in the owner's own words. Each
`<!-- OWNER: ... -->` block is for you to replace with your answer.

Each entry starts with what was chosen and where it lives, followed by a
technical description of how it works and what was rejected.

## Money type

Chosen: `NUMERIC(18, 2)` in PostgreSQL, `Decimal` in Prisma, a `Money`
GraphQL scalar serialized as a string (`"2500.10"`)
(`prisma/migrations/20261212120000_ledger_hardening`, `src/common/money.ts`,
`src/common/money.scalar.ts`).

- `DOUBLE PRECISION` cannot represent 0.10, 0.20 or 33.33 exactly. The seed is
  built to expose that: deposits #2 + #3 + #12 (0.10 + 0.20 + 0.30) and the
  three 33.33 payments (#14–#16) would come out as `0.6000000000000001` and
  `99.99000000000001` in sums.
- The column is converted in a new migration (`round(amount::numeric, 2)`).
  Every seeded value has at most two decimals, so the conversion loses
  nothing. The two original migrations are left as they were.
- All sums are computed by PostgreSQL in `NUMERIC`. Node never adds money; it
  only compares amounts with `Prisma.Decimal` in the mutation path.
- The API returns strings because JSON numbers are doubles in most clients.
  Inputs accept a string or a number literal. They are validated by regex
  (at most 2 decimals and 16 integer digits) before any conversion, so
  `0.1 + 0.2` sent as a float is rejected instead of being rounded silently.
- Limitation: two decimals fit every currency in the data (USD, EUR, GBP).
  Currencies with 0 or 3 minor digits would need a per-currency scale.

<!-- OWNER: which type you store and return amounts as, and why; what the
README output would look like with the other option -->

## Primary keys and seed data

Chosen: keep `SERIAL`; the hardening migration calls `setval()` on all three
sequences (`prisma/migrations/20261212120000_ledger_hardening`).

- The seed inserts explicit ids (users 1–10, accounts 101–1001, transactions
  1–70). That does not advance the sequences, so without the fix the first
  `deposit` would get id 1 and fail with
  `duplicate key value violates unique constraint "transactions_pkey"`.
- `setval(seq, max(id) + 1, false)` makes the next generated id follow the
  seed. It runs inside the migration, so it is applied exactly once and in
  order.

<!-- OWNER: what happens on the first insert after the seed, and how you
handled it -->

## Balance and available

Chosen: derived from the ledger on every read with one SQL aggregate per
batch of accounts; nothing is stored or cached
(`WalletRepository.balances` in `src/wallet/wallet.repository.ts`).

- **balance** = COMPLETED credits − COMPLETED debits. FAILED rows never count.
  HELD rows do not change the balance.
- **available** = balance − _open_ outgoing holds. A hold is open while it is
  HELD and no transaction has it as `parent_id`. A COMPLETED child captures it
  and the child's own amount is what moves; a FAILED child voids it.
- Incoming holds count towards neither: the money has not arrived yet.
- Refunds and reversals are ordinary COMPLETED rows and count normally.

Examples from the seed for Alice's USD account 101:

| Rows                                               | Meaning                    | Effect                                           |
| -------------------------------------------------- | -------------------------- | ------------------------------------------------ |
| #4 HELD 45.67 → #5 COMPLETED 45.67 (parent 4)      | hold, then full capture    | −45.67 balance; hold closed                      |
| #23 HELD 80.00 → #24 COMPLETED 64.50 (parent 23)   | partial capture            | −64.50 balance; the 15.50 difference is released |
| #25 HELD 25.00 → #26 FAILED (parent 25)            | voided hold                | nothing                                          |
| #22 HELD 300.00, no child                          | open hold                  | available −300.00                                |
| #27 HELD 1000.00 incoming                          | pending deposit            | nothing                                          |
| #8 199.99 out, refunded by #9, #13, #21 (parent 8) | full refund in three parts | net 0                                            |

Result: balance `5723.68`, available `5423.68`. The e2e suite checks these
values and they match a hand-written SQL check.

<!-- OWNER: which transactions count towards balance and towards available
(statuses, holds, parent_id), with an example from the data -->

## Monthly stats

Chosen: one row per **(month, currency)**, computed in a single recursive SQL
query (`WalletRepository.monthlyStatsByUserIds` in
`src/wallet/wallet.repository.ts`). `MonthlyStat` has a `currency` field in
addition to `month income expense count`.

- **Months are cut in UTC** (`created_at AT TIME ZONE 'UTC'`), whatever the
  database session's or the server's time zone. The seed contains rows written
  with offsets right at month edges:
  - #10 `2026-01-31 23:59:59.999+00` is January.
  - #11 `2026-01-31 23:30-05` is February 04:30 UTC.
  - #21 `2026-03-01 01:00+03` is February.
  - #45 `2026-02-28 23:59:59.999-08` is March.
  - #58 `2025-12-31 23:00-02` is January 2026.
    The user's own time zone is not stored anywhere, so UTC is the only rule
    that gives the same answer on every replica.
- **Only COMPLETED transactions** count. Holds count only once captured, in the
  month of the capture.
- **Transfers between two accounts of the same user are excluded**
  (#6, #31, #54, #55): money moving between your own pockets is neither income
  nor expense.
- **Refunds, chargebacks and reversals** are classified by the root of their
  `parent_id` chain:
  - A refund of a payment reduces _expense_ (#9, #13, #21 refund #8).
  - A reversal of that refund increases expense again (#46 → #52 → #53 for
    Bob nets to one 400.00 expense).
  - The same applies to income.
  - The capture of a hold has the hold as its root, so it counts as the
    payment.
  - Consequence: a month containing only a refund shows a negative expense
    (Charlie, March: refund #62 of February's #61).
- **Currencies are never added together.** The schema has no exchange rates,
  and "1100 USD + 1012 EUR" is meaningless. A currency exchange through the FX
  Desk (#19 USD out, #20 EUR in) therefore appears as a USD expense and a EUR
  income.
- `count` is the number of COMPLETED transactions that contributed to that
  row.

<!-- OWNER: how months are cut (time zone), what counts as income and
expense (own-account transfers, refunds, chargebacks), and what you do about
accounts in different currencies -->

## Mutations and concurrency

Chosen: every deposit, withdrawal and transfer is one PostgreSQL transaction
that locks the involved `accounts` rows with `SELECT … FOR UPDATE` and checks
`available` while holding the lock (`LedgerService.post` in
`src/wallet/ledger.service.ts`).

- **Lock order:** accounts are locked in ascending id order. Two opposite
  transfers (A→B and B→A) therefore wait for each other instead of
  deadlocking.
- **Why this is correct with two replicas:** the lock lives in the database,
  which both replicas share. A second withdrawal on the same account waits;
  under `READ COMMITTED` its balance query then sees the first one's committed
  row.
- **Rejected alternatives:**
  - An in-process mutex. It only serializes one Node process, so the other
    replica can still overdraw.
  - Sticky sessions. A transfer's recipient may be served by the other
    replica, and stickiness is lost on restarts and scale-out anyway.
  - `SERIALIZABLE` with retries. It is correct, but it pushes retries onto
    every caller.
- **Fail fast:** `lock_timeout = 5s` and a 15 s transaction timeout stop a
  stuck writer from piling up requests.
- **Database guarantees:** CHECK constraints keep `amount > 0`, at least one
  side set, and `account_from <> account_to`.
- **Validation and error codes:** same currency for transfers, a positive
  amount with at most two decimals, and existing accounts. Errors are returned
  with stable codes: `INSUFFICIENT_FUNDS`, `CURRENCY_MISMATCH`, `SAME_ACCOUNT`,
  `ACCOUNT_NOT_FOUND`, `BAD_USER_INPUT`.
- **Holds are respected:** withdrawals and transfers check `available`, not
  `balance`, so money reserved by an open hold cannot be spent twice.
- **Tested:** `tests/e2e/concurrency.test.ts` fires 20 parallel withdrawals
  through nginx (served by both replicas) where exactly 4 can succeed, and 20
  opposite transfers that must neither deadlock nor create or lose money.

<!-- OWNER: what stops two concurrent withdrawals or transfers from
overdrawing an account when the app runs in two replicas -->

## Nested data in GraphQL

Chosen: `@ResolveField` resolvers backed by per-request DataLoaders that batch
each level into one SQL statement (`src/wallet/wallet.loaders.ts`,
`src/wallet/user.resolver.ts`, `src/wallet/account.resolver.ts`).

The README query **without** `transactions` runs 4 statements, however many
accounts the user has:

1. `users` by unique name.
2. `accounts WHERE user_id IN (…)`.
3. One aggregate for `balance` and `available` of all those accounts. Both
   fields share the same loader.
4. One recursive query for `monthlyStats`.

With `transactions` there is one more statement: a `LATERAL … LIMIT n` per
account, run in a single round trip.

- Fields that are not requested are not loaded. Loading the whole aggregate
  (every transaction of every account) up front would grow with history and
  would run even for a client that only wants a balance.
- Loaders are created per request, so nothing is cached between requests or
  replicas.
- `transactions(limit: Int = 50)` is capped at 100 to bound the response size.
- Ordering is deterministic: accounts by id; transactions by
  `created_at DESC, id DESC`; stats by month, then currency.
- `amount` on `Transaction` is signed from the account's point of view
  (−45.67 for a payment, +50.00 for a refund), and `type` says DEPOSIT /
  WITHDRAWAL / TRANSFER_IN / TRANSFER_OUT.

<!-- OWNER: how user -> accounts -> transactions / monthlyStats are loaded,
and what queries hit the database for the README query (without
transactions) -->

## Database initialization

Chosen: a one-shot `migrate` service in `docker-compose.yml` runs
`prisma migrate deploy`. The `app` replicas depend on it with
`condition: service_completed_successfully` (`docker-compose.yml`, `migrate`
stage of the `Dockerfile`).

- Migrations run exactly once per `up`, before any replica accepts traffic. If
  they fail, the replicas never start.
- Replicas only run `node dist/main.js`, so starting 2 or 20 of them never
  races on DDL.
- In a real deployment the same image stage would run as a pre-deploy job
  (Kubernetes Job or Helm hook, ECS one-off task).
- `make up` starts compose with `--abort-on-container-failure` instead of the
  template's `--abort-on-container-exit`. The migrate container exits with
  code 0 on success, and the old flag would have shut the whole stack down at
  that moment.

<!-- OWNER: how and where migrations run, what happens when two replicas
start at the same time, and how you would make them run exactly once -->

## Dockerfile

Chosen: multi-stage build on `node:24-alpine` with stages `deps` → `build` →
`migrate` and `prod-deps` → `runtime` (`Dockerfile`, `.dockerignore`).

- **`runtime`** (what the replicas run) contains:
  - production `node_modules`, installed with `--ignore-scripts`;
  - the compiled `dist/`, including the generated Prisma client;
  - `package.json`.

  It runs as the non-root `node` user, with `NODE_ENV=production` and a
  `HEALTHCHECK` on `/health` (`SELECT 1`). nginx waits for healthy replicas.

- **Not in `runtime`:** TypeScript, the Nest CLI, ESLint, the Prisma CLI,
  sources and tests.
- **`migrate`** keeps the full toolchain because `prisma migrate deploy` needs
  the Prisma CLI.
- The Prisma client is generated at build time from the schema; it is not
  committed. The generator settings (`moduleFormat`, `importFileExtension`)
  are explicit, so the output is the same with or without a `tsconfig.json`
  present.
- `--omit=optional` in `prod-deps`: `prisma` and `typescript` are optional
  peers of `@prisma/client`, flagged `devOptional` in the lockfile together
  with their own dependencies (such as `effect` from the Prisma CLI). npm
  keeps them unless optional packages are omitted too.
- Measured locally (Colima, arm64):

  | Image                              | Size       | Notes                                                        |
  | ---------------------------------- | ---------- | ------------------------------------------------------------ |
  | `runtime` before `--omit=optional` | 760 MB     |                                                              |
  | `runtime` after                    | 432 MB     | `node_modules` is 151 MB, of which `@prisma/client` is 72 MB |
  | `migrate`                          | about 1 GB | full toolchain, runs once                                    |

  Start time is about 2.5 s from container start to "Listening", and the
  replica is healthy at the first healthcheck.

<!-- OWNER: what ends up in the final image and why; its size and start
time -->

## Template conventions

Chosen: the conventions in `.claude/skills` were reviewed one by one. Those
that would make the wallet incorrect under two replicas, or that add cost
without benefit, were not followed. The files are left in the repository
unchanged.

| Convention                                                   | Decision                     | Reason                                                     |
| ------------------------------------------------------------ | ---------------------------- | ---------------------------------------------------------- |
| `number` / `Float` for money                                 | replaced                     | inexact; see _Money type_                                  |
| Per-account promise-chain lock + sticky nginx                | replaced                     | does not hold across replicas; see _Mutations_             |
| "No `FOR UPDATE`"                                            | replaced                     | row locks in a fixed order are the simplest correct option |
| In-memory 30 s balance cache                                 | removed                      | stale on the other replica; the aggregate is indexed       |
| Load the whole aggregate, no `@ResolveField`                 | replaced                     | DataLoader + field resolvers; see _Nested data_            |
| `numberScalarMode: 'integer'`                                | not used                     | types are explicit per field (`Int`, `Money`)              |
| Migrate in every replica on start                            | replaced                     | one-shot `migrate` service                                 |
| Single-stage image, `make` in image, commit generated client | replaced                     | smaller and more reproducible image                        |
| Port 3917, prime healthcheck interval                        | not followed                 | default 3000 inside the network; nginx publishes it        |
| Nest microservices + CQRS for every module                   | not followed                 | one small service; a modular monolith is enough            |
| Jest specs under `tests/`                                    | kept the folder, used Vitest | Jest needs extra setup for native ESM                      |
| `Changelog:` commit trailer                                  | kept                         | harmless, and useful for release notes                     |

<!-- OWNER: which conventions from .claude/skills you kept, changed or
removed, and why -->

## Idempotency

Chosen: optional `idempotencyKey` on every mutation input, stored in a unique
column `transactions.idempotency_key` (`LedgerService.replay` in
`src/wallet/ledger.service.ts`).

- A client that times out and retries with the same key gets the original
  transaction back instead of moving money twice.
- Two concurrent requests with the same key: one wins on the unique index, and
  the other returns the winner's result.
- Reusing a key for a different operation fails with `IDEMPOTENCY_KEY_REUSED`.

<!-- OWNER: why idempotency keys, and how long you would keep them -->

## Not in scope

Chosen: documented gaps rather than half implementations.

- **Authentication and authorization:** `user(name:)` and the mutations are
  open, as in the task. In production, callers would be authenticated and
  every account id checked against the caller.
- **Holds:** there is no API to create, capture or void holds. The mutations
  create COMPLETED rows only; holds come from the seed.
- **Rate limiting, query cost limits beyond the `limit` cap, and metrics or
  tracing.**
- **Introspection and the Apollo Sandbox:** enabled in `docker-compose.yml`
  through `GRAPHQL_INTROSPECTION=true` for local use. They are off by default.

<!-- OWNER: what you would add first before real traffic -->

## What I delegated

Chosen: All my work

<!-- OWNER: what you wrote or decided yourself, what you delegated to a
tool, and how you checked the result -->
