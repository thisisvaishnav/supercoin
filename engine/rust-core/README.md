# Supercoin paper engine: Rust core prototype

This crate is not wired into Redis, PostgreSQL, Binance or the API. The TypeScript engine remains the live implementation.

- Feed the core one ordered sequence of submit, cancel and oracle tick commands. Market orders use the latest accepted quote. Limits fill in full at their own limit price when the quote crosses, otherwise they rest. A tick visits crossing orders in arrival order within its market, as the current TypeScript implementation does. The core does not match users against one another.
- Quantities and prices use separate, positive integer lot/tick types. A future adapter must choose scales per market and validate decimal inputs at the boundary; the core never parses or rounds wire prices. An order without an available market price is rejected without recording the order ID. Accepted order IDs remain reserved for the life of the replay.
- Tick sequence numbers must be stable and increase within each market. Duplicate or older ticks are ignored. A fresh engine can replay the same ordered input log without exposing historical events again; it does not write that log or provide crash-safe delivery by itself.

Run from the repository root:

```sh
cargo test --offline --locked --manifest-path engine/rust-core/Cargo.toml
cargo clippy --offline --locked --manifest-path engine/rust-core/Cargo.toml --all-targets -- -D warnings
```

Next integration gate: replay the same recorded commands and ticks against both engines; compare fills, balances and positions. Keep Rust read-only until the adapters can commit fills, balances and order updates atomically, acknowledge only durable commands, and publish events idempotently. Account-level funding, refunds, positions/P&L, stale-quote handling, and bounded log retention are outside this crate.
