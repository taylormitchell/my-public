//! A field row's gutter, as web's `FieldGutter` (ORI-163): Add beside the row where `ori-view` says Add field has something to
//! add, and the handle, which opens the field's menu on a click and moves the field among its block's fields on a drag. A
//! field's menu commands work on the field: edit, clear, move up and down, add beside it, copy.

use crate::commands::{At, Effect, Targets};
use crate::page::{Kind, Row};
use crate::tab::{Status, Tab};
use serde_json::{Value, json};

/// A drag of a field row by its handle: the fields of its block in the order the page shows them, and the gap it would land in.
pub struct FieldDrag { pub key: String, base: String, units: Vec<String>, from: usize, gap: Option<usize> }

impl FieldDrag {
    pub fn units(&self) -> &[String] { &self.units }

    /// The field the drop indicator draws above, or below when it is the last: its key and whether the line is below it.
    pub fn marker(&self) -> Option<(&str, bool)> {
        let gap = self.gap?;
        match self.units.get(gap) { Some(unit) => Some((unit, false)), None => self.units.last().map(|unit| (unit.as_str(), true)) }
    }
}

/// Where Add field puts the field it adds: beside `anchor` (a field's name, and whether the new one goes above it) in the block `base` of `item`.
pub struct FieldSite { base: String, item: Value, anchor: Option<(String, bool)> }

/// The key prefix of the block a field row belongs to.
fn base_of(row: &Row) -> Option<String> {
    let Kind::Field { name, .. } = &row.kind else { return None };
    row.key.strip_suffix(&format!(":{name}")).map(str::to_owned)
}

fn name_in(key: &str, base: &str) -> String { key.get(base.len() + 1..).unwrap_or_default().to_owned() }

/// The order to store once the block shows `names`: those first, then the stored names it does not show (web's `storedWith`).
fn stored_with(item: &Value, names: Vec<String>) -> Vec<String> {
    let kept: Vec<String> = item["frontmatter"]["fieldOrder"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|stored| !names.iter().any(|name| name == stored)).map(str::to_owned).collect();
    [names, kept].concat()
}

/// The stored order once `name` sits beside `anchor` (a shown field, and whether `name` goes above it), or last, among the shown `names` (web's `placedFieldOrder`).
fn placed_order(item: &Value, names: &[String], name: &str, anchor: Option<(&str, bool)>) -> Vec<String> {
    let mut shown: Vec<String> = names.iter().filter(|candidate| candidate.as_str() != name).cloned().collect();
    let at = anchor.and_then(|(anchor, above)| shown.iter().position(|candidate| candidate == anchor).map(|i| i + usize::from(!above))).unwrap_or(shown.len());
    shown.insert(at, name.to_owned());
    stored_with(item, shown)
}

impl Tab {
    /// The field row `key` names, on the page's header or among its rows.
    pub fn field_row(&self, key: &str) -> Option<&Row> {
        self.header.fields.iter().chain(self.lines.iter().map(|line| &line.row)).find(|row| row.key == key && matches!(row.kind, Kind::Field { .. }))
    }

    /// The fields of block `base` in the order the page shows them.
    fn block_units(&self, base: &str) -> Vec<String> {
        self.header.fields.iter().chain(self.lines.iter().map(|line| &line.row)).filter(|row| base_of(row).as_deref() == Some(base)).map(|row| row.key.clone()).collect()
    }

    pub fn field_drag_start(&mut self, key: &str) {
        let Some(base) = self.field_row(key).and_then(base_of) else { return };
        let units = self.block_units(&base);
        let Some(from) = units.iter().position(|unit| unit == key) else { return };
        self.field_drag = Some(FieldDrag { key: key.to_owned(), base, units, from, gap: None });
    }

    /// The pointer is at `y` in the window: the gap between fields it is over, none outside them or beside the field itself.
    pub fn field_drag_to(&mut self, y: f32) {
        let rects = self.rects.borrow();
        let Some(drag) = self.field_drag.as_mut() else { return };
        let boxes: Vec<[f32; 4]> = drag.units.iter().filter_map(|unit| rects.rows.get(unit).copied()).collect();
        if boxes.len() != drag.units.len() || boxes.is_empty() { return; }
        let inside = y >= boxes[0][1] && y <= boxes[boxes.len() - 1][1] + boxes[boxes.len() - 1][3];
        let at = boxes.iter().filter(|rect| rect[1] + rect[3] / 2.0 < y).count();
        drag.gap = (inside && at != drag.from && at != drag.from + 1).then_some(at);
    }

