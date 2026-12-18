//! Model endpoints: what the setup menu calls `company-<name>` providers, and the check that asks one for its models.

use std::sync::OnceLock;
use std::time::Duration;

use regex::Regex;
use serde_json::{Value, json};

use crate::config::ConfigDoc;
use crate::paths;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Endpoint {
    pub id: String,
    pub name: String,
    pub base_url: String,
    /// `settings.apiKeyHeader`, when the server takes the key in another header than `Authorization: Bearer`.
    pub header: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct RemoteModel {
    pub id: String,
    pub context: Option<u64>,
    pub vision: bool,
}

#[derive(Clone, Debug)]
pub struct Probe {
    pub models: Vec<RemoteModel>,
    pub header: Option<String>,
}

/// The endpoints in the config: providers using the OpenAI-compatible package with a base URL, as the setup menu
/// lists them.
pub fn list(doc: &ConfigDoc) -> Vec<Endpoint> {
    let providers = doc.get(&["providers"]).unwrap_or(Value::Null);
    let Some(map) = providers.as_object() else {
        return Vec::new();
    };
    map.iter()
        .filter_map(|(id, provider)| {
            let package = provider.get("package")?.as_str()?;
            if package != paths::COMPATIBLE_PACKAGE
                && package != format!("{}/responses", paths::COMPATIBLE_PACKAGE)
            {
                return None;
            }
            let base_url = provider.pointer("/settings/baseURL")?.as_str()?.to_string();
            let name = provider
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(id);
            let header = provider
                .pointer("/settings/apiKeyHeader")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty());
            Some(Endpoint {
                id: id.clone(),
                name: name.to_string(),
                base_url,
                header: header.map(str::to_string),
            })
        })
        .collect()
}

/// Writes an endpoint, adding the provider's package when it's new. Leaves its model overrides as they are.
pub fn save(doc: &mut ConfigDoc, endpoint: &Endpoint) {
    let id = endpoint.id.as_str();
    if doc.get(&["providers", id]).is_none() {
        doc.set(
            &["providers", id, "package"],
            json!(paths::COMPATIBLE_PACKAGE),
        );
        // Large local models can take a while to start answering a long prompt.
        doc.set(
            &["providers", id, "settings", "headerTimeout"],
            json!(600000),
        );
    }
    doc.set(&["providers", id, "name"], json!(endpoint.name.trim()));
    doc.set(
        &["providers", id, "settings", "baseURL"],
        json!(endpoint.base_url),
    );
    match &endpoint.header {
        Some(header) => doc.set(
            &["providers", id, "settings", "apiKeyHeader"],
            json!(header),
        ),
        None => doc.remove(&["providers", id, "settings", "apiKeyHeader"]),
    }
}

pub fn remove(doc: &mut ConfigDoc, id: &str) {
    doc.remove(&["providers", id]);
    if doc
        .get_str(&["model"])
        .is_some_and(|model| model.starts_with(&format!("{id}/")))
    {
        doc.remove(&["model"]);
    }
}

pub fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.trim().to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    out.trim_matches('-').to_string()
}

/// The provider ID for a name: the company policy allows `company-*` providers, so every endpoint gets that prefix.
pub fn provider_id(name: &str) -> String {
    let id = slug(name);
    if id.starts_with(paths::PROVIDER_PREFIX) {
        id
    } else {
        format!("{}{id}", paths::PROVIDER_PREFIX)
    }
}

/// A base URL ending in its API version, e.g. `http://host:8000/v1`; a bare host gets `/v1`.
pub fn normalize_url(value: &str) -> Option<String> {
    let trimmed = value.trim().trim_end_matches('/');
    let (scheme, rest) = trimmed.split_once("://")?;
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let host = host_of(trimmed)?;
    if host.is_empty() {
        return None;
    }
    if !rest.contains('/') {
        Some(format!("{trimmed}/v1"))
    } else {
        Some(trimmed.to_string())
    }
}

/// The host name in a URL, without port or brackets.
pub fn host_of(url: &str) -> Option<String> {
    let rest = url.split_once("://")?.1;
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit('@').next()?;
    if let Some(v6) = authority.strip_prefix('[') {
        return Some(v6.split(']').next()?.to_lowercase());
    }
    Some(authority.split(':').next()?.to_lowercase())
}

// Where a key can go, in the order they are tried: the OpenAI standard first, then the usual gateway headers.
const KEY_HEADERS: &[Option<&str>] = &[None, Some("api-key"), Some("x-api-key"), Some("apikey")];

