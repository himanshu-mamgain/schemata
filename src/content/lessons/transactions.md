> 💡 **In one line:** a transaction groups several changes so they succeed or fail together, and isolation decides what a transaction sees of others running at the same time. Most "it worked in testing, broke in production" database bugs are two transactions meeting.

## ACID

A **transaction** is a group of statements that belong together, such as "take payment, create the order, reduce the stock". ACID names four promises a database makes about transactions:

| Letter | Promise | Example: one keyboard sold |
| --- | --- | --- |
| **A**tomicity | all of the transaction happens, or none of it | if creating the order fails, the stock isn't reduced either |
| **C**onsistency | the schema's rules hold before and after | a `CHECK (stock >= 0)` stops the stock going negative: the whole transaction fails |
| **I**solation | transactions running at the same time don't trip over each other's half-done work | another shopper never sees the stock reduced for an order that's later cancelled |
| **D**urability | once `COMMIT` returns, the change survives a crash or power cut | Postgres writes the change to its write-ahead log on disk before confirming (see [internals](/topics/internals)) |

Consistency is partly yours: the database can only enforce the rules you wrote down as [constraints](/topics/modelling#constraints-let-the-database-refuse-bad-data). Here, the shop has no rule against negative stock, so this update is accepted:

```sql
UPDATE products SET stock = stock - 1000 WHERE id = 2;
SELECT name, stock FROM products WHERE id = 2;
```

The Wireless Mouse now shows −660 in stock. Add the rule and the same update is refused:

```sql error
ALTER TABLE products ADD CONSTRAINT stock_not_negative CHECK (stock >= 0);
UPDATE products SET stock = stock - 1000 WHERE id = 2;
```

## BEGIN, COMMIT, ROLLBACK and savepoints

- `BEGIN` starts a transaction.
- `COMMIT` makes all its changes permanent and visible to everyone.
- `ROLLBACK` undoes all of them.

Without `BEGIN`, each statement is its own transaction (**autocommit**).

```sql
BEGIN;
UPDATE products SET stock = stock - 1 WHERE id = 1 RETURNING name, stock;
ROLLBACK;

SELECT name, stock FROM products WHERE id = 1;
```

Inside the transaction the keyboard's stock is 119 (`RETURNING` shows the row after the change); after `ROLLBACK` it's 120 again.

A **savepoint** is a bookmark inside a transaction: you can roll back to it without losing everything before it.

```sql
BEGIN;
UPDATE products SET stock = stock - 1 WHERE id = 1;       -- keep this
SAVEPOINT before_mouse;
UPDATE products SET stock = stock - 1000 WHERE id = 2;    -- a mistake
ROLLBACK TO SAVEPOINT before_mouse;                       -- undo only the mistake
SELECT id, name, stock FROM products WHERE id IN (1, 2) ORDER BY id;
ROLLBACK;
```

The keyboard is still 119 (kept); the mouse is back to 340.

> ⚠️ In Postgres, once a statement fails inside a transaction, every later statement fails too ("current transaction is aborted") until you `ROLLBACK`, or roll back to a savepoint. That's atomicity doing its job.

## Isolation levels and anomalies

When transactions run at the same time, timing can produce results no single transaction would. These are the **anomalies**:

| Anomaly | What happens |
| --- | --- |
| **Dirty read** | you read a change another transaction hasn't committed (and may roll back) |
| **Non-repeatable read** | you read a row twice in one transaction and get different values |
| **Phantom** | you run the same query twice and new rows appear |
| **Lost update** | two transactions read the same value, both write a new one, and one write is lost |
| **Write skew** | two transactions each check a rule, both pass, and together they break it |

```steps non-repeatable-read
```

The **isolation level** decides which anomalies can happen. Postgres has three (asking for Read Uncommitted gives Read Committed):

| Level | Each statement sees | Prevents | Still possible |
| --- | --- | --- | --- |
| **Read Committed** (default) | what was committed when *that statement* started | dirty reads | non-repeatable reads, phantoms, lost updates (if you read then write), write skew |
| **Repeatable Read** | one snapshot taken at the transaction's first query | also non-repeatable reads and phantoms; a conflicting update raises an error instead of being lost | write skew |
| **Serializable** | a snapshot, plus checks that the result matches *some* one-at-a-time order | everything | nothing: conflicting transactions get "could not serialize access" and must be retried |

```sql
SHOW transaction_isolation;
```

Set it per transaction with `BEGIN ISOLATION LEVEL REPEATABLE READ;`. Stricter levels add little waiting. Instead, when two transactions conflict, Postgres cancels one of them with an error, so the application must **retry** it.

**Write skew**, the anomaly only Serializable stops: a hospital needs at least one doctor on call. Two doctors on call each ask to go off. Each transaction checks "is someone else still on call?" (yes: the other doctor), and each sets itself off call. Both commit, and nobody is on call. Neither transaction changed a row the other changed, so only Serializable notices.

## The lost update, and how to prevent it

This is the bug you're most likely to write: read a value, compute in the app, write it back.

```steps lost-update
```

Three fixes, in the order you should reach for them:

1. **Let the database do the arithmetic** in one statement: `UPDATE products SET stock = stock - 1 WHERE id = 1`. Postgres locks the row, so a second update waits and then works from the new value.

```steps atomic-update
```

2. **Lock the row before reading it**, when the app really needs to read and decide: `SELECT stock FROM products WHERE id = 1 FOR UPDATE;` holds a row lock until the transaction ends, so the other transaction's `FOR UPDATE` waits.

3. **Optimistic locking**, when holding locks is impractical (the user edits a form for 2 minutes): keep a `version` column, and only update if it hasn't changed since you read it.

```sql
ALTER TABLE products ADD COLUMN version int NOT NULL DEFAULT 1;

-- Both users read version 1. The first save:
UPDATE products SET stock = stock - 1, version = version + 1
WHERE id = 1 AND version = 1
RETURNING id, stock, version;

-- The second save, still holding version 1:
UPDATE products SET stock = stock - 1, version = version + 1
WHERE id = 1 AND version = 1
RETURNING id, stock, version;
```

The first update returns one row (version is now 2); the second updates **0 rows**, because the version no longer matches. The app sees 0 and tells the user "someone changed this; reload and try again". No locks are held while the user thinks.

## Row locks: FOR UPDATE and SKIP LOCKED

| Lock | Blocks others from | Use for |
| --- | --- | --- |
| `SELECT … FOR UPDATE` | updating, deleting or locking these rows until you commit | read-then-write on rows you'll change |
| `SELECT … FOR SHARE` | changing them, but lets others read and share-lock | making sure a referenced row doesn't vanish |
| `… FOR UPDATE SKIP LOCKED` | (skips rows already locked instead of waiting) | job queues: several workers each grab different jobs |
| `… FOR UPDATE NOWAIT` | (fails at once instead of waiting) | when waiting is worse than failing |

A worker taking 3 pending orders to process, without fighting other workers for the same ones:

```sql
SELECT id, status
FROM orders
WHERE status = 'pending'
ORDER BY id
LIMIT 3
FOR UPDATE SKIP LOCKED;
```

Here it gets orders 1, 11 and 21. A second worker running the same query at the same time skips those three and gets the next three. This turns a table into a reliable queue.

## Row-lock levels: KEY SHARE to UPDATE

Postgres has four row-lock levels, not two. The split is about the row's **key**: the columns a **foreign key** (a column in another table that must point at an existing row, like `orders.customer_id` pointing at `customers.id`) can refer to. Usually that is just `id`.

| Lock level | What it promises | Who takes it, usually |
| --- | --- | --- |
| `FOR KEY SHARE` (weakest) | "Don't delete this row or change its key while I use it" | Postgres, when it checks a foreign key |
| `FOR SHARE` | "Nobody may change this row at all" | You, when you write `FOR SHARE` |
| `FOR NO KEY UPDATE` | "I'm changing this row, but not its key" | Every plain `UPDATE` that leaves key columns alone |
| `FOR UPDATE` (strongest) | "I'm changing or deleting this row, key included" | `DELETE`, an `UPDATE` of a key column, or you writing `FOR UPDATE` |

Which ones wait for each other. A row is the lock one transaction holds; a column is the lock another asks for. ✗ means the second one waits.

| Held ↓ / Asked for → | KEY SHARE | SHARE | NO KEY UPDATE | UPDATE |
| --- | --- | --- | --- | --- |
| KEY SHARE | ✓ | ✓ | ✓ | ✗ |
| SHARE | ✓ | ✓ | ✗ | ✗ |
| NO KEY UPDATE | ✓ | ✗ | ✗ | ✗ |
| UPDATE | ✗ | ✗ | ✗ | ✗ |

Why two kinds of update lock? Customer 1 places an order while, at the same moment, they change their city in another tab:

```sql norun
-- Transaction A: the foreign key makes Postgres check customer 1 exists: FOR KEY SHARE on that row.
INSERT INTO orders (id, customer_id, order_date, status) VALUES (9001, 1, CURRENT_DATE, 'pending');

-- Transaction B, same moment: a plain UPDATE of a non-key column: FOR NO KEY UPDATE.
UPDATE customers SET city = 'Pune' WHERE id = 1;
```

KEY SHARE and NO KEY UPDATE don't conflict, so neither waits. A `DELETE FROM customers WHERE id = 1` would take `FOR UPDATE` and wait. Before Postgres 9.3, every new order waited for any edit to its customer's row.

> 💡 A plain `SELECT` takes **no row lock** at all. It reads a snapshot (see [MVCC](/questions/mvcc)), so even `FOR UPDATE` never blocks an ordinary read.

Row locks are stored in the row itself, not in a lock list, so you can't see them in `pg_locks`. What you can see is the mild **table** lock every locking read also takes:

```sql
SELECT id FROM orders WHERE id = 1 FOR NO KEY UPDATE;
SELECT mode FROM pg_locks WHERE relation = 'orders'::regclass;
```

It returns `RowShareLock`: "I hold row locks inside this table". That brings us to table locks.

## Table locks

**Every statement locks the tables it uses**, even a plain `SELECT`. These table locks protect the table's shape and life: nobody may drop `orders` while you read it. Each statement takes the mildest mode that keeps it safe, and holds it **until the transaction ends**. There is no unlock statement.

There are eight modes. The names are old and confusing (`ROW EXCLUSIVE` is a *table* lock), so learn each by the command that takes it:

| Mode (name in `pg_locks`) | Taken by | Means |
| --- | --- | --- |
| ACCESS SHARE (`AccessShareLock`) | `SELECT` | "I'm reading; don't drop or rebuild the table" |
| ROW SHARE (`RowShareLock`) | `SELECT … FOR UPDATE / FOR SHARE` and the other row-lock levels | "I'm locking some rows inside" |
| ROW EXCLUSIVE (`RowExclusiveLock`) | `INSERT`, `UPDATE`, `DELETE`, `MERGE` | "I'm changing some rows inside" |
| SHARE UPDATE EXCLUSIVE | `VACUUM` (not FULL), `ANALYZE`, `CREATE INDEX CONCURRENTLY`, `ALTER TABLE … VALIDATE CONSTRAINT` | "Maintenance: writes may go on, but one job at a time" |
| SHARE (`ShareLock`) | `CREATE INDEX` (without CONCURRENTLY) | "The data must not change while I read all of it" |
| SHARE ROW EXCLUSIVE | `CREATE TRIGGER`, adding a foreign key | Like SHARE, but one holder at a time |
| EXCLUSIVE | `REFRESH MATERIALIZED VIEW CONCURRENTLY` | "Only plain reads may continue" |
| ACCESS EXCLUSIVE (`AccessExclusiveLock`) | `DROP TABLE`, `TRUNCATE`, `VACUUM FULL`, most `ALTER TABLE`, `LOCK TABLE` with no mode | "Nobody else touches this table, not even `SELECT`" |

Which modes wait for which (✗ = the second one waits):

| Held ↓ / Asked for → | ACCESS SHARE | ROW SHARE | ROW EXCL. | SHARE UPD. EXCL. | SHARE | SHARE ROW EXCL. | EXCL. | ACCESS EXCL. |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ACCESS SHARE (`SELECT`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ |
| ROW SHARE (`FOR UPDATE`) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| ROW EXCL. (`UPDATE`) | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| SHARE UPD. EXCL. (`VACUUM`) | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ |
| SHARE (`CREATE INDEX`) | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| SHARE ROW EXCL. (`CREATE TRIGGER`) | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| EXCL. (`REFRESH … CONCURRENTLY`) | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| ACCESS EXCL. (`ALTER TABLE`) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |

Three lines to remember:

- **Reads and writes never block each other at the table level.** Only their rows can clash.
- **A plain `CREATE INDEX` blocks every write** until it's built. `CREATE INDEX CONCURRENTLY` doesn't.
- **ACCESS EXCLUSIVE blocks even a plain `SELECT`**, and most `ALTER TABLE` takes it.

See it for yourself: change a table, then ask `pg_locks` (Postgres's list of current locks) what you hold.

```sql
UPDATE products SET stock = stock WHERE id = 1;
SELECT mode FROM pg_locks WHERE relation = 'products'::regclass;
```

### The migration trap

`orders` gets 500 queries a second, and the app shares a pool of 100 database connections.

| Time | What happens |
| --- | --- |
| 0 s | A slow report starts a 120 s `SELECT` on `orders` (holds ACCESS SHARE) |
| 5 s | The deploy runs `ALTER TABLE orders ADD COLUMN coupon text`: asks for ACCESS EXCLUSIVE, **waits** for the report |
| 5 s + | Every new query on `orders`, even a `SELECT`, waits **behind the ALTER**: lock requests are served in order |
| 5.2 s | 100 connections ÷ 500 queries a second = 0.2 s: the pool is full, the app stops answering |
| 120 s | The report ends, the ALTER runs in milliseconds, and the queue drains: about 115 s of outage |

The fix: wait only briefly for the lock, and retry.

```sql
SET LOCAL lock_timeout = '3s';
SHOW lock_timeout;
```

`lock_timeout` limits how long a statement *waits* for a lock (`statement_timeout` limits how long it *runs*). `SET LOCAL` keeps it to this transaction. Other safe habits on busy tables:

- build indexes with `CREATE INDEX CONCURRENTLY`;
- add a rule with `ADD CONSTRAINT … NOT VALID` (quick), then `VALIDATE CONSTRAINT` later (checks old rows while writes go on);
- end long and "idle in transaction" sessions before migrating.

### LOCK TABLE

You can take any mode by hand, inside a transaction. Always name the mode: `LOCK TABLE products` alone takes ACCESS EXCLUSIVE.

```sql
LOCK TABLE products IN SHARE MODE;   -- others may read, nobody may write
SELECT mode FROM pg_locks WHERE relation = 'products'::regclass;
```

You rarely need it: a row lock or one conditional `UPDATE` is almost always better.

## Advisory locks

An **advisory lock** is a lock on a number your app picks, not on a row or a table. Postgres only tracks who holds which number; your code decides what it means. It is "advisory" because nothing forces anyone to take it.

Use it when only one of several servers may do something, such as the nightly payout job:

```sql
SELECT pg_try_advisory_xact_lock(42) AS got;   -- true: run the job; false: another server has it
```

- `pg_try_advisory_xact_lock(n)` doesn't wait; `pg_advisory_xact_lock(n)` waits. Both free the lock when the transaction ends.
- `pg_advisory_lock(n)` is a **session** lock: it lasts until `pg_advisory_unlock(n)` or until the connection closes. Behind a pooler like PgBouncer in transaction mode, prefer the `_xact` versions.
- If the server crashes, its connection closes and the lock is freed. Unlike a Redis lock, there is no expiry time to guess.

## Across services: sagas and the transactional outbox

A transaction protects one database. When an order spans several services, each with its own database (stock in one, payments in another), no single transaction can cover them. Two patterns take over.

A **saga** runs the order as a chain of local transactions, one per service, and gives each one a **compensation**: a new transaction that undoes it. If the payment is declined after the stock was reserved, the saga releases the stock:

```sql
-- The compensation for "reserve 2 monitors for order 1501": put them back.
UPDATE products SET stock = stock + 2 WHERE id = 3 RETURNING id, stock;
```

The **transactional outbox** solves the **dual-write problem**: saving the order and publishing an event to a message broker are two writes to two systems, and a crash between them loses the event. Instead, the event is written as a row in an `outbox` table, in the same transaction as the order:

```sql
INSERT INTO orders (id, customer_id, order_date, status) VALUES (1501, 7, DATE '2026-01-02', 'pending');
INSERT INTO outbox (id, topic, payload, created_at)
VALUES ('evt-6', 'orders', '{"type":"OrderCreated","orderId":1501}', now());
SELECT id, topic, payload->>'type' AS type FROM outbox WHERE id = 'evt-6';
```

A **relay** then claims unsent rows, publishes them and marks them sent. `FOR UPDATE SKIP LOCKED` lets several relays share the work without waiting on each other:

```sql
SELECT id, payload FROM outbox
WHERE sent_at IS NULL
ORDER BY created_at
LIMIT 100
FOR UPDATE SKIP LOCKED;
```

Brokers deliver **at least once**, so a consumer can get the same message twice. It keeps an **inbox**: the ids of messages it has handled, saved in the same transaction as the work. A repeat inserts nothing, and the consumer skips it:

```sql
WITH ins AS (
  INSERT INTO processed_messages (message_id, processed_at) VALUES ('msg-201', now())
  ON CONFLICT DO NOTHING
  RETURNING message_id
)
SELECT count(*) AS inserted FROM ins;   -- 0: already handled
```

Practise it: [the order and its event](/questions/outbox-write), [claiming unsent events](/questions/outbox-claim), [skipping a repeat](/questions/inbox-dedupe), [a compensation](/questions/saga-compensation). The full story, with a simulator that makes each step fail: Structura's [Saga Pattern and Transactional Outbox](https://himanshu-mamgain.github.io/structura/topic/saga-outbox/?read).

## Deadlocks

A **deadlock** is two transactions each waiting for a lock the other holds:

| Step | Transaction A | Transaction B |
| --- | --- | --- |
| 1 | updates product 1 (locks it) | |
| 2 | | updates product 2 (locks it) |
| 3 | wants product 2: waits for B | |
| 4 | | wants product 1: waits for A. Neither can move. |

Postgres checks for this after a second of waiting (`deadlock_timeout`), cancels one transaction with "deadlock detected", and the other continues. The cancelled one must be retried.

To avoid them:

- lock rows in the **same order** everywhere (for example, always by ascending id): then step 4 can't happen;
- keep transactions **short**: no network calls or user input while holding locks;
- update many rows in one statement rather than one at a time.

## Idempotency keys

A payment request times out. Did it go through? If the client retries and the server charges again, the customer pays twice. An **idempotency key** makes a retry safe: the client sends the same unique key with every attempt, and the server stores it with a `UNIQUE` constraint, so the second attempt can't create a second payment.

```sql
CREATE TABLE payments (
  idempotency_key text PRIMARY KEY,
  order_id        int NOT NULL,
  amount          numeric(10,2) NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- First attempt
INSERT INTO payments (idempotency_key, order_id, amount)
VALUES ('pay_7f3a2c', 2, 63493.00)
ON CONFLICT (idempotency_key) DO NOTHING
RETURNING idempotency_key;

-- The retry, with the same key
INSERT INTO payments (idempotency_key, order_id, amount)
VALUES ('pay_7f3a2c', 2, 63493.00)
ON CONFLICT (idempotency_key) DO NOTHING
RETURNING idempotency_key;

SELECT COUNT(*) AS payments FROM payments;
```

The first insert returns the key; the retry returns nothing (the key exists), and there's still 1 payment. The server then looks up the stored result and returns it. Structura's [idempotent payments](https://himanshu-mamgain.github.io/structura/topic/payment-idempotency/?read) topic follows a whole payment through this.

## Mistakes to avoid

> ⚠️ **Read, compute in the app, write back**: the lost update. Update in one statement, or `SELECT … FOR UPDATE` first.

> ⚠️ **Long transactions**: they hold locks, block others, and stop VACUUM cleaning up (see [internals](/topics/internals)). Never wait for a user or a slow API inside one.

> ⚠️ **Serializable without retries**: conflicting transactions are cancelled by design. Wrap the transaction in a retry loop.

> ⚠️ **Locking rows in different orders in different places**: the recipe for deadlocks.

> ⚠️ **A migration with no `lock_timeout`**: one waiting `ALTER TABLE` makes every query on that table wait behind it.

> ⚠️ **A plain `CREATE INDEX` on a busy table**: it blocks all writes until it finishes. Use `CONCURRENTLY`.

> ⚠️ **`LOCK TABLE t` with no mode**: it takes ACCESS EXCLUSIVE and blocks even reads.

## Interview questions

**Q: What isolation level does Postgres use by default, and what can go wrong at it?**

Read Committed. Each statement sees data committed before it started, so reading the same row twice can give different values, new rows can appear, and read-then-write code can lose updates. Write skew is possible at every level except Serializable.

**Q: Two users buy the last item at the same time. How do you stop overselling?**

Do it in one conditional statement: `UPDATE products SET stock = stock - 1 WHERE id = ? AND stock > 0`, and check that one row was updated. Or lock the row with `SELECT … FOR UPDATE` before checking. A `CHECK (stock >= 0)` constraint is the safety net underneath.

**Q: Optimistic or pessimistic locking?**

Pessimistic (`FOR UPDATE`) holds a lock while you work: right for short transactions with real contention. Optimistic (a version column checked on write) holds nothing and detects conflicts at save time: right for long edits and rare conflicts, at the cost of asking the user to retry.

**Q: Does inserting an order block an update to its customer's row?**

Not a plain update. The foreign-key check takes `FOR KEY SHARE` on the customer row and the `UPDATE` takes `FOR NO KEY UPDATE`; those don't conflict. Only a `DELETE` or a change to the customer's `id` waits.

**Q: An `ALTER TABLE ADD COLUMN` takes milliseconds, yet the deploy took the site down. Why?**

It needs ACCESS EXCLUSIVE, so it waited behind a long query, and every new query on the table queued behind it until the connection pool ran out. Set `lock_timeout` and retry. Practise it: [the migration trap](/questions/lock-alter-table).

**Q: How do you make a payment API safe to retry?**

The client sends an idempotency key with each request; the server stores it under a unique constraint together with the result. A repeated key returns the stored result instead of charging again.
