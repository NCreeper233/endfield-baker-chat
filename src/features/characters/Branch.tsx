import { Component, createRef, type ReactElement } from "react";
import { reducedMotion } from "./CardStack";

type Row = ReactElement<{ "data-room": string }>;
type Props = { open: boolean; children: Row[] };
type State = { open: boolean; retained: Row[] | null };
type Position = { item: HTMLElement; top: number };
type Snapshot = { height: number } & (
  | { opening: true }
  | { leaving: true; opacity: string; transform: string }
  | { rows: Map<string, Position> }
);

const fade = { duration: 250, easing: "ease" };
const slide = "translateY(calc(-10 * var(--dx)))";
const shown = { opacity: 1, transform: "none" };
const hidden = { opacity: 0, transform: slide };

export class Branch extends Component<Props, State, Snapshot | null> {
  state: State = { open: this.props.open, retained: null };
  private wrapper = createRef<HTMLDivElement>();
  private resize?: Animation;
  private visibility?: Animation;
  private list = createRef<HTMLDivElement>();
  private exits = createRef<HTMLDivElement>();

  static getDerivedStateFromProps(props: Props, state: State): State | null {
    if (props.open) {
      return state.open && state.retained === props.children
        ? null
        : { open: true, retained: props.children };
    }
    return state.open ? { open: false, retained: state.retained } : null;
  }

  getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
    const list = this.list.current;
    if ((!previous.open && !this.props.open) || reducedMotion()) return null;
    if (!previous.open) return { opening: true, height: this.visibleHeight() };
    if (!list) return null;
    if (!this.props.open) {
      const style = getComputedStyle(list);
      return {
        height: this.visibleHeight(),
        leaving: true,
        opacity: style.opacity,
        transform: style.transform,
      };
    }
    const items = Array.from(list.children) as HTMLElement[];
    const next = this.props.children;
    if (
      items.length === next.length &&
      items.every((item, i) => item.dataset.room === next[i].props["data-room"])
    )
      return null;
    return {
      height: this.visibleHeight(),
      rows: new Map(
        items.map((item) => [
          item.dataset.room!,
          { item, top: item.offsetTop },
        ]),
      ),
    };
  }

  private visibleHeight() {
    const wrapper = this.wrapper.current!;
    return (
      wrapper.getBoundingClientRect().height +
      parseFloat(getComputedStyle(wrapper).marginBottom)
    );
  }

  private stopResize() {
    this.resize?.cancel();
    this.resize = undefined;
  }

  private resizeBranch(from: number, to: number, toggle = false) {
    this.stopResize();
    if (Math.abs(from - to) < 0.5) return;
    const wrapper = this.wrapper.current!;
    const timing = toggle
      ? { duration: to > from ? 240 : 260, easing: to > from ? "ease-out" : "ease" }
      : { duration: 300, easing: "ease" };
    const full = Math.max(from, to);
    const frames = [from, to].map((height) =>
      toggle
        ? {
            height: full + "px",
            marginBottom: height - full + "px",
            clipPath: `inset(0 0 ${full - height}px 0)`,
          }
        : { height: height + "px" },
    );
    this.resize = wrapper.animate(frames, { ...timing, fill: "backwards" });
  }

  componentWillUnmount() {
    this.stopResize();
    this.visibility?.cancel();
    this.visibility = undefined;
  }

  private animateExit(copy: HTMLElement, frames: Keyframe[], top = 0) {
    copy.style.position = "absolute";
    copy.style.top = top + "px";
    const exits = this.exits.current!;
    exits.append(copy);
    const animation = copy.animate(frames, fade);
    animation.onfinish = animation.oncancel = () => copy.remove();
  }

  componentDidUpdate(
    previous: Props,
    _state: State,
    snapshot?: Snapshot | null,
  ) {
    const list = this.list.current;
    if (!snapshot) {
      if (previous.open !== this.props.open) {
        this.stopResize();
        this.visibility?.cancel();
        this.exits.current!.replaceChildren();
        if (!this.props.open) this.setState({ retained: null });
      }
      return;
    }
    if ("opening" in snapshot && list) {
      const style = this.visibility && getComputedStyle(list);
      const from = style
        ? { opacity: style.opacity, transform: style.transform }
        : { opacity: 0.35, transform: "none" };
      this.visibility?.cancel();
      this.exits.current!.replaceChildren();
      this.resizeBranch(
        snapshot.height,
        list.getBoundingClientRect().height,
        true,
      );
      this.visibility = list.animate([from, shown], {
        duration: 120,
        easing: "ease-out",
      });
      return;
    }
    if ("leaving" in snapshot && list) {
      this.visibility?.cancel();
      this.resizeBranch(snapshot.height, 0, true);
      this.exits.current!.replaceChildren();
      const { opacity, transform } = snapshot;
      const animation = list.animate([{ opacity, transform }, hidden], {
        ...fade,
        fill: "forwards",
      });
      this.visibility = animation;
      animation.onfinish = animation.oncancel = () => {
        if (this.visibility === animation && !this.props.open) {
          this.visibility = undefined;
          this.setState({ retained: null });
        }
      };
      return;
    }
    if (!list || !("rows" in snapshot)) return;
    if (previous.children.length !== this.props.children.length)
      this.resizeBranch(snapshot.height, list.getBoundingClientRect().height);
    // Batch layout reads after React commits. Adding and removing conversations
    // does one layout pass, with subsequent frames moving only the visible art.
    const rows = Array.from(list.children, (el) => {
      const item = el as HTMLElement;
      return { item, top: item.offsetTop, id: item.dataset.room! };
    });
    for (const { item, top, id } of rows) {
      const before = snapshot.rows.get(id);
      if (!before) item.animate([hidden, shown], fade);
      else if (before.top !== top)
        item.animate(
          { transform: [`translateY(${before.top - top}px)`, "translateY(0)"] },
          { duration: 300, easing: "ease" },
        );
      snapshot.rows.delete(id);
    }
    for (const { item, top } of snapshot.rows.values()) {
      const copy = item.cloneNode(true) as HTMLElement;
      copy.removeAttribute("data-room");
      this.animateExit(copy, [shown, hidden], top);
    }
  }

  render() {
    return (
      <div className="branch" ref={this.wrapper}>
        {(this.props.open || this.state.retained) && (
          <div
            className="branchContent"
            data-closing={!this.props.open || undefined}
            inert={!this.props.open}
            aria-hidden={!this.props.open || undefined}
            ref={this.list}
          >
            {this.props.open ? this.props.children : this.state.retained}
          </div>
        )}
        <div
          className="branchExits"
          ref={this.exits}
          inert
          aria-hidden="true"
        />
      </div>
    );
  }
}