/// Asks the endpoint for its model list. When the server refuses the key as `Authorization: Bearer`, the other
/// headers are tried, and the one it accepts is returned. Blocking: run it off the UI thread.
pub fn probe(base_url: &str, key: Option<&str>, header: Option<&str>) -> Result<Probe, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .http_status_as_error(false)
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .root_certs(ureq::tls::RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .into();
    let url = format!("{}/models", base_url.trim_end_matches('/'));
    let headers: Vec<Option<&str>> = match (key, header) {
        (None, _) => vec![None],
        // An edit that keeps the saved header tries it first.
        (Some(_), Some(saved)) => {
            let mut list = vec![Some(saved)];
            list.extend(KEY_HEADERS.iter().copied().filter(|h| *h != Some(saved)));
            list
        }
        (Some(_), None) => KEY_HEADERS.to_vec(),
    };
    for header in headers {
        let mut request = agent.get(&url).header("accept", "application/json");
        if let Some(key) = key {
            request = match header {
                Some(name) => request.header(name, key),
                None => request.header("authorization", &format!("Bearer {key}")),
            };
        }
        let mut response = request
            .call()
            .map_err(|err| format!("Could not reach {base_url}: {}", describe(&err)))?;
        let status = response.status().as_u16();
        if status == 401 || status == 403 {
            continue;
        }
        if !(200..300).contains(&status) {
            return Err(format!("The server answered HTTP {status} for {url}."));
        }
        let body: Value = response
            .body_mut()
            .with_config()
            .limit(16 * 1024 * 1024)
            .read_json()
            .map_err(|_| "The server's /models answer is not JSON.".to_string())?;
        if !body.get("data").is_some_and(Value::is_array) {
            return Err("The server's /models answer is not a model list.".into());
        }
        return Ok(Probe {
            models: parse(&body),
            header: header.map(str::to_string),
        });
    }
    Err(if key.is_some() {
        "The server refused the API key in every header tried (Authorization: Bearer, api-key, x-api-key, apikey)."
            .into()
    } else {
        "The server needs an API key.".into()
    })
}

fn describe(err: &ureq::Error) -> String {
    match err {
        ureq::Error::Timeout(_) => "no answer within 15 seconds".into(),
        ureq::Error::HostNotFound => "the host name was not found".into(),
        ureq::Error::Io(io) => io.to_string(),
        other => other.to_string(),
    }
}

fn vision_name() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(^|[^a-z])(vl|vlm|vision|llava|pixtral|omni|internvl|minicpm-?v|molmo|idefics|glm-?4\.?\d*v|cogvlm|gemma-?3|llama-?4|mistral-small-3|kimi-vl|ui-tars)([^a-z]|$)")
            .expect("valid regex")
    })
}

fn not_chat() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(embed|rerank|whisper|(^|[^a-z])tts([^a-z]|$)|speech|transcri|dall-?e|stable-?diffusion|flux|clip)")
            .expect("valid regex")
    })
}

/// Whether a model or endpoint name looks like it reads images, as RockyCode guesses it.
pub fn looks_like_vision(name: &str) -> bool {
    vision_name().is_match(name)
}

/// The chat models in an OpenAI-style `GET /models` answer, read the way RockyCode reads them.
pub fn parse(body: &Value) -> Vec<RemoteModel> {
    let Some(data) = body.get("data").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut models: Vec<RemoteModel> = data
        .iter()
        .filter_map(|item| {
            let id = item.get("id")?.as_str().filter(|id| !id.is_empty())?;
            if not_chat().is_match(id) {
                return None;
            }
            if item.get("type").and_then(Value::as_str).is_some_and(|t| {
                let t = t.to_lowercase();
                t.contains("embed") || t.contains("rerank")
            }) {
                return None;
            }
            let context = [
                item.get("max_model_len"),
                item.get("context_length"),
                item.get("max_context_length"),
                item.get("context_window"),
                item.get("max_input_tokens"),
                item.pointer("/meta/n_ctx_train"),
            ]
            .into_iter()
            .flatten()
            .find_map(|v| v.as_u64().filter(|n| *n > 0));
            let modalities: Vec<&Value> = [
                item.get("input_modalities"),
                item.pointer("/architecture/input_modalities"),
                item.pointer("/modalities/input"),
            ]
            .into_iter()
            .flatten()
            .filter_map(Value::as_array)
            .flatten()
            .collect();
            let vision = item.pointer("/capabilities/vision") == Some(&Value::Bool(true))
                || modalities.iter().any(|m| m.as_str() == Some("image"))
                || looks_like_vision(id);
            Some(RemoteModel {
                id: id.to_string(),
                context,
                vision,
            })
        })
        .collect();
    models.sort_by(|a, b| a.id.cmp(&b.id));
    models
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_urls() {
        assert_eq!(provider_id("My LLM"), "company-my-llm");
        assert_eq!(provider_id("company-vlm"), "company-vlm");
        assert_eq!(
            normalize_url("http://10.0.0.21:8000").unwrap(),
            "http://10.0.0.21:8000/v1"
        );
        assert_eq!(
            normalize_url("https://llm.corp/api/v1/").unwrap(),
            "https://llm.corp/api/v1"
        );
        assert!(normalize_url("ftp://x").is_none());
        assert!(normalize_url("10.0.0.1").is_none());
        assert_eq!(host_of("http://[fd00::1]:8000/v1").unwrap(), "fd00::1");
        assert_eq!(host_of("https://user@LLM.corp:443/v1").unwrap(), "llm.corp");
    }

    #[test]
    fn reads_vllm_and_skips_embeddings() {
        let body = json!({"data": [
            {"id": "Qwen3.5-122B-A10B", "max_model_len": 131072},
            {"id": "Qwen2.5-VL-72B-Instruct"},
            {"id": "bge-embed-large"},
        ]});
        let models = parse(&body);
        assert_eq!(models.len(), 2);
        assert_eq!(models[1].context, Some(131072));
        assert!(models[0].vision);
        assert!(!models[1].vision);
    }
}