    /// The handle was released: the field moves to the gap, as one write of the item's field order.
    pub fn field_drag_end(&mut self, cancelled: bool) {
        let Some(drag) = self.field_drag.take() else { return };
        let Some(gap) = drag.gap.filter(|_| !cancelled) else { return };
        let Some(Kind::Field { item, name, .. }) = self.field_row(&drag.key).map(|row| row.kind.clone()) else { return };
        let anchor = match drag.units.get(gap) { Some(unit) => (name_in(unit, &drag.base), true), None => (name_in(drag.units.last().unwrap_or(&drag.key), &drag.base), false) };
        self.write_field_order(item.clone(), drag.base, move |names| Some(placed_order(&item, names, &name, Some((&anchor.0, anchor.1)))), |_| {});
    }

    /// A click on the handle: the field's menu under it, from `ori-view`'s answer for the field.
    pub fn open_field_menu(&mut self, key: &str, anchor: String) {
        let targets = match self.lines.iter().find(|line| line.row.key == key) {
            Some(line) => self.targets_of(line.uid),
            None => Targets { keys: vec![key.to_owned()], ..Default::default() },
        };
        self.ask_commands(targets, true, move |tab, targets, answer| {
            let entries = crate::commands::shared_entries(&answer);
            if !entries.is_empty() { tab.menu = Some(crate::commands::Opened { targets, at: At::Anchor(anchor), entries, answer }); }
        });
    }

    /// Writes the item's field order that `order` makes of the block's shown fields, then runs `then` and rebuilds.
    fn write_field_order(&mut self, item: Value, base: String, order: impl FnOnce(&[String]) -> Option<Vec<String>> + Send + 'static, then: impl FnOnce(&mut Tab) + Send + 'static) {
        let path = item["path"].as_str().unwrap_or_default().to_owned();
        self.run("field-order", move |worker| -> Result<bool, String> {
            let options = worker.options.clone().unwrap_or_default();
            let block: Value = serde_json::from_str(&worker.store.view().field_block(&item.to_string(), &options, &base, 0, false)?).map_err(|error| error.to_string())?;
            let names: Vec<String> = block["names"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect();
            match order(&names) {
                Some(names) => worker.client.call("/field-order/set", json!({ "path": path, "names": names })).map(|_| true),
                None => Ok(false),
            }
        }, move |tab, written, _| match written {
            Ok(true) => { then(tab); tab.reload(); }
            Ok(false) => {}
            Err(error) => tab.status = Status::error(error),
        });
    }

    /// Runs one of a field row's menu commands on it; false when the command is not one a field has.
    pub fn run_field_command(&mut self, key: &str, id: &str) -> bool {
        let Some(row) = self.field_row(key).cloned() else { return false };
        let Kind::Field { name, item, value, .. } = row.kind.clone() else { return false };
        let Some(base) = base_of(&row) else { return false };
        let path = item["path"].as_str().unwrap_or_default().to_owned();
        match id {
            "item.edit" => self.edit_field(key, &name, &item),
            "item.remove" => self.clear_field(key, &path, &name),
            "item.copy" => self.effects.push(Effect::Copy(value)),
            "item.reorder-up" | "item.reorder-down" => {
                let step: isize = if id == "item.reorder-up" { -1 } else { 1 };
                let stored = item.clone();
                self.write_field_order(item, base, move |names| {
                    let from = names.iter().position(|candidate| *candidate == name)?;
                    let to = from.checked_add_signed(step).filter(|to| *to < names.len())?;
                    let mut moved = names.to_vec();
                    moved.swap(from, to);
                    Some(stored_with(&stored, moved))
                }, |_| {});
            }
            "item.insert-above" | "item.insert-below" | "item.add-field" => {
                let anchor = (id != "item.add-field").then(|| (name.clone(), id == "item.insert-above"));
                self.field_site = Some(FieldSite { base: base.clone(), item: item.clone(), anchor });
                let uid = self.lines.iter().find(|line| line.row.key == key).map(|line| line.uid);
                self.run("commands", move |worker| -> Result<Vec<String>, String> {
                    let options = worker.options.clone().unwrap_or_default();
                    let block: Value = serde_json::from_str(&worker.store.view().field_block(&item.to_string(), &options, &base, 0, false)?).map_err(|error| error.to_string())?;
                    Ok(block["unset"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect())
                }, move |tab, names, _| match names {
                    Ok(names) => tab.effects.push(Effect::AddField { names, row: uid }),
                    Err(error) => tab.status = Status::error(error),
                });
            }
            _ => return false,
        }
        true
    }

    /// The field picked from Add field…'s menu beside a field row: it takes its place in the block's order, then its editor opens.
    pub fn place_picked_field(&mut self, name: &str) -> bool {
        let Some(site) = self.field_site.take() else { return false };
        let (base, item, name) = (site.base.clone(), site.item.clone(), name.to_owned());
        let (stored, placed, anchor) = (item.clone(), name.clone(), site.anchor);
        self.write_field_order(item.clone(), site.base, move |names| Some(placed_order(&stored, names, &placed, anchor.as_ref().map(|(anchor, above)| (anchor.as_str(), *above)))), move |tab| tab.add_field_in(&base, &item, &name));
        true
    }
}
