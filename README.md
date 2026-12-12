Wallet
======

GraphQL backend for a multi-currency wallet: NestJS 12, Apollo, Prisma 7,
PostgreSQL 19, nginx in front of two application replicas.

Design decisions and their trade-offs are in [`DECISIONS.md`](DECISIONS.md).


## Getting started

Requirements: Docker with Compose v2.30+ (for `--abort-on-container-failure`).

```bash
make up                    # build, migrate, start db + migrate job + 2 app replicas + nginx
make up background=yes     # same, detached; waits until everything is healthy
make down                  # stop and remove containers, images and volumes
```

`docker compose up --build` works as well. The API is at
<http://localhost:3000/graphql>. Introspection and Apollo Sandbox are enabled
by `docker-compose.yml` for local use. `GET /health` checks the database.

Start-up order:

1. `db` becomes healthy.
2. The one-shot `migrate` job applies `prisma/migrations` (schema, seed,
   ledger hardening) and exits 0.
3. Two `app` replicas start.
4. Once both pass their healthcheck, `nginx` starts and round-robins requests
   between them.

Every response carries an `X-Served-By` header with the container that
handled it:

```bash
for i in 1 2 3 4; do
  curl -s -o /dev/null -D - -H 'content-type: application/json' \
    --data '{"query":"{ user(name: \"Bob\") { name } }"}' \
    http://localhost:3000/graphql | grep -i x-served-by
done
```


## API

### Query

`user(name: String!): User` looks a user up by exact, case-sensitive name
(`"Alice"` and `"alice"` are different users) and returns `null` if there is
none.

| Field | Meaning |
| --- | --- |
| `Account.balance` | Sum of COMPLETED transactions |
| `Account.available` | `balance` minus outgoing holds not yet captured or voided |
| `Account.transactions(limit = 50)` | Latest transactions of **every status**, newest first. `amount` is signed from the account's side (negative = money out). Also exposes `id`, `type`, `status`, `counterpartyAccountId`, `parentId` |
| `User.monthlyStats` | One row per calendar month (UTC) **and currency**: income, expense (net of refunds), count. Also exposes `currency` |

All amounts use the `Money` scalar: an exact decimal string such as
`"2500.10"`.

### Mutations

```graphql
mutation {
  deposit(input: { accountId: 101, amount: "100.00", idempotencyKey: "4b1c…" }) {
    transaction { id type amount createdAt }
    account { balance available }
  }
}

mutation {
  withdraw(input: { accountId: 101, amount: "20.00" }) {
    transaction { id amount }
    account { balance available }
  }
}

mutation {
  transfer(input: { fromAccountId: 101, toAccountId: 201, amount: "12.34" }) {
    transaction { id type amount counterpartyAccountId }
    from { balance available }
    to { balance }
  }
}
```

- Withdrawals and transfers are checked against `available`.
- Transfers require the same currency on both sides.
- `idempotencyKey` (optional) makes a retried request return the original
  transaction.

Errors carry a stable `extensions.code`:

| Code | When |
| --- | --- |
| `BAD_USER_INPUT` | invalid input |
| `ACCOUNT_NOT_FOUND` | an account id does not exist |
| `SAME_ACCOUNT` | a transfer to the source account itself |
| `CURRENCY_MISMATCH` | a transfer between different currencies |
| `INSUFFICIENT_FUNDS` | the amount exceeds `available` |
| `IDEMPOTENCY_KEY_REUSED` | the key was used for a different operation |


## Query results for Alice, Bob and Charlie

Captured from a fresh `make up` (seed data only, before any mutation), by
running exactly this query with each name:

```graphql
query {
  user(name: "<name>") {
    name
    accounts {
      currency
      balance
      available
      transactions {
        amount
        createdAt
      }
    }
    monthlyStats {
      month
      income
      expense
      count
    }
  }
}
```

The query does not select `MonthlyStat.currency`, so a month with activity in
two currencies shows two rows. The same rows with their currency:

**Alice**

| month | currency | income | expense | count |
| --- | --- | ---: | ---: | ---: |
| 2025-12 | USD | 2500.10 | 0.00 | 1 |
| 2026-01 | USD | 2500.40 | 215.66 | 7 |
| 2026-02 | EUR | 1012.00 | 59.97 | 4 |
| 2026-02 | USD | 76.78 | 1062.34 | 10 |
| 2026-03 | EUR | 0.70 | -19.89 | 3 |
| 2026-03 | USD | 2500.10 | 64.50 | 2 |
| 2026-12 | USD | 0.00 | 9.97 | 1 |

**Bob**

