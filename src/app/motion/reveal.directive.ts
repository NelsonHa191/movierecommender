import { DestroyRef, Directive, ElementRef, PLATFORM_ID, afterNextRender, inject, input } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { animate, inView } from 'motion';

/** Entrance curve: settles without overshoot. */
export const EASE_ENTER = [0.22, 1, 0.36, 1] as const;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Animates the host element in once, when it is first rendered in the browser.
 *
 *   <h1 appReveal>…</h1>
 *   <li appReveal [revealDelay]="i * 0.04" revealFrom="scale">…</li>
 *   <h2 appReveal revealOnView>…</h2>   (waits until it scrolls into view)
 */
@Directive({ selector: '[appReveal]', standalone: true })
export class RevealDirective {
  revealDelay = input(0);
  revealFrom = input<'up' | 'scale' | 'fade'>('up');
  revealDuration = input(0.7);
  /** Wait until the element scrolls into view, then animate once. */
  revealOnView = input(false, { transform: (v: boolean | '') => v === '' || v });

  private el = inject(ElementRef<HTMLElement>);
  private destroyRef = inject(DestroyRef);

  constructor() {
    const node = this.el.nativeElement as HTMLElement;
    const animateIn = isPlatformBrowser(inject(PLATFORM_ID)) && !prefersReducedMotion();
    // Hide before first paint so the entrance never flashes the final frame first.
    if (animateIn) node.style.opacity = '0';

    afterNextRender(() => {
      if (!animateIn) return;
      const from = this.revealFrom();
      const keyframes =
        from === 'scale'
          ? { opacity: [0, 1], scale: [1.06, 1] }
          : from === 'fade'
            ? { opacity: [0, 1] }
            : { opacity: [0, 1], y: [18, 0] };

      const run = () =>
        animate(node, keyframes, {
          duration: this.revealDuration(),
          delay: this.revealDelay(),
          ease: EASE_ENTER
        });

      if (!this.revealOnView()) {
        run();
        return;
      }
      const stop = inView(
        node,
        () => {
          run();
          stop();
        },
        { amount: 0.15 }
      );
      this.destroyRef.onDestroy(stop);
    });
  }
}
