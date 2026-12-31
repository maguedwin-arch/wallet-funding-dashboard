# Wallet Funding Dashboard

Estimate how much to add to a payout wallet for the next funding cycle. This browser app reads a CSV, removes duplicate transactions, groups likely retries and shows how a reserve changes the opening balance. It runs offline with no sign-in, build step or external libraries.

## Try the dashboard

1. On GitHub, select **Code → Download ZIP** and extract the folder.
2. Open **`index.html`** in a modern browser. Keep both JavaScript files and the stylesheet beside it.
3. Choose **Load sample data**. All examples are synthetic.
4. Set **Available balance** to **3,000**. With the default seven-day cycle and 20% reserve, the estimated top-up falls from **USD 9,081.60** to **USD 6,081.60**.
5. Switch **Demand basis** to **Include unrecovered cases** to see how missed payouts could change the estimate.

### What the sample shows

| Measure | Result |
| --- | ---: |
| Input rows | 501 |
| Duplicates removed | 9 |
| Successful payouts | 421 |
| Failed attempts | 71 |
| Successful payout value | USD 99,317.00 |
| Demand over the last seven days, successes only | USD 7,568.00 |
| Reserve at 20% | USD 1,513.60 |

## Bring your own data

Use **Download sample CSV** for a working template. Import a UTF-8, comma-separated report and check the column mapping. Use an anonymous, stable sender identifier. Omit names, phone numbers, account numbers and other personal information.

| CSV column | Example | Purpose |
| --- | --- | --- |
| Channel | North | Separates payout channels. Channel names are case-sensitive. |
| Sender ID | Group-4 | Groups possible retries for one sender. |
| Currency | USD | Keeps different currencies separate. No exchange rates are applied. |
| Amount | 120.50 | Positive payout value in the selected currency. |
| Status | SUCCESS | Identifies a successful or failed attempt. |
| Date created | 2025-01-15T09:30:00Z | Determines the day and retry order. |
| Transaction ID | DEMO-123 | Optional, recommended. Unique within a currency. |
| Date modified | 2025-01-15T09:32:00Z | Optional. The latest final version wins. |
| External ref | ORDER-9 | Optional. Helps match exact duplicates when an ID is absent. |

Use ISO dates or timestamps. Dates without a time or offset use UTC. Success statuses include `SUCCESS`, `SUCCEEDED`, `COMPLETE` and `COMPLETED`. Failure statuses include `FAILED`, `FAILURE`, `DECLINED`, `REJECTED`, `CANCELLED` and `CANCELED`. Other statuses are counted separately.

## How the estimates work

- **Duplicates.** For a repeated transaction ID in the same currency, the latest update wins. Without an ID, the app compares currency, external reference, channel, sender, amount and exact creation time. The audit shows up to 500 removed rows.
- **Retry recovery.** A later attempt can match the most recent open case for the same sender, channel and currency. It must be within the time window of the last attempt and within the selected percentage of the larger amount. A success closes one case. Matching is approximate, especially near the reporting boundaries.
- **Daily average.** The selected window includes zero-activity days and stops at the selected start date. Optional unrecovered demand adds the first amount of each open case once.
- **Funding.** Multiply daily average demand by cycle days, then add the reserve percentage. Subtract the available balance and floor the result at zero. Rates and reserve settings are illustrative. This tool cannot transfer funds.
- **Annual view.** The year, currency and channel determine the annual scope independently of the funding dates. Week 52 includes the remaining days of the calendar year. Monthly and quarterly summaries use actual calendar boundaries.

## Privacy and development

The app processes files in memory without sending the data over the network. Use **Clear report** when finished. Downloaded CSVs remain on your device. Keep transaction exports out of version control. The ignore file is a precaution and cannot protect files you upload manually.

Run the calculation tests with Node.js 20 or later.

```sh
node --test analytics.test.js
```

The core calculations live in `analytics.js`. The controls, demo generator, charts and exports live in `app.js`. The optional Render configuration publishes only the four static application files.
