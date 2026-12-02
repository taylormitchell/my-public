//! The workspace `hidden` and `filter` expressions: which entries a listing drops and which it folds.

use crate::model::Result;
use crate::query::{Clock, Matcher, Query, Relations, Subject};

/// The paths of `subjects` that `expression` does not match. A comment is never judged.
fn unmatched(subjects: &[&Subject], expression: &str, clock: &Clock, relations: &mut dyn FnMut(&Query) -> Result<Relations>) -> Result<Vec<String>> {
    let query = Query::parse(expression)?;
    if query.is_empty() {
        return Ok(vec![]);
    }
    let relations = relations(&query)?;
    let matcher = Matcher::new(&query, &relations, clock)?;
    let mut paths = vec![];
    for subject in subjects {
        if !matcher.matches(subject)? {
            paths.push(subject.path.to_string());
        }
    }
    Ok(paths)
}

/// Splits subjects into the paths `hidden` drops and the paths `filter` folds. Filtering runs on what hiding leaves, so the two lists never overlap.
pub fn partition(subjects: &[Subject], hidden: &str, filter: &str, clock: &Clock, relations: &mut dyn FnMut(&Query) -> Result<Relations>) -> Result<(Vec<String>, Vec<String>)> {
    let judged: Vec<&Subject> = subjects.iter().filter(|subject| subject.item.item_type != "comment").collect();
    let hidden_paths = unmatched(&judged, hidden, clock, relations)?;
    let kept: Vec<&Subject> = judged.into_iter().filter(|subject| !hidden_paths.iter().any(|path| path == subject.path)).collect();
    let filtered_paths = unmatched(&kept, filter, clock, relations)?;
    Ok((hidden_paths, filtered_paths))
}
