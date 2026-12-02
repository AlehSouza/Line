//! Termos proibidos (cadastrados no painel admin): nomes, @, apelidos, nomes de servidor, emails e senhas
//! que contenham um deles são recusados. A comparação ignora maiúsculas, acentos, espaços, pontuação e
//! as trocas comuns de letra por número ("h1tl3r", "h.i.t.l.e.r" e "Hítler" batem com "hitler").
//! A lista fica em memória (carregada do banco ao subir e a cada mudança no painel), então checar não
//! abre o banco: dá para chamar com ou sem um `q` aberto.
use crate::errors::{ApiResult, validation};
use std::sync::RwLock;

#[derive(Clone, Copy, PartialEq)]
pub enum Field {
    /// Nome de exibição, @, apelido, nome de servidor/canal.
    Name,
    Email,
    Password,
    /// Bio, status, pronomes: só os termos marcados para "tudo".
    Text,
}

struct Term {
    norm: String,
    scope: String,
}

#[derive(Default)]
pub struct Blocklist(RwLock<Vec<Term>>);

/// Minúsculas, sem acentos, números trocados por letras e só [a-z].
pub fn normalize(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.to_lowercase().chars() {
        let c = match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' | 'å' | '4' | '@' => 'a',
            'é' | 'è' | 'ê' | 'ë' | '3' | '€' => 'e',
            'í' | 'ì' | 'î' | 'ï' | '1' | '!' | '|' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' | '0' | 'ø' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            'ý' | 'ÿ' => 'y',
            '5' | '$' => 's',
            '7' => 't',
            '8' => 'b',
            '9' => 'g',
            '2' => 'z',
            '6' => 'g',
            c => c,
        };
        if c.is_ascii_lowercase() {
            out.push(c);
        }
    }
    out
}

fn applies(scope: &str, field: Field) -> bool {
    match field {
        Field::Name => scope == "names" || scope == "all",
        Field::Email => scope == "emails" || scope == "all",
        Field::Password => scope == "passwords" || scope == "all",
        Field::Text => scope == "all",
    }
}

impl Blocklist {
    /// (termo, escopo) de cada linha de blocked_terms.
    pub fn load(&self, terms: Vec<(String, String)>) {
        let list = terms
            .into_iter()
            .map(|(t, scope)| Term {
                norm: normalize(&t),
                scope,
            })
            .filter(|t| t.norm.len() >= 3)
            .collect();
        *self.0.write().unwrap_or_else(|e| e.into_inner()) = list;
    }

    /// O texto contém algum termo proibido para esse tipo de campo?
    pub fn hits(&self, text: &str, field: Field) -> bool {
        let n = normalize(text);
        if n.is_empty() {
            return false;
        }
        self.0
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .any(|t| applies(&t.scope, field) && n.contains(&t.norm))
    }

    /// Erro pronto para o app (não diz qual termo bateu).
    pub fn check(&self, text: &str, field: Field) -> ApiResult<()> {
        if !self.hits(text, field) {
            return Ok(());
        }
        Err(validation(match field {
            Field::Name => "Esse nome não é permitido no Line. Escolha outro.",
            Field::Email => "Esse email não pode ser usado no Line.",
            Field::Password => "Essa senha não é permitida. Escolha outra.",
            Field::Text => "Esse texto tem um termo que não é permitido no Line.",
        }))
    }
}

/// Testa um termo novo contra um texto (prévia do painel, sem mexer na lista).
pub fn matches(term: &str, text: &str) -> bool {
    let t = normalize(term);
    t.len() >= 3 && normalize(text).contains(&t)
}
