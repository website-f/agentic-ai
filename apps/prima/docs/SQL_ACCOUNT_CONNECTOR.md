# SQL Account office connector

Fauzan, 29 Nov 2026: "Can we tunnel to on premise server that host the sql?" Rules `FIN-SQLPOST` (Policy) and the
posting queue are in `docs/SQL_ACCOUNT_POSTING.md`. This page is the part that reaches SQL Account.

**Status: source only.** Built and tested against a fake SQL Account on a test machine. Not installed on any office PC,
not connected to any SQL Account book, and nothing has been posted.

## Upload file first, connector to see (Fauzan, 1 Dec 2026)

"Sql we use upload document first in test. But build connector to see also."

**Upload file (the test now).** Finance > Checks > SQL Account link > *Upload file for SQL Account*. Finance of the
company, the Finance Director or the CEO downloads the waiting payment vouchers or customer payments whose SQL Account
codes are checked and whose book is confirmed. Posting does not need to be switched on, and the download changes nothing
(it is logged as `finance.sqlpost.file`). Documents left out are listed with the reason.

1. Import the file into the SQL Account test (copy) book with SQL Account's own import. The columns follow SQL
   Account's document fields (DocDate, Code, CompanyName, Description, PaymentMethod, Amount, ChequeNumber, DocRef1,
   PaysDoc or KnockOffDoc, Book) and are TO CHECK against SQL's import template: match them once in the import screen.
   Prima's reference goes in DocRef1.
2. Paste SQL Account's listing back (document number, date, amount, reference). Each line whose reference is a waiting
   job's reference, with the same date and amount, marks that job *posted* with the SQL document number, so the
   connector never sends it later. A reference found twice (imported twice) or with another date or amount is listed
   for Finance to look at; nothing is marked. A voucher that pays a bill still needs its knock-off by hand.

**See the connector work.** `npm run demo:sql-connector` runs the real connector code against a pretend Prima and a
pretend SQL Account on any computer and prints each step: posting, a lost answer looked up by Prima's reference instead
of posted again, and the morning read-back. With `SQL_DEMO_URL`, `SQL_DEMO_ACCESS_KEY`, `SQL_DEMO_SECRET_KEY`,
`SQL_DEMO_REGION` and `SQL_DEMO_SERVICE` set on the office PC it posts the same three synthetic documents into SQL
support's sandbox or the copy book (never the real book), which is also the way to check the field names below.
Prima stays pretend in the demo; nothing reaches the real Prima.

## Why a connector and not a tunnel

SQL Account's own API (the "SQL API Service") runs on the PC that runs SQL Account. SQL's set-up page asks for a public
IP from the ISP and port 443 forwarded on the office router to that PC, which puts the accounting server on the internet.

The connector avoids that. It is a small program on the same PC (or another PC on the office network):

1. Every minute it calls Prima over HTTPS and asks for work. Prima never calls the office.
2. It posts each finished payment voucher or customer payment into SQL Account on the office network.
3. It tells Prima what SQL Account said: the document number, or the reason it was refused.

Nothing on the office router changes, and SQL Account needs no public address.

## What stays the same

- Prima still decides what may be posted: posting is off until `SQL_POSTING_ENABLED=true`, then per company and per
  document type, each switched by the Finance Director or the CEO with a reason, once the company's codes are checked.
- A job handed to the connector is marked *sending*. If the connector does not answer within 10 minutes, or answers
  that SQL Account did not confirm, Prima asks it to **look the document up by Prima's reference**. It is never posted a
  second time.
- A look-up marks the job posted **only when exactly one document in that job's book carries Prima's reference**
  (Fauzan, 29 Nov 2026). The connector drops every document whose reference field is not exactly Prima's reference, so
  a filter SQL Account ignores cannot pass off another document as ours, and it sends back every match with the count.
  No match, or more than one, goes to Finance for review (status *manual review*, with the document numbers found);
  nothing is sent again. A read-back by number keeps only the document with exactly that number.
- Network errors before SQL Account answered are tried again after 5, 15, 60 and 240 minutes and the next day.
- Each morning, documents posted before today are read back through the connector and compared (book, amount, date,
  codes); a difference is listed for Finance to explain and someone else to check.

## Set-up (IT, with the CEO's go-ahead for each step)

1. In Prima's API settings: `SQL_CONNECTOR_API_KEY` and `SQL_CONNECTOR_SIGNING_SECRET` (from Key Vault). In the app the
   CEO gives the system sign-in **SQL Account office connector** a company line for each company it posts for.
2. On the office PC: install the SQL API Service in SQL Account (Logon screen > gear > right-click the company database
   > Configure API Service > Install, then Start). Do **not** set up the port forwarding SQL's page describes.
3. In SQL Account make a limited API user for each book (Tools > Maintain User > New > API Secret Key > Generate) and
   keep the keys in Windows environment variables on that PC, never in a file.
4. Copy `apps/sql-connector` to the PC (Node.js 22), copy `connector.example.json` to `connector.json` and fill it in:
   each book name exactly as Prima names it, the SQL API address on the office network, the names of the key variables,
   and the region and service from SQL Account's *Test Connection > copy as cURL*. Set `PRIMA_URL`,
   `PRIMA_CONNECTOR_KEY` and `PRIMA_CONNECTOR_SECRET`.
5. Run it as a Windows service (`npm run build`, then `node dist/src/main.js connector.json`) that starts with the PC.

## To check with SQL support before the first post

The field reference is on SQL's wiki, which could not be read when this was written. Ask SQL support
(support@sql.com.my) for a sandbox book and keys, then check and correct in `apps/sql-connector/src/sql-account.ts`:

- the path of each document (default `/paymentvoucher` and `/customerpayment`; can be set per book in `connector.json`);
- the JSON field names (`toSql`), including the knock-off of a customer payment against its invoice;
- the field that keeps Prima's reference (default `docref1`), used to find a document after an unconfirmed post;
- how SQL Account answers a duplicate and a closed period.

Then, in the SQL Account test book, before live posting is switched on (Fauzan, 29 Nov 2026; tested only against a
fake SQL Account so far):

1. Post one synthetic payment voucher and one synthetic customer receipt, and read each back by number.
2. Stop the connector's answer after a post (for example pull the network cable after sending) and check Prima finds
   the document by its reference and marks it posted with the right number.
3. Look up a reference that is not there (Prima sends it to Finance) and, by hand, enter a second document with the
   same reference (Prima sends it to Finance with both numbers, and posts nothing).
4. Check that the reference filter really filters: the look-up answer must hold only documents with that reference.

Record each result in the results log of `docs/SQL_ACCOUNT_POSTING.md`. Live posting (`SQL_POSTING_ENABLED=true`)
stays off until all four pass, and goes to a copy book before any real book.

## Files

| Part | File |
| --- | --- |
| Prima: hand out work, take answers | `connectorNext`, `connectorReport` in `packages/core/src/finance-sql-posting.ts` |
| Prima: signed routes | `SqlConnectorController` in `apps/api/src/special-ops.controller.ts` (`/api/integrations/sql-connector/v1/next` and `/report`) |
| Office program | `apps/sql-connector` (not a workspace; `npm run test:sql-connector`) |
| Tests | `packages/core/test/sql-connector.test.ts`, `apps/api/test/sql-connector-pg.test.ts`, `apps/sql-connector/test/connector.test.ts` |
