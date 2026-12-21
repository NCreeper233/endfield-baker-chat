// On Android 11+ the WebView can stay full size. Animate only the moving
// layers, and resize the virtual list once, while it is fully visible.
export function bindAndroidKeyboard(
  port: NonNullable<Window["BakerIme"]>,
  history: HTMLElement,
  followsTail: () => boolean,
) {
  const chat = history.closest<HTMLElement>(".conversation")!;
  const mobile = matchMedia(
    "(max-width:768px), (pointer:coarse) and (max-height:768px)",
  );
  const reduced = matchMedia("(prefers-reduced-motion:reduce)");
  let active = false;
  let target = 0;
  let layout = 0;
  const animations: Animation[] = [];

  function stop() {
    for (const animation of animations) {
      animation.onfinish = null;
      animation.cancel();
    }
    animations.length = 0;
  }

  function resize(lift: number) {
    chat.toggleAttribute("data-ime", lift > 0 || target > 0);
    if (layout === lift) return;
    layout = lift;
    chat.style.setProperty("--ime-layout", lift + "px");
    if (followsTail()) history.scrollTop = history.scrollHeight;
  }

  function move(lift: number, duration: number, curve: number[]) {
    if (target === lift) return;
    target = lift;
    const composer = chat.querySelector<HTMLElement>(".composeShell");
    const frame = chat.querySelector<HTMLElement>(".chatFrameBody");
    if (
      !duration ||
      reduced.matches ||
      !composer ||
      !frame ||
      document.hidden
    ) {
      stop();
      resize(lift);
      return;
    }

    // Read the displayed positions before cancelling an interrupted opening
    // or closing animation. The next motion starts at exactly those pixels.
    const bottom = composer.getBoundingClientRect().bottom;
    const oldTop = history.getBoundingClientRect().top - history.scrollTop;
    stop();
    // Use the larger viewport throughout, so closing never exposes a blank band.
    resize(Math.min(layout, lift));
    const start = bottom - composer.getBoundingClientRect().bottom;
    const end = layout - lift;
    const timing = {
      duration: Math.min(duration, 500),
      easing: curve.length ? "linear" : "ease-out",
      fill: "both" as const,
    };
    const positions = (a: number, b: number) => [
      a,
      ...curve.map((fraction) => a + (b - a) * fraction),
      b,
    ];
    const offsets = positions(start, end);
    const translate = (y: number) => `translate3d(0,${y}px,0)`;
    // Empty space below short chats absorbs the lift first. Readers browsing
    // older messages keep their current line, even with a full keyboard.
    const rect = history.getBoundingClientRect();
    const from = oldTop - rect.top + history.scrollTop;
    const last = history.lastElementChild;
    const gap = last
      ? Math.max(
          0,
          rect.bottom -
            last.getBoundingClientRect().bottom -
            parseFloat(getComputedStyle(history).paddingBottom),
        )
      : rect.height;
    const to = followsTail() ? Math.min(0, end + gap) : 0;
    for (const el of chat.querySelectorAll(
      ".composeShell, .chatNotice, .historyFade",
    )) {
      animations.push(
        el.animate({ transform: offsets.map(translate) }, timing),
      );
    }
    const height = Math.max(1, frame.offsetHeight);
    animations.push(
      frame.animate(
        {
          transform: offsets.map(
            (y) => `scaleY(${Math.max(0, 1 + y / height)})`,
          ),
        },
        timing,
      ),
    );
    if (Math.abs(from - start) > 0.5 || Math.abs(to - end) > 0.5) {
      animations.push(
        history.animate(
          { transform: positions(from - start, to - end).map(translate) },
          timing,
        ),
      );
    }
    animations[0].onfinish = () => {
      stop();
      resize(lift);
    };
  }

  port.onmessage = ({ data }) => {
    if (!active) return;
    const [pixels, duration, ...curve] = data.split(",").map(Number);
    if (!Number.isFinite(pixels) || pixels < 0) return;
    move(
      pixels / (window.devicePixelRatio || 1),
      duration > 0 ? duration : 0,
      curve,
    );
  };
  function enable(next: boolean) {
    if (active === next) return;
    active = next;
    if (!active) {
      stop();
      target = 0;
      resize(0);
    }
    port.postMessage(active ? "composer" : "system");
  }
  const editor = "textarea, input, [contenteditable=true]";
  function refresh() {
    const field = document.activeElement;
    const otherInput =
      field?.matches(editor) &&
      field !== chat.querySelector(".composeShell .textField textarea");
    enable(mobile.matches && !otherInput);
  }
  // Register before the first tap so the IME cannot outrun bridge setup.
  // A settings or dialog field needs Android's normal window fitting instead.
  function focusEditor(event: FocusEvent) {
    if (event.target instanceof Element && event.target.matches(editor))
      refresh();
  }
  document.addEventListener("focusin", focusEditor, true);
  mobile.addEventListener("change", refresh);
  refresh();
  return () => {
    document.removeEventListener("focusin", focusEditor, true);
    mobile.removeEventListener("change", refresh);
    port.onmessage = null;
    enable(false);
  };
}
