// PLZ-21 keeps the transition visible for one to two seconds before relinquishing the seat.
const transitionMs = 1500;
export class PlazaMatch {
  private cancelTimer?: () => void;
  constructor(
    show: () => void,
    leave: () => void,
    open: () => void,
    after: (ms: number, done: () => void) => () => void,
  ) {
    this.show = show;
    this.leave = leave;
    this.open = open;
    this.after = after;
  }
  private readonly show: () => void;
  private readonly leave: () => void;
  private readonly open: () => void;
  private readonly after: (ms: number, done: () => void) => () => void;

  start() {
    if (this.cancelTimer) return;
    this.cancelTimer = this.after(transitionMs, () => {
      this.leave();
      this.open();
    });
    this.show();
  }
  cancel() {
    this.cancelTimer?.();
    this.cancelTimer = undefined;
  }
}
