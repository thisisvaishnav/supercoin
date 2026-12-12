//! Deterministic, in-memory paper fills against an external price oracle.

use std::collections::HashMap;
use std::num::NonZeroU64;

pub type OrderId = u64;

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct PriceTicks(NonZeroU64);

impl PriceTicks {
    pub fn new(ticks: u64) -> Option<Self> {
        NonZeroU64::new(ticks).map(Self)
    }

    pub fn get(self) -> u64 {
        self.0.get()
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct QuantityLots(NonZeroU64);

impl QuantityLots {
    pub fn new(lots: u64) -> Option<Self> {
        NonZeroU64::new(lots).map(Self)
    }

    pub fn get(self) -> u64 {
        self.0.get()
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Side {
    Buy,
    Sell,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OrderKind {
    Market,
    Limit(PriceTicks),
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub id: OrderId,
    pub market: String,
    pub side: Side,
    pub quantity: QuantityLots,
    pub kind: OrderKind,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tick {
    pub market: String,
    /// Monotonically increasing per market. Stable when the same input is replayed.
    pub sequence: u64,
    pub price: PriceTicks,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Command {
    Submit(Order),
    Cancel(OrderId),
    Tick(Tick),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    Open,
    Filled,
    Cancelled,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Rejection {
    NoPriceAvailable,
    DuplicateOrder,
    OrderNotOpen,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Event {
    Rested(OrderId),
    Filled {
        order_id: OrderId,
        market: String,
        side: Side,
        quantity: QuantityLots,
        price: PriceTicks,
    },
    Cancelled(OrderId),
    Rejected {
        order_id: OrderId,
        reason: Rejection,
    },
}

struct Resting {
    id: OrderId,
    side: Side,
    quantity: QuantityLots,
    limit: PriceTicks,
}

#[derive(Default)]
pub struct Engine {
    quotes: HashMap<String, (u64, PriceTicks)>,
    resting_by_market: HashMap<String, Vec<Resting>>,
    orders: HashMap<OrderId, (Status, String)>,
}

impl Engine {
    /// Rebuild from the complete ordered input log without re-emitting historical events.
    pub fn replay(commands: impl IntoIterator<Item = Command>) -> Self {
        let mut engine = Self::default();
        for command in commands {
            engine.apply(command);
        }
        engine
    }

    pub fn status(&self, id: OrderId) -> Option<Status> {
        self.orders.get(&id).map(|(status, _)| *status)
    }

    pub fn apply(&mut self, command: Command) -> Vec<Event> {
        match command {
            Command::Submit(order) => vec![self.submit(order)],
            Command::Cancel(id) => vec![self.cancel(id)],
            Command::Tick(tick) => self.tick(tick),
        }
    }

    fn submit(&mut self, order: Order) -> Event {
        if self.orders.contains_key(&order.id) {
            return reject(order.id, Rejection::DuplicateOrder);
        }
        let price = self.quotes.get(&order.market).map(|(_, price)| *price);
        let fill_price = match (order.kind, price) {
            (OrderKind::Market, Some(price)) => price,
            (OrderKind::Market, None) => return reject(order.id, Rejection::NoPriceAvailable),
            (OrderKind::Limit(limit), Some(price)) if crosses(order.side, limit, price) => limit,
            (OrderKind::Limit(limit), _) => {
                self.orders
                    .insert(order.id, (Status::Open, order.market.clone()));
                self.resting_by_market
                    .entry(order.market)
                    .or_default()
                    .push(Resting {
                        id: order.id,
                        side: order.side,
                        quantity: order.quantity,
                        limit,
                    });
                return Event::Rested(order.id);
            }
        };
        self.orders
            .insert(order.id, (Status::Filled, order.market.clone()));
        Event::Filled {
            order_id: order.id,
            market: order.market,
            side: order.side,
            quantity: order.quantity,
            price: fill_price,
        }
    }

    fn cancel(&mut self, id: OrderId) -> Event {
        let Some((status, market)) = self.orders.get_mut(&id) else {
            return reject(id, Rejection::OrderNotOpen);
        };
        if *status != Status::Open {
            return reject(id, Rejection::OrderNotOpen);
        }
        if let Some(resting) = self.resting_by_market.get_mut(market) {
            resting.retain(|order| order.id != id);
            if resting.is_empty() {
                self.resting_by_market.remove(market);
            }
        }
        *status = Status::Cancelled;
        Event::Cancelled(id)
    }

    fn tick(&mut self, tick: Tick) -> Vec<Event> {
        if self
            .quotes
            .get(&tick.market)
            .is_some_and(|(sequence, _)| *sequence >= tick.sequence)
        {
            return Vec::new();
        }
        self.quotes
            .insert(tick.market.clone(), (tick.sequence, tick.price));
        let mut events = Vec::new();
        if let Some(resting) = self.resting_by_market.get_mut(&tick.market) {
            resting.retain(|order| {
                if !crosses(order.side, order.limit, tick.price) {
                    return true;
                }
                self.orders
                    .get_mut(&order.id)
                    .expect("resting order has a status")
                    .0 = Status::Filled;
                events.push(Event::Filled {
                    order_id: order.id,
                    market: tick.market.clone(),
                    side: order.side,
                    quantity: order.quantity,
                    price: order.limit,
                });
                false
            });
            if resting.is_empty() {
                self.resting_by_market.remove(&tick.market);
            }
        }
        events
    }
}

fn crosses(side: Side, limit: PriceTicks, quote: PriceTicks) -> bool {
    match side {
        Side::Buy => quote <= limit,
        Side::Sell => quote >= limit,
    }
}

fn reject(order_id: OrderId, reason: Rejection) -> Event {
    Event::Rejected { order_id, reason }
}
