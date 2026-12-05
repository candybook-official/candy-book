'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * An <img> that shows a candy shimmer until the picture has loaded, then fades it in.
 * Same element and classes as a plain <img>, so existing styles still apply.
 */
export default function Img({ className = '', onLoad, ...props }) {
  const ref = useRef(null);
  const [state, setState] = useState('loading');
  useEffect(() => {
    const el = ref.current;
    if (el?.complete && el.naturalWidth) setState('loaded');
  }, [props.src]);
  return (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    <img
      ref={ref}
      {...props}
      className={`${className} img-${state}`.trim()}
      onLoad={(e) => {
        setState('loaded');
        onLoad?.(e);
      }}
      onError={() => setState('failed')}
    />
  );
}
