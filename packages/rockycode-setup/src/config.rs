//! The user's global config file, edited in place: comments, order and formatting the user wrote stay as they were,
//! like the `rockycode setup` menu's edits.

use std::fs;
use std::path::{Path, PathBuf};

use jsonc_parser::ParseOptions;
use jsonc_parser::cst::{CstInputValue, CstObject, CstRootNode};
use serde_json::Value;

pub struct ConfigDoc {
    pub path: PathBuf,
    root: CstRootNode,
    saved: String,
    /// Why the file could not be read; the app then edits nothing but the raw text.
    pub error: Option<String>,
}

impl ConfigDoc {
    pub fn load(path: PathBuf) -> Self {
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => String::new(),
            Err(err) => {
                return Self::broken(
                    path,
                    String::new(),
                    format!("Could not read the file: {err}"),
                );
            }
        };
        Self::from_text(path, text)
    }

    pub fn from_text(path: PathBuf, text: String) -> Self {
        let source = if text.trim().is_empty() {
            "{}\n".to_string()
        } else {
            text.clone()
        };
        match CstRootNode::parse(&source, &ParseOptions::default()) {
            Ok(root) => {
                if root
                    .value()
                    .is_some_and(|value| value.as_object().is_none())
                {
                    return Self::broken(
                        path,
                        text,
                        "The file does not hold a JSON object.".into(),
                    );
                }
                Self {
                    path,
                    root,
                    saved: text,
                    error: None,
                }
            }
            Err(err) => Self::broken(path, text, format!("The file is not valid JSON: {err}")),
        }
    }

    fn broken(path: PathBuf, text: String, error: String) -> Self {
        let root = CstRootNode::parse("{}", &ParseOptions::default()).expect("empty object parses");
        Self {
            path,
            root,
            saved: text,
            error: Some(error),
        }
    }

    pub fn text(&self) -> String {
        if self.error.is_some() {
            return self.saved.clone();
        }
        let text = self.root.to_string();
        if text.ends_with('\n') {
            text
        } else {
            format!("{text}\n")
        }
    }

    pub fn dirty(&self) -> bool {
        self.error.is_none() && normalize(&self.text()) != normalize(&self.saved)
    }

    pub fn value(&self) -> Value {
        if self.error.is_some() {
            return Value::Object(Default::default());
        }
        self.root
            .to_serde_value()
            .unwrap_or(Value::Object(Default::default()))
    }

    pub fn get(&self, path: &[&str]) -> Option<Value> {
        let mut current = self.value();
        for key in path {
            current = current.get(*key)?.clone();
        }
        Some(current)
    }

    pub fn get_str(&self, path: &[&str]) -> Option<String> {
        self.get(path).and_then(|v| v.as_str().map(str::to_string))
    }

    /// Sets a value, creating the objects on the way. `Value::Null` stays a JSON `null`; use [`Self::remove`] to drop
    /// a key.
    pub fn set(&mut self, path: &[&str], value: Value) {
        if self.error.is_some() || path.is_empty() {
            return;
        }
        if self.get(path).as_ref() == Some(&value) {
            return;
        }
        let (last, parents) = path.split_last().expect("path is not empty");
        let object = self.object_at(parents);
        match object.get(last) {
            Some(prop) => prop.set_value(input(&value)),
            None => {
                object.append(last, input(&value));
            }
        }
    }

    /// Sets a string, or removes the key when the string is empty.
    pub fn set_str(&mut self, path: &[&str], value: &str) {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            self.remove(path)
        } else {
            self.set(path, Value::String(trimmed.to_string()))
        }
    }

    pub fn remove(&mut self, path: &[&str]) {
        if self.error.is_some() || self.get(path).is_none() {
            return;
        }
        let (last, parents) = path.split_last().expect("path is not empty");
        let mut object = match self.root.object_value() {
            Some(object) => object,
            None => return,
        };
        for key in parents {
            object = match object.object_value(key) {
                Some(next) => next,
                None => return,
            };
        }
        if let Some(prop) = object.get(last) {
            prop.remove();
        }
        // Drop objects the removal left empty, so the file doesn't fill with `{}`.
        if !parents.is_empty()
            && self
                .get(parents)
                .is_some_and(|v| v.as_object().is_some_and(|o| o.is_empty()))
        {
            self.remove(parents);
        }
    }

    fn object_at(&mut self, path: &[&str]) -> CstObject {
        let mut object = self.root.object_value_or_set();
        for key in path {
            object = object.object_value_or_set(key);
        }
        object
    }

    /// Replaces the whole text, as typed in the raw editor. Fails without changing anything when it doesn't parse.
    pub fn replace_text(&mut self, text: &str) -> Result<(), String> {
        let next = Self::from_text(self.path.clone(), text.to_string());
        if let Some(error) = next.error {
            return Err(error);
        }
        self.root = next.root;
        self.error = None;
        Ok(())
    }

    pub fn reload(&mut self) {
        *self = Self::load(self.path.clone());
    }

    pub fn save(&mut self) -> std::io::Result<()> {
        if self.error.is_some() {
            return Ok(());
        }
        let text = self.text();
        write_atomic(&self.path, &text)?;
        self.saved = text;
        Ok(())
    }
}