| month | currency | income | expense | count |
| --- | --- | ---: | ---: | ---: |
| 2026-01 | USD | 1800.00 | 250.00 | 2 |
| 2026-02 | EUR | 460.00 | 0.00 | 1 |
| 2026-02 | USD | 125.00 | 575.25 | 3 |
| 2026-03 | EUR | 0.10 | 0.70 | 2 |
| 2026-03 | USD | 10.00 | 489.18 | 6 |
| 2026-04 | USD | 0.00 | 0.00 | 2 |

**Charlie**

| month | currency | income | expense | count |
| --- | --- | ---: | ---: | ---: |
| 2026-01 | USD | 1250.00 | 77.77 | 3 |
| 2026-02 | USD | 0.00 | 245.00 | 2 |
| 2026-03 | USD | 0.00 | -120.00 | 1 |

### Alice

```json
{
    "data": {
        "user": {
            "name": "Alice",
            "accounts": [
                {
                    "currency": "USD",
                    "balance": "5723.68",
                    "available": "5423.68",
                    "transactions": [
                        {
                            "amount": "-9.97",
                            "createdAt": "2026-12-01T08:00:00.000Z"
                        },
                        {
                            "amount": "200.00",
                            "createdAt": "2026-04-01T12:00:00.000Z"
                        },
                        {
                            "amount": "500.00",
                            "createdAt": "2026-03-20T12:00:00.000Z"
                        },
                        {
                            "amount": "2500.10",
                            "createdAt": "2026-03-12T09:00:00.000Z"
                        },
                        {
                            "amount": "1000.00",
                            "createdAt": "2026-03-10T10:00:00.000Z"
                        },
                        {
                            "amount": "-25.00",
                            "createdAt": "2026-03-09T10:00:00.000Z"
                        },
                        {
                            "amount": "-25.00",
                            "createdAt": "2026-03-08T10:00:00.000Z"
                        },
                        {
                            "amount": "-64.50",
                            "createdAt": "2026-03-07T10:00:00.000Z"
                        },
                        {
                            "amount": "-80.00",
                            "createdAt": "2026-03-06T10:00:00.000Z"
                        },
                        {
                            "amount": "-300.00",
                            "createdAt": "2026-03-05T10:00:00.000Z"
                        },
                        {
                            "amount": "100.00",
                            "createdAt": "2026-02-28T22:00:00.000Z"
                        },
                        {
                            "amount": "-1100.00",
                            "createdAt": "2026-02-20T12:00:00.000Z"
                        },
                        {
                            "amount": "75.25",
                            "createdAt": "2026-02-15T10:00:00.000Z"
                        },
                        {
                            "amount": "-150.00",
                            "createdAt": "2026-02-14T10:00:00.000Z"
                        },
                        {
                            "amount": "-33.33",
                            "createdAt": "2026-02-12T10:00:00.000Z"
                        },
                        {
                            "amount": "-33.33",
                            "createdAt": "2026-02-11T10:00:00.000Z"
                        },
                        {
                            "amount": "-33.33",
                            "createdAt": "2026-02-10T10:00:00.000Z"
                        },
                        {
                            "amount": "49.99",
                            "createdAt": "2026-02-03T11:00:00.000Z"
                        },
                        {
                            "amount": "-12.34",
                            "createdAt": "2026-02-01T04:30:00.000Z"
                        },
                        {
                            "amount": "0.30",
                            "createdAt": "2026-02-01T00:00:00.000Z"
                        },
                        {
                            "amount": "-20.00",
                            "createdAt": "2026-01-31T23:59:59.999Z"
                        },
                        {
                            "amount": "50.00",
                            "createdAt": "2026-01-25T11:00:00.000Z"
                        },
                        {
                            "amount": "-199.99",
                            "createdAt": "2026-01-20T14:00:00.000Z"
                        },
                        {
                            "amount": "2500.10",
                            "createdAt": "2026-01-15T09:00:00.000Z"
                        },
                        {
                            "amount": "-1000.00",
                            "createdAt": "2026-01-10T12:00:00.000Z"
                        },
                        {
                            "amount": "-45.67",
                            "createdAt": "2026-01-06T03:00:00.000Z"
                        },
                        {
                            "amount": "-45.67",
                            "createdAt": "2026-01-05T18:00:00.000Z"
                        },
                        {
                            "amount": "0.20",
                            "createdAt": "2026-01-02T10:05:00.000Z"
                        },
                        {
                            "amount": "0.10",
                            "createdAt": "2026-01-02T10:00:00.000Z"
                        },
                        {
                            "amount": "2500.10",
                            "createdAt": "2025-12-15T09:00:00.000Z"
                        }
                    ]
                },
                {
                    "currency": "USD",
                    "balance": "501.23",
                    "available": "301.23",
                    "transactions": [
                        {
                            "amount": "-200.00",
                            "createdAt": "2026-04-01T12:00:00.000Z"
                        },
                        {
                            "amount": "-500.00",
                            "createdAt": "2026-03-20T12:00:00.000Z"
                        },
                        {
                            "amount": "1.23",
                            "createdAt": "2026-02-01T00:00:01.000Z"
                        },
                        {
                            "amount": "1000.00",
                            "createdAt": "2026-01-10T12:00:00.000Z"
                        }
                    ]
                },
                {
                    "currency": "EUR",
                    "balance": "972.62",
                    "available": "972.62",
                    "transactions": [
                        {
                            "amount": "-500.00",
                            "createdAt": "2026-04-02T10:00:00.000Z"
                        },
                        {
                            "amount": "-0.10",
                            "createdAt": "2026-03-26T10:00:00.000Z"
                        },
                        {
                            "amount": "0.70",
                            "createdAt": "2026-03-25T10:00:00.000Z"
                        },
                        {
                            "amount": "19.99",
                            "createdAt": "2026-03-03T10:00:00.000Z"
                        },
                        {
                            "amount": "-19.99",
                            "createdAt": "2026-02-24T10:00:00.000Z"
                        },
                        {
                            "amount": "-19.99",
                            "createdAt": "2026-02-23T10:00:00.000Z"
                        },
                        {
                            "amount": "-19.99",
                            "createdAt": "2026-02-22T10:00:00.000Z"
                        },
                        {
                            "amount": "1012.00",
                            "createdAt": "2026-02-20T12:00:00.000Z"
                        }
                    ]
                },
                {
                    "currency": "GBP",
                    "balance": "0.00",
                    "available": "0.00",
                    "transactions": []
                }
            ],
            "monthlyStats": [
                {
                    "month": "2025-12",
                    "income": "2500.10",
                    "expense": "0.00",
                    "count": 1
                },
                {
                    "month": "2026-01",
                    "income": "2500.40",
                    "expense": "215.66",
                    "count": 7
                },
                {
                    "month": "2026-02",
                    "income": "1012.00",
                    "expense": "59.97",
                    "count": 4
                },
                {
                    "month": "2026-02",
                    "income": "76.78",
                    "expense": "1062.34",
                    "count": 10
                },
                {
                    "month": "2026-03",
                    "income": "0.70",
                    "expense": "-19.89",
                    "count": 3
                },
                {
                    "month": "2026-03",
                    "income": "2500.10",
                    "expense": "64.50",
                    "count": 2
                },
                {
                    "month": "2026-12",
                    "income": "0.00",
                    "expense": "9.97",
                    "count": 1
                }
            ]
        }
    }
}
```

