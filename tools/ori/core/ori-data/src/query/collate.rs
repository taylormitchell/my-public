//! Text order as the clients' `localeCompare` makes it: Unicode collation, so case and accents only break ties.

use icu_collator::{Collator, CollatorBorrowed, CollatorPreferences};
use std::cmp::Ordering;

thread_local! {
    static COLLATOR: CollatorBorrowed<'static> = Collator::try_new(CollatorPreferences::default(), Default::default()).expect("root collation data is compiled in");
}

pub fn compare(left: &str, right: &str) -> Ordering {
    COLLATOR.with(|collator| collator.compare(left, right))
}
