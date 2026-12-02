//! The window's panes: a tree of splits whose leaves are panes of tabs. App UI state only, kept as JSON for the next launch
//! (`Memory::layout`); the tabs themselves live in `State::tabs`, by id.

use serde::{Deserialize, Serialize};

pub type TabId = u64;
pub type PaneId = u64;

/// `Row` lays its children side by side, `Column` stacks them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Axis { Row, Column }

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Edge { Left, Right, Top, Bottom }

impl Edge {
    fn axis(self) -> Axis { if matches!(self, Edge::Left | Edge::Right) { Axis::Row } else { Axis::Column } }
    fn before(self) -> bool { matches!(self, Edge::Left | Edge::Top) }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Pane { pub id: PaneId, pub tabs: Vec<TabId>, pub active: usize }

impl Pane {
    pub fn new(id: PaneId, tab: TabId) -> Pane { Pane { id, tabs: vec![tab], active: 0 } }
    pub fn active_tab(&self) -> Option<TabId> { self.tabs.get(self.active).copied() }
}

/// A split's `sizes` are its children's shares of its length, summing to 1.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Node {
    Split { axis: Axis, children: Vec<Node>, sizes: Vec<f32> },
    Pane(Pane),
}

impl Node {
    /// Whether the pane sits along the window's top edge: in a row of splits every child does, in a column only the first.
    pub fn on_top(&self, id: PaneId) -> bool {
        match self {
            Node::Pane(pane) => pane.id == id,
            Node::Split { axis: Axis::Row, children, .. } => children.iter().any(|child| child.on_top(id)),
            Node::Split { axis: Axis::Column, children, .. } => children.first().is_some_and(|child| child.on_top(id)),
        }
    }
    /// Whether the pane sits along the window's right edge: in a column of splits every child does, in a row only the last.
    pub fn on_right(&self, id: PaneId) -> bool {
        match self {
            Node::Pane(pane) => pane.id == id,
            Node::Split { axis: Axis::Column, children, .. } => children.iter().any(|child| child.on_right(id)),
            Node::Split { axis: Axis::Row, children, .. } => children.last().is_some_and(|child| child.on_right(id)),
        }
    }
    /// The panes in reading order: left to right, top to bottom.
    pub fn panes(&self) -> Vec<&Pane> {
        match self {
            Node::Pane(pane) => vec![pane],
            Node::Split { children, .. } => children.iter().flat_map(Node::panes).collect(),
        }
    }

    pub fn pane(&self, id: PaneId) -> Option<&Pane> { self.panes().into_iter().find(|pane| pane.id == id) }

    pub fn pane_mut(&mut self, id: PaneId) -> Option<&mut Pane> {
        match self {
            Node::Pane(pane) => (pane.id == id).then_some(pane),
            Node::Split { children, .. } => children.iter_mut().find_map(|child| child.pane_mut(id)),
        }
    }

    pub fn pane_of(&self, tab: TabId) -> Option<PaneId> { self.panes().into_iter().find(|pane| pane.tabs.contains(&tab)).map(|pane| pane.id) }

    pub fn tabs(&self) -> Vec<TabId> { self.panes().into_iter().flat_map(|pane| pane.tabs.iter().copied()).collect() }

    /// The node at `path`, a list of child indexes from the root.
    pub fn at_mut(&mut self, path: &[usize]) -> Option<&mut Node> {
        let Some((first, rest)) = path.split_first() else { return Some(self) };
        match self { Node::Split { children, .. } => children.get_mut(*first)?.at_mut(rest), Node::Pane(_) => None }
    }

    /// Puts `new` beside the pane `id` on its `edge`, sharing the pane's room. A split along the same axis takes it as a sibling.
    pub fn split(&mut self, id: PaneId, edge: Edge, new: Pane) {
        let mut new = Some(new);
        self.split_in(id, edge, &mut new);
    }

