//! Aba "Estatísticas" das configurações do servidor: só o dono vê.
use crate::App;
use crate::errors::*;
use crate::routes::Me;
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use std::sync::Arc;

pub fn router() -> Router<Arc<App>> {
    Router::new().route("/servers/{id}/stats", get(stats))
}

#[derive(Deserialize)]
struct StatsQuery {
    days: Option<i64>,
    tz: Option<i64>,
}

async fn stats(
    State(app): State<Arc<App>>,
    Me(me): Me,
    Path(id): Path<String>,
    Query(query): Query<StatsQuery>,
) -> ApiResult<Response> {
    let q = app.store.q();
    let server = q.server(&id).ok_or_else(|| not_found("Servidor"))?;
    if server.owner_id != me {
        return Err(forbidden("Só o dono do servidor vê as estatísticas"));
    }
    let days = query.days.unwrap_or(30).clamp(1, 365);
    let tz = query.tz.unwrap_or(-180).clamp(-14 * 60, 14 * 60);
    Ok(Json(q.server_stats(&id, days, tz)).into_response())
}
