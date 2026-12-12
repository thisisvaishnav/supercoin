use supercoin_paper_core::{
    Command, Engine, Event, Order, OrderKind, PriceTicks, QuantityLots, Rejection, Side, Status,
    Tick,
};

const BTC: &str = "BTCUSDT";
const ETH: &str = "ETHUSDT";

fn price(ticks: u64) -> PriceTicks {
    PriceTicks::new(ticks).unwrap()
}

fn lots() -> QuantityLots {
    QuantityLots::new(3).unwrap()
}

fn tick(market: &str, sequence: u64, ticks: u64) -> Command {
    Command::Tick(Tick {
        market: market.into(),
        sequence,
        price: price(ticks),
    })
}

fn order(id: u64, market: &str, side: Side, kind: OrderKind) -> Command {
    Command::Submit(Order {
        id,
        market: market.into(),
        side,
        quantity: lots(),
        kind,
    })
}

fn buy_limit(id: u64, ticks: u64) -> Command {
    order(id, BTC, Side::Buy, OrderKind::Limit(price(ticks)))
}

fn fill(id: u64, market: &str, side: Side, ticks: u64) -> Event {
    Event::Filled {
        order_id: id,
        market: market.into(),
        side,
        quantity: lots(),
        price: price(ticks),
    }
}

#[test]
fn replay_btc_limit_cross_duplicate_and_restart() {
    let opening = [tick(BTC, 1, 61_000), buy_limit(7, 60_000)];
    let crossing = tick(BTC, 2, 59_900);
    let mut before_restart = Engine::replay(opening.clone());
    assert_eq!(before_restart.status(7), Some(Status::Open));
    assert_eq!(
        before_restart.apply(crossing.clone()),
        [fill(7, BTC, Side::Buy, 60_000)]
    );

    let mut recovered_open = Engine::replay(opening.clone());
    assert_eq!(
        recovered_open.apply(crossing.clone()),
        [fill(7, BTC, Side::Buy, 60_000)]
    );

    let mut recovered_filled = Engine::replay(opening.into_iter().chain([crossing.clone()]));
    assert_eq!(recovered_filled.status(7), Some(Status::Filled));
    assert!(recovered_filled.apply(crossing).is_empty());
    assert!(recovered_filled.apply(tick(BTC, 1, 61_000)).is_empty());
    assert_eq!(
        recovered_filled.apply(order(8, BTC, Side::Buy, OrderKind::Market)),
        [fill(8, BTC, Side::Buy, 59_900)]
    );
    assert_eq!(
        recovered_filled.apply(buy_limit(7, 60_000)),
        [Event::Rejected {
            order_id: 7,
            reason: Rejection::DuplicateOrder
        }]
    );
}

#[test]
fn tick_preserves_arrival_order_without_matching_users() {
    let mut engine = Engine::replay([
        buy_limit(9, 60_000),
        buy_limit(2, 61_000),
        order(6, ETH, Side::Buy, OrderKind::Limit(price(2_000))),
    ]);
    assert_eq!(
        engine.apply(tick(BTC, 1, 59_000)),
        [
            fill(9, BTC, Side::Buy, 60_000),
            fill(2, BTC, Side::Buy, 61_000)
        ]
    );
    assert_eq!(engine.status(6), Some(Status::Open));
    assert_eq!(
        engine.apply(tick(ETH, 1, 2_000)),
        [fill(6, ETH, Side::Buy, 2_000)]
    );
}

#[test]
fn a_cancel_before_cross_prevents_a_fill_even_after_restart() {
    let mut engine = Engine::replay([buy_limit(7, 60_000), Command::Cancel(7)]);
    assert!(engine.apply(tick(BTC, 1, 60_000)).is_empty());
    assert_eq!(engine.status(7), Some(Status::Cancelled));
    assert_eq!(
        engine.apply(Command::Cancel(7)),
        [Event::Rejected {
            order_id: 7,
            reason: Rejection::OrderNotOpen
        }]
    );
}

#[test]
fn market_without_price_is_rejected_and_sell_limit_crosses_at_its_own_price() {
    let mut engine = Engine::default();
    assert_eq!(
        engine.apply(order(1, BTC, Side::Sell, OrderKind::Market)),
        [Event::Rejected {
            order_id: 1,
            reason: Rejection::NoPriceAvailable
        }]
    );
    assert_eq!(engine.status(1), None);
    assert_eq!(
        engine.apply(order(2, BTC, Side::Sell, OrderKind::Limit(price(61_000)))),
        [Event::Rested(2)]
    );
    assert!(engine.apply(tick(BTC, 1, 60_000)).is_empty());
    assert_eq!(
        engine.apply(tick(BTC, 2, 62_000)),
        [fill(2, BTC, Side::Sell, 61_000)]
    );
    assert_eq!(
        engine.apply(buy_limit(3, 63_000)),
        [fill(3, BTC, Side::Buy, 63_000)]
    );
    assert_eq!(
        engine.apply(order(1, BTC, Side::Sell, OrderKind::Market)),
        [fill(1, BTC, Side::Sell, 62_000)]
    );
}

#[test]
fn rejects_zero_ticks_and_lots() {
    assert!(PriceTicks::new(0).is_none());
    assert!(QuantityLots::new(0).is_none());
}