    fn split_in(&mut self, id: PaneId, edge: Edge, new: &mut Option<Pane>) -> bool {
        if let Node::Pane(pane) = self && pane.id == id {
            let old = Node::Pane(pane.clone());
            let added = Node::Pane(new.take().unwrap());
            let children = if edge.before() { vec![added, old] } else { vec![old, added] };
            *self = Node::Split { axis: edge.axis(), children, sizes: vec![0.5, 0.5] };
            return true;
        }
        let Node::Split { axis, children, sizes } = self else { return false };
        if *axis == edge.axis() && let Some(i) = children.iter().position(|child| matches!(child, Node::Pane(pane) if pane.id == id)) {
            let half = sizes[i] / 2.0;
            sizes[i] = half;
            let at = if edge.before() { i } else { i + 1 };
            children.insert(at, Node::Pane(new.take().unwrap()));
            sizes.insert(at, half);
            return true;
        }
        children.iter_mut().any(|child| child.split_in(id, edge, new))
    }

    /// Takes the pane `id` out, giving its room to its siblings; a split left with one child becomes that child. The last pane stays.
    pub fn remove_pane(&mut self, id: PaneId) {
        if let Node::Split { children, sizes, .. } = self {
            if let Some(i) = children.iter().position(|child| matches!(child, Node::Pane(pane) if pane.id == id)) {
                children.remove(i);
                let gone = sizes.remove(i);
                let rest: f32 = sizes.iter().sum();
                for size in sizes.iter_mut() { *size += gone * *size / rest.max(f32::EPSILON); }
            } else {
                for child in children.iter_mut() { child.remove_pane(id); }
            }
        }
        self.normalize();
    }

    /// A split with one child becomes the child, and a split inside one along the same axis gives its children to its parent.
    fn normalize(&mut self) {
        let Node::Split { axis, children, sizes } = self else { return };
        for child in children.iter_mut() { child.normalize(); }
        let mut flat_children = Vec::new();
        let mut flat_sizes = Vec::new();
        for (child, size) in std::mem::take(children).into_iter().zip(std::mem::take(sizes)) {
            match child {
                Node::Split { axis: inner, children: grand, sizes: shares } if inner == *axis => {
                    for (grandchild, share) in grand.into_iter().zip(shares) { flat_children.push(grandchild); flat_sizes.push(size * share); }
                }
                other => { flat_children.push(other); flat_sizes.push(size); }
            }
        }
        *children = flat_children;
        *sizes = flat_sizes;
        if children.len() == 1 { *self = children.pop().unwrap(); }
    }

    /// The largest pane and tab ids in the tree, so new ones don't reuse them.
    pub fn max_id(&self) -> u64 { self.panes().into_iter().flat_map(|pane| std::iter::once(pane.id).chain(pane.tabs.iter().copied())).max().unwrap_or(0) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(node: &Node) -> Vec<PaneId> { node.panes().into_iter().map(|pane| pane.id).collect() }

    #[test]
    fn splits_flatten_and_collapse() {
        let mut root = Node::Pane(Pane::new(1, 10));
        root.split(1, Edge::Right, Pane::new(2, 20));
        root.split(2, Edge::Right, Pane::new(3, 30));
        assert_eq!(ids(&root), [1, 2, 3]);
        let Node::Split { sizes, .. } = &root else { panic!() };
        assert_eq!(sizes, &[0.5, 0.25, 0.25]);
        root.split(1, Edge::Bottom, Pane::new(4, 40));
        assert_eq!(ids(&root), [1, 4, 2, 3]);
        root.remove_pane(4);
        root.remove_pane(2);
        let Node::Split { axis, sizes, .. } = &root else { panic!() };
        assert_eq!((*axis, ids(&root)), (Axis::Row, vec![1, 3]));
        assert!((sizes.iter().sum::<f32>() - 1.0).abs() < 1e-5);
        root.remove_pane(3);
        assert_eq!(root, Node::Pane(Pane::new(1, 10)));
        let saved = serde_json::to_string(&root).unwrap();
        assert_eq!(serde_json::from_str::<Node>(&saved).unwrap(), root);
    }

    #[test]
    fn the_pane_along_the_top_right_is_the_last_of_the_top_row() {
        let mut root = Node::Pane(Pane::new(1, 10));
        root.split(1, Edge::Right, Pane::new(2, 20));
        root.split(2, Edge::Bottom, Pane::new(3, 30));
        let top_right: Vec<PaneId> = ids(&root).into_iter().filter(|id| root.on_top(*id) && root.on_right(*id)).collect();
        assert_eq!(top_right, [2]);
    }
}
