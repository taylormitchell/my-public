fn main() {
    rune_mac::launch();
    rune::prewarm_gpu();
    rune::App::new(ori_desktop::app::spec())
        // `--settle` waits for the workspace's answers, so a scripted story's tree shows what its last step did.
        .settle_ready(std::time::Duration::from_secs(5), |s: &ori_desktop::app::State| s.in_flight() == 0 && !s.searching() && s.sync_dot.is_none())
        .titlebar(rune::Titlebar::new(ori_desktop::look::STRIP_H)).on_window(ori_desktop::html::attach).on_open_url(ori_desktop::links::on_open_url).on_frame_drawn(ori_desktop::timing::frame_drawn).run();
}
