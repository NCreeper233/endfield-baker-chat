import { Component, createRef, type ReactNode } from "react";

type Props = { layoutKey: string; children: ReactNode };
type Positions = Map<HTMLElement, number>;

const movement = { duration: 300, easing: "ease" };

export function reducedMotion() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export class CardStack extends Component<Props, object, Positions | null> {
  private list = createRef<HTMLDivElement>();
  private movements = new Map<HTMLElement, Animation>();

  getSnapshotBeforeUpdate(previous: Props): Positions | null {
    const list = this.list.current!;
    if (previous.layoutKey === this.props.layoutKey || reducedMotion())
      return null;
    if (getComputedStyle(list).visibility === "hidden") return null;
    const viewport = list.getBoundingClientRect();
    const positions: Positions = new Map();
    for (const item of Array.from(list.children) as HTMLElement[]) {
      if (!item.classList.contains("cardUnit")) continue;
      const { top, bottom } = item.getBoundingClientRect();
      if (bottom >= viewport.top && top <= viewport.bottom)
        positions.set(item, top - viewport.top + list.scrollTop);
    }
    return positions;
  }

  componentDidUpdate(
    prevProps: Props,
    _state: object,
    previous?: Positions | null,
  ) {
    if (prevProps.layoutKey === this.props.layoutKey) return;
    const list = this.list.current!;

    // Read the final positions together before animating any of the rows.
    this.stopMovements();
    if (!previous) return;
    const viewport = list.getBoundingClientRect();
    const offsets: [HTMLElement, number][] = [];
    for (const [item, top] of previous) {
      if (item.parentElement !== list) continue;
      const rect = item.getBoundingClientRect();
      const offset = top - (rect.top - viewport.top + list.scrollTop);
      if (
        rect.bottom < viewport.top ||
        rect.top > viewport.bottom ||
        Math.abs(offset) > viewport.height / 2
      )
        continue;
      if (Math.abs(offset) > 0.5) offsets.push([item, offset]);
    }
    for (const [item, offset] of offsets) {
      const animation = item.animate(
        { transform: [`translateY(${offset}px)`, "translateY(0)"] },
        movement,
      );
      this.movements.set(item, animation);
      animation.onfinish = () => {
        if (this.movements.get(item) === animation) this.movements.delete(item);
      };
    }
  }

  private stopMovements() {
    for (const animation of this.movements.values()) animation.cancel();
    this.movements.clear();
  }

  componentWillUnmount() {
    this.stopMovements();
  }

  render() {
    return (
      <div className="cardViewport">
        <div
          className="cards"
          ref={this.list}
          onTouchStart={() => this.stopMovements()}
        >
          {this.props.children}
        </div>
      </div>
    );
  }
}
