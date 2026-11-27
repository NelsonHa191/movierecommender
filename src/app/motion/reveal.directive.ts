import { Directive, ElementRef, PLATFORM_ID, afterNextRender, inject, input } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { animate } from 'motion';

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
 */
@Directive({ selector: '[appReveal]', standalone: true })
export class RevealDirective {
  revealDelay = input(0);
  revealFrom = input<'up' | 'scale' | 'fade'>('up');
  revealDuration = input(0.7);

  private el = inject(ElementRef<HTMLElement>);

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

      animate(node, keyframes, {
        duration: this.revealDuration(),
        delay: this.revealDelay(),
        ease: EASE_ENTER
      });
    });
  }
}
