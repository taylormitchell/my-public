mod harness;
use harness::{NONE, PAGE, Run};
use rune::Key;

fn dump(run: &Run, what: &str) {
    println!("== {what}");
    for e in run.rt.elements() {
        let k = e.key.clone().unwrap_or_default();
        if k.starts_with("marker") || k.starts_with("field") || k.starts_with("row:") || k.starts_with("fold") || k.starts_with("add") || k.starts_with("check") || k.starts_with("glyph") {
            println!("{k} rect {:?} text {:?}", e.rect, e.text);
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