/// Text compared for unsaved changes: a missing or empty file is the same as `{}`.
fn normalize(text: &str) -> &str {
    let text = text.trim();
    if text.is_empty() { "{}" } else { text }
}

/// Writes through a temporary file beside the target, so a crash never leaves half a config.
pub fn write_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let temp = path.with_extension("rockycode-setup.tmp");
    fs::write(&temp, text)?;
    fs::rename(&temp, path).inspect_err(|_| {
        let _ = fs::remove_file(&temp);
    })
}

fn input(value: &Value) -> CstInputValue {
    match value {
        Value::Null => CstInputValue::Null,
        Value::Bool(b) => CstInputValue::Bool(*b),
        Value::Number(n) => CstInputValue::Number(n.to_string()),
        Value::String(s) => CstInputValue::String(s.clone()),
        Value::Array(items) => CstInputValue::Array(items.iter().map(input).collect()),
        Value::Object(map) => {
            CstInputValue::Object(map.iter().map(|(k, v)| (k.clone(), input(v))).collect())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn doc(text: &str) -> ConfigDoc {
        ConfigDoc::from_text(PathBuf::from("test.json"), text.to_string())
    }

    #[test]
    fn keeps_comments_when_editing() {
        let mut d = doc("{\n  // my model\n  \"model\": \"a/b\",\n  \"share\": \"disabled\",\n}\n");
        d.set(&["model"], json!("company-llm/x"));
        d.set(
            &["providers", "company-llm", "settings", "baseURL"],
            json!("http://10.0.0.1:8000/v1"),
        );
        let text = d.text();
        assert!(text.contains("// my model"));
        assert!(text.contains("\"company-llm/x\""));
        assert_eq!(
            d.get_str(&["providers", "company-llm", "settings", "baseURL"])
                .unwrap(),
            "http://10.0.0.1:8000/v1"
        );
        assert!(d.dirty());
    }

    #[test]
    fn removes_and_prunes_empty_objects() {
        let mut d = doc("{\"experimental\": {\"image_describe\": false}, \"model\": \"x/y\"}");
        d.remove(&["experimental", "image_describe"]);
        assert!(d.get(&["experimental"]).is_none());
        assert_eq!(d.get_str(&["model"]).unwrap(), "x/y");
    }

    #[test]
    fn starts_from_an_empty_file() {
        let mut d = doc("");
        d.set(&["username"], json!("vineet"));
        assert_eq!(d.value(), json!({"username": "vineet"}));
    }

    #[test]
    fn refuses_broken_text() {
        let d = doc("{ \"model\": ");
        assert!(d.error.is_some());
        let mut ok = doc("{}");
        assert!(ok.replace_text("{ nope").is_err());
        assert!(ok.replace_text("{\"a\": 1}").is_ok());
        assert_eq!(ok.value(), json!({"a": 1}));
    }
}