### Bob

```json
{
    "data": {
        "user": {
            "name": "Bob",
            "accounts": [
                {
                    "currency": "USD",
                    "balance": "620.57",
                    "available": "560.57",
                    "transactions": [
                        {
                            "amount": "-400.00",
                            "createdAt": "2026-04-20T10:00:00.000Z"
                        },
                        {
                            "amount": "400.00",
                            "createdAt": "2026-04-05T10:00:00.000Z"
                        },
                        {
                            "amount": "10.00",
                            "createdAt": "2026-03-19T10:00:00.000Z"
                        },
                        {
                            "amount": "-60.00",
                            "createdAt": "2026-03-18T10:00:00.000Z"
                        },
                        {
                            "amount": "-0.10",
                            "createdAt": "2026-03-17T10:00:00.000Z"
                        },
                        {
                            "amount": "-0.10",
                            "createdAt": "2026-03-16T10:00:00.000Z"
                        },
                        {
                            "amount": "-0.10",
                            "createdAt": "2026-03-15T10:00:00.000Z"
                        },
                        {
                            "amount": "-400.00",
                            "createdAt": "2026-03-10T10:00:00.000Z"
                        },
                        {
                            "amount": "-88.88",
                            "createdAt": "2026-03-01T07:59:59.999Z"
                        },
                        {
                            "amount": "-500.00",
                            "createdAt": "2026-02-18T12:00:00.000Z"
                        },
                        {
                            "amount": "-75.25",
                            "createdAt": "2026-02-15T10:00:00.000Z"
                        },
                        {
                            "amount": "150.00",
                            "createdAt": "2026-02-14T10:00:00.000Z"
                        },
                        {
                            "amount": "125.00",
                            "createdAt": "2026-02-02T10:00:00.000Z"
                        },
                        {
                            "amount": "-250.00",
                            "createdAt": "2026-01-20T10:00:00.000Z"
                        },
                        {
                            "amount": "1800.00",
                            "createdAt": "2026-01-15T09:00:00.000Z"
                        }
                    ]
                },
                {
                    "currency": "EUR",
                    "balance": "309.40",
                    "available": "309.40",
                    "transactions": [
                        {
                            "amount": "0.10",
                            "createdAt": "2026-03-26T10:00:00.000Z"
                        },
                        {
                            "amount": "-0.70",
                            "createdAt": "2026-03-25T10:00:00.000Z"
                        },
                        {
                            "amount": "50.00",
                            "createdAt": "2026-03-01T10:00:00.000Z"
                        },
                        {
                            "amount": "-200.00",
                            "createdAt": "2026-02-19T10:00:00.000Z"
                        },
                        {
                            "amount": "460.00",
                            "createdAt": "2026-02-18T12:00:00.000Z"
                        }
                    ]
                },
                {
                    "currency": "EUR",
                    "balance": "150.00",
                    "available": "116.67",
                    "transactions": [
                        {
                            "amount": "100.00",
                            "createdAt": "2026-03-04T10:00:00.000Z"
                        },
                        {
                            "amount": "-33.33",
                            "createdAt": "2026-03-02T10:00:00.000Z"
                        },
                        {
                            "amount": "-50.00",
                            "createdAt": "2026-03-01T10:00:00.000Z"
                        },
                        {
                            "amount": "200.00",
                            "createdAt": "2026-02-19T10:00:00.000Z"
                        }
                    ]
                }
            ],
            "monthlyStats": [
                {
                    "month": "2026-01",
                    "income": "1800.00",
                    "expense": "250.00",
                    "count": 2
                },
                {
                    "month": "2026-02",
                    "income": "460.00",
                    "expense": "0.00",
                    "count": 1
                },
                {
                    "month": "2026-02",
                    "income": "125.00",
                    "expense": "575.25",
                    "count": 3
                },
                {
                    "month": "2026-03",
                    "income": "0.10",
                    "expense": "0.70",
                    "count": 2
                },
                {
                    "month": "2026-03",
                    "income": "10.00",
                    "expense": "489.18",
                    "count": 6
                },
                {
                    "month": "2026-04",
                    "income": "0.00",
                    "expense": "0.00",
                    "count": 2
                }
            ]
        }
    }
}
```

