import { useEffect, useState } from 'react';

/** The height from the viewport bottom up to the corner stack's top, or null when no card or bar shows. */
export function useCardTop(): number | null {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    let card: Element | null = null;
    const measure = () =>
      setTop(
        card
          ? Math.ceil(window.innerHeight - card.getBoundingClientRect().top)
          : null
      );
    const resizes = new ResizeObserver(measure);
    // A class change moves the stack above or below the form bar without resizing it.
    const moves = new MutationObserver(measure);
    const watch = () => {
      const next = document.querySelector('[data-slot=corner-stack]');
      if (next === card) return;
      resizes.disconnect();
      moves.disconnect();
      card = next;
      if (card) {
        resizes.observe(card);
        moves.observe(card, { attributes: true, attributeFilter: ['class'] });
      }
      measure();
    };
    watch();
    const mutations = new MutationObserver(watch);
    mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', measure);
    return () => {
      resizes.disconnect();
      moves.disconnect();
      mutations.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return top;
}
