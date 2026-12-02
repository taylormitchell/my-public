fn main() {
    rune_mac::launch();
    rune::prewarm_gpu();
    rune::App::new(ori_desktop::app::spec()).titlebar(rune::Titlebar::new(ori_desktop::look::STRIP_H)).on_window(ori_desktop::html::attach).run();
}
