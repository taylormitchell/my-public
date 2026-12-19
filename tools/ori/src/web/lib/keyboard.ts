let proxy: HTMLTextAreaElement | null = null;

/**
 * PA-30: the web raises the software keyboard during the tap that starts an editor. Reason: mobile browsers require a gesture.
 *
 * iOS only raises the keyboard for a focus() made synchronously inside a user
 * gesture, but an editor field mounts after the gesture's render. Focusing
 * this hidden field during the gesture raises the keyboard, and it stays up
 * when the editor takes focus from it.
 */
export function keepKeyboardOpen(): void {
  if (!proxy) {
    proxy = document.createElement("textarea");
    proxy.className = "keyboard-proxy";
    proxy.setAttribute("aria-hidden", "true");
    proxy.tabIndex = -1;
    document.body.append(proxy);
  }
  proxy.focus({ preventScroll: true });
}
