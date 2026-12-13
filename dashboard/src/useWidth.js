import { useEffect, useRef, useState } from 'react';

// The pixel width of an element, kept up to date as it resizes. Charts draw
// in real pixels so their text stays readable at every screen size.
export function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  return [ref, width];
}
