use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{Map, Value};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SafetyLevel {
    Safe,
    Write,
    Destructive,
}

#[derive(Debug, Clone)]
pub struct SafetyAnalysis {
    pub level: SafetyLevel,
    pub reason: Option<String>,
}

static LINE_COMMENT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"--[^\n]*").unwrap());
static BLOCK_COMMENT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)/\*.*?\*/").unwrap());
static SQL_STR_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"'(?:''|[^'])*'").unwrap());
static WS_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());

static DROP_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\bDROP\s+(TABLE|DATABASE|SCHEMA|VIEW|INDEX|MATERIALIZED\s+VIEW|FUNCTION|ROLE)\b")
        .unwrap()
});
static TRUNCATE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\bTRUNCATE\b").unwrap());
static DELETE_FROM_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\bDELETE\s+FROM\b").unwrap());
static UPDATE_SET_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)\bUPDATE\s+\S+.*\bSET\b").unwrap());
static WHERE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\bWHERE\b").unwrap());
static ALTER_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\bALTER\s+(TABLE|DATABASE|SCHEMA)\b").unwrap());
static WRITE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"\b(INSERT|UPDATE|DELETE|CREATE|MERGE|GRANT|REVOKE)\b").unwrap());

fn strip_sql_comments_and_strings(sql: &str) -> String {
    let s = LINE_COMMENT_RE.replace_all(sql, " ");
    let s = BLOCK_COMMENT_RE.replace_all(&s, " ");
    let s = SQL_STR_RE.replace_all(&s, "''");
    WS_RE.replace_all(&s, " ").trim().to_string()
}

pub fn analyze_sql_safety(sql: &str) -> SafetyAnalysis {
    let upper = strip_sql_comments_and_strings(sql).to_uppercase();
    if upper.is_empty() {
        return SafetyAnalysis {
            level: SafetyLevel::Safe,
            reason: None,
        };
    }

    if DROP_RE.is_match(&upper) {
        return SafetyAnalysis {
            level: SafetyLevel::Destructive,
            reason: Some("Statement drops database objects (DROP). Confirm before running.".into()),
        };
    }

    if TRUNCATE_RE.is_match(&upper) {
        return SafetyAnalysis {
            level: SafetyLevel::Destructive,
            reason: Some(
                "TRUNCATE permanently removes all rows from the table. Confirm before running."
                    .into(),
            ),
        };
    }

    if DELETE_FROM_RE.is_match(&upper) && !WHERE_RE.is_match(&upper) {
        return SafetyAnalysis {
            level: SafetyLevel::Destructive,
            reason: Some("DELETE without a WHERE clause will remove every row in the table.".into()),
        };
    }

    if UPDATE_SET_RE.is_match(&upper) && !WHERE_RE.is_match(&upper) {
        return SafetyAnalysis {
            level: SafetyLevel::Destructive,
            reason: Some("UPDATE without a WHERE clause will modify every row in the table.".into()),
        };
    }

    if ALTER_RE.is_match(&upper) {
        return SafetyAnalysis {
            level: SafetyLevel::Destructive,
            reason: Some(
                "ALTER statement changes database schema structure. Confirm before running.".into(),
            ),
        };
    }

    if WRITE_RE.is_match(&upper) {
        return SafetyAnalysis {
            level: SafetyLevel::Write,
            reason: Some("Statement mutates data or schema.".into()),
        };
    }

    SafetyAnalysis {
        level: SafetyLevel::Safe,
        reason: None,
    }
}

pub fn analyze_mongo_safety(
    operation: &str,
    filter: Option<&Map<String, Value>>,
    pipeline: Option<&[Map<String, Value>]>,
) -> SafetyAnalysis {
    match operation {
        "find" | "count" | "distinct" => SafetyAnalysis {
            level: SafetyLevel::Safe,
            reason: None,
        },
        "aggregate" => {
            let has_write = pipeline
                .unwrap_or(&[])
                .iter()
                .any(|s| s.contains_key("$out") || s.contains_key("$merge"));
            if has_write {
                SafetyAnalysis {
                    level: SafetyLevel::Destructive,
                    reason: Some(
                        "Aggregation pipeline contains $out or $merge, which writes to or replaces a collection."
                            .into(),
                    ),
                }
            } else {
                SafetyAnalysis {
                    level: SafetyLevel::Safe,
                    reason: None,
                }
            }
        }
        "deleteMany" => {
            let is_empty = filter.map(|f| f.is_empty()).unwrap_or(true);
            SafetyAnalysis {
                level: SafetyLevel::Destructive,
                reason: Some(if is_empty {
                    "deleteMany with an empty filter {} will delete EVERY document in the collection."
                        .into()
                } else {
                    "deleteMany permanently removes matching documents.".into()
                }),
            }
        }
        "updateMany" => {
            let is_empty = filter.map(|f| f.is_empty()).unwrap_or(true);
            if is_empty {
                SafetyAnalysis {
                    level: SafetyLevel::Destructive,
                    reason: Some(
                        "updateMany with an empty filter {} will update EVERY document in the collection."
                            .into(),
                    ),
                }
            } else {
                SafetyAnalysis {
                    level: SafetyLevel::Write,
                    reason: Some("updateMany modifies matching documents.".into()),
                }
            }
        }
        "insertOne" => SafetyAnalysis {
            level: SafetyLevel::Write,
            reason: Some("insertOne inserts a new document.".into()),
        },
        _ => SafetyAnalysis {
            level: SafetyLevel::Safe,
            reason: None,
        },
    }
}
