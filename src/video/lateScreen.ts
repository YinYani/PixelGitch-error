/**
 * Sound needs a moment from the page to the ear, with wireless headphones a long
 * one. The finished pictures wait here just as long, so both come together.
 */
export class LateScreen {
  private waiting: { at: number; canvas: HTMLCanvasElement }[] = [];
  private free: HTMLCanvasElement[] = [];

  constructor(private readonly screen: HTMLCanvasElement) {}

  /** Draws a picture as big as the screen for the moment `at`, and shows the one whose turn it is now. */
  show(at: number, draw: (ctx: CanvasRenderingContext2D) => unknown): void {
    const { width, height } = this.screen;
    const now = performance.now();
    const canvas = this.free.pop() ?? document.createElement('canvas');
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    draw(canvas.getContext('2d')!);
    this.waiting.push({ at, canvas });
    let turn: HTMLCanvasElement | undefined;
    while (this.waiting.length && this.waiting[0].at <= now + 1) {
      if (turn) this.free.push(turn);
      turn = this.waiting.shift()!.canvas;
    }
    if (!turn) return;
    const ctx = this.screen.getContext('2d')!;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(turn, 0, 0);
    ctx.restore();
    this.free.push(turn);
  }

  clear(): void {
    if (!this.waiting.length) return;
    this.waiting = [];
    this.free = [];
  }
}
