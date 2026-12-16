import { useEffect, useState } from 'react';

/**
 * Whether the open document's form bar reaches into the right-hand `reach` pixels
 * of the window, where toasts and the Save progress card sit. Read from the page,
 * so a caller outside the shell can use it.
 */
export function useFormBarUnder(reach: number): boolean {
  const [under, setUnder] = useState(false);
  useEffect(() => {
    const measure = () => {
      const bar = document.querySelector('[data-slot=form-bar]');
      setUnder(
        bar !== null &&
          bar.getBoundingClientRect().right > window.innerWidth - reach
      );
    };
    const observer = new ResizeObserver(measure);
    // Collapsing the sidebar moves the form bar without resizing it, so the
    // sidebar's gap is watched too.
    let watched: (Element | null)[] = [];
    const watch = () => {
      const next = [
        document.querySelector('[data-slot=form-bar]'),
        document.querySelector('[data-slot=sidebar-gap]'),
      ];
      if (next.every((element, index) => element === watched[index])) return;
      observer.disconnect();
      watched = next;
      for (const element of next) {
        if (element) observer.observe(element);
      }
      measure();
    };
    watch();
    // The form bar mounts and unmounts with the open document.
    const mutations = new MutationObserver(watch);
    mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [reach]);
  return under;
}
