use crate::state::AppState;
use axum::Router;

pub mod accounting;
pub mod common;
pub mod crm;
pub mod files;
pub mod fulfillment;
pub mod merchant;
pub mod orders;
pub mod paymongo;
pub mod platform;
pub mod purchasing;
pub mod reports;
pub mod returns;
pub mod storefront;
pub mod supplier;
pub mod subscriptions;
pub mod verification;
pub mod wms;

pub fn routes() -> Router<AppState> {
    Router::new().merge(platform::routes()).merge(orders::routes()).merge(paymongo::routes()).merge(merchant::routes()).merge(wms::routes()).merge(crm::routes()).merge(accounting::routes()).merge(reports::routes()).merge(files::routes()).merge(purchasing::routes()).merge(returns::routes()).merge(supplier::routes()).merge(verification::routes()).merge(subscriptions::routes()).merge(storefront::routes())
}
