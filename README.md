<img src="erp/src/assets/brand/heatsynq-icon-128.png" alt="HeatSynQ" width="64" height="64">

# HeatSynQ

HeatSynQ is a self-hosted business system for commercial heat-treating shops. It follows a job
from the quote to the paid invoice: orders and travelers, certifications, shipping, invoicing,
receivables and month-end close, all in one place on your own server.

## What you can do with it

- **Quote and take orders.** Keep customers and parts with their own process steps, quote work,
  turn quotes into orders and split orders into loads.
- **Run the paperwork.** Print travelers, certifications, shippers and bills of
  lading from document templates you can edit and version.
- **Ship and bill.** Record shipments, then invoice them with credits, surcharges and payments.
- **Close the month.** Track receivables and aging, send statements, close the period and export
  a summary to your general ledger.
- **Stay in control.** Role-based permissions, a history of changes to business records, reports,
  backups and a separate practice copy for training.

HeatSynQ does not do scheduling, equipment integration, inventory or shop-floor tracking. Broader
recipe and barcode features and an outside integration endpoint are future work, not features
today. The [domain contracts](docs/specs/domain-contracts.md) say exactly what is in scope.

## Try it

You need Node.js (the version in [`.nvmrc`](.nvmrc)), npm and PostgreSQL 18. HeatSynQ is
distributed as source: you build it from this checkout.

1. Follow the [development setup](erp/README.md#fresh-installation) to create an empty
   database, set it up and start the app.
2. Sign in as `admin` with the one-time password the setup prints, and change it.
3. Read [Getting around](docs/manual/01-getting-around.md) in the user manual.

To run it for a shop, follow the [shop-server guide](erp/README.md#production-single-box-on-the-shop-network).
Change the example database credentials and session secret before anyone else can reach it.

## Documentation

| | |
|---|---|
| [User manual](docs/manual/README.md) | Day-to-day work, with fictional example data. Also available as a [single HTML file](erp/public/manual.html) to download and open offline. |
| [Installation and operations](erp/README.md) | Setup, the shop server, backups, restore and updates |
| [Documentation index](docs/README.md) | Every guide, by task |
| [Contributing](CONTRIBUTING.md) | How to propose and test a change |
| [Codebase map](docs/codebase-map.md) | Where things live in the source |

## Help and feedback

HeatSynQ's home is `CoJoA13/HeatSynQ-public` on GitHub. Its [wiki](https://github.com/CoJoA13/HeatSynQ-public/wiki)
is a map of every guide.

Report bugs and suggest improvements in the [issue tracker](https://github.com/CoJoA13/HeatSynQ-public/issues).
Report security problems privately as described in [SECURITY.md](SECURITY.md).

## License

Copyright 2026 Colton Jones. HeatSynQ's original code and documentation are licensed
under [Apache-2.0](LICENSE). Keep [NOTICE](NOTICE) and the
[third-party notices](THIRD_PARTY_NOTICES.md), including bundled font licenses, with any copy.