### Charlie

```json
{
    "data": {
        "user": {
            "name": "Charlie",
            "accounts": [
                {
                    "currency": "USD",
                    "balance": "1047.23",
                    "available": "1047.23",
                    "transactions": [
                        {
                            "amount": "-5000.00",
                            "createdAt": "2026-03-03T10:00:00.000Z"
                        },
                        {
                            "amount": "120.00",
                            "createdAt": "2026-03-02T10:00:00.000Z"
                        },
                        {
                            "amount": "-120.00",
                            "createdAt": "2026-02-06T10:00:00.000Z"
                        },
                        {
                            "amount": "-120.00",
                            "createdAt": "2026-02-05T10:00:00.000Z"
                        },
                        {
                            "amount": "-125.00",
                            "createdAt": "2026-02-02T10:00:00.000Z"
                        },
                        {
                            "amount": "-77.77",
                            "createdAt": "2026-01-22T10:00:00.000Z"
                        },
                        {
                            "amount": "250.00",
                            "createdAt": "2026-01-20T10:00:00.000Z"
                        },
                        {
                            "amount": "1000.00",
                            "createdAt": "2026-01-01T01:00:00.000Z"
                        }
                    ]
                },
                {
                    "currency": "GBP",
                    "balance": "0.00",
                    "available": "0.00",
                    "transactions": [
                        {
                            "amount": "300.00",
                            "createdAt": "2026-03-05T10:00:00.000Z"
                        },
                        {
                            "amount": "300.00",
                            "createdAt": "2026-03-04T10:00:00.000Z"
                        }
                    ]
                }
            ],
            "monthlyStats": [
                {
                    "month": "2026-01",
                    "income": "1250.00",
                    "expense": "77.77",
                    "count": 3
                },
                {
                    "month": "2026-02",
                    "income": "0.00",
                    "expense": "245.00",
                    "count": 2
                },
                {
                    "month": "2026-03",
                    "income": "0.00",
                    "expense": "-120.00",
                    "count": 1
                }
            ]
        }
    }
}
```


## Development

```bash
npm install            # also generates the Prisma client (postinstall)
npm run build
npm run lint
npm test               # unit tests (Vitest)
make up background=yes && make test.e2e   # end-to-end tests against the running stack
```

The end-to-end tests (`tests/e2e`) send real requests through nginx to both
replicas. They cover:

- balances, monthly stats and exact name matching;
- every mutation and every error code;
- idempotent retries;
- 20 parallel withdrawals that must not overdraw;
- opposite transfers that must neither deadlock nor create or lose money.

They only change accounts of users that are not shown above (`alice`,
`Charlotte`, `Alice Jr`).

```
src/
  common/        Money scalar and parsing, error codes and masking
  health/        GET /health
  prisma/        PrismaService (pg driver adapter)
  wallet/        resolvers, DataLoaders, read queries (repository), ledger service (mutations)
prisma/          schema and migrations (schema, seed, ledger hardening)
tests/           unit/ and e2e/
```
