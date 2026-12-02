//! "Excluir conta" com prazo: a conta fica inativa por 15 dias e só depois é apagada.
//! Entrar de novo dentro do prazo cancela o pedido.

use crate::App;
use std::sync::Arc;

/// Dias entre o pedido e a exclusão de verdade.
pub const GRACE_DAYS: i64 = 15;

/// Aviso da conta oficial quando a pessoa volta dentro do prazo.
pub const RESTORED: &str = "Que bom ter você de volta! O pedido para apagar a sua conta foi cancelado e ela foi restaurada: perfil, amigos e servidores continuam como estavam.";

/// A cada hora apaga de vez as contas com o prazo vencido.
pub fn spawn(app: &Arc<App>) {
    let weak = Arc::downgrade(app);
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(3600));
        loop {
            tick.tick().await;
            let Some(app) = weak.upgrade() else { break };
            erase_due(&app);
        }
    });
}

fn erase_due(app: &App) {
    let due = app.store.q().accounts_due_for_deletion();
    for id in &due {
        erase(app, id);
    }
    if !due.is_empty() {
        tracing::info!("{} conta(s) apagada(s) depois do prazo de {GRACE_DAYS} dias", due.len());
        app.sweep_uploads();
    }
}

/// Apaga a conta: sai dos servidores, perde os dados pessoais e some como "Conta apagada".
fn erase(app: &App, id: &str) {
    crate::admin::kick_out(app, id);
    let q = app.store.q();
    for server_id in q.server_ids_of(id) {
        crate::routes::remove_from_server(app, &q, &server_id, id);
    }
    q.anonymize_user(id);
    if let Some(user) = q.public_user(id) {
        app.to_users(&q.audience_of(id), "user:update", &user);
    }
}
