mod harness;
use harness::{NONE, PAGE, Run};
use rune::Key;

fn dump(run: &Run, what: &str) {
    println!("== {what}");
    let line = run.rt.state.tab().lines.iter().find(|l| l.edit.text.contains("side") ).map(|l| l.uid);
    let Some(uid) = line else { println!("no line"); return };
    let els = run.rt.elements();
    let row = els.iter().find(|e| e.key.as_deref() == Some(&format!("row:{uid}"))).unwrap();
    let [_, ry, _, rh] = row.rect;
    for e in els.iter() {
        let [x, y, w, h] = e.rect;
        if y >= ry - 1.0 && y + h <= ry + rh + 1.0 && x > 200.0 && !e.key.clone().unwrap_or_default().starts_with("row:") && !e.key.clone().unwrap_or_default().starts_with("add:") {
            println!("{:?} rect {:?} text {:?} style {:?}", e.key, e.rect, e.text, e.text_style);
        }
    }
}

#[test]
fn probe() {
    let mut run = Run::start(4811);
    run.tap(&format!("add:{}", run.uid("Call the bank")));
    run.press("Backspace", Key::Backspace, NONE);
    run.typed("## ");
    run.typed("side");
    dump(&run, "draft");
    run.press("Escape", Key::Escape, NONE);
    dump(&run, "committed");
    run.click("side", 4);
    dump(&run, "editing");
    run.press("Escape", Key::Escape, NONE);
    println!("{:?}", run.texts());
}
