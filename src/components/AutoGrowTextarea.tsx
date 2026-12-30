import React, { useLayoutEffect, useRef } from 'react';
import { resizeTextareaToContent } from '../utils/autoGrowTextarea';

interface AutoGrowTextareaProps
  extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> {
  value: string;
  minHeight: number;
  onValueChange: (value: string) => void;
}

export const AutoGrowTextarea: React.FC<AutoGrowTextareaProps> = ({
  value,
  minHeight,
  onValueChange,
  className = '',
  onPaste,
  ...rest
}) => {
  const ref = useRef<HTMLTextAreaElement>(null);

  const resize = () => {
    resizeTextareaToContent(ref.current, minHeight);
  };

  useLayoutEffect(() => {
    const node = ref.current;
    resize();
    const onResize = () => resize();
    window.addEventListener('resize', onResize);
    const observer =
      node && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            resize();
          })
        : null;
    if (node && observer) observer.observe(node);
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [value, minHeight]);

  return (
    <textarea
      {...rest}
      ref={ref}
      value={value}
      rows={1}
      onChange={(event) => {
        onValueChange(event.target.value);
        resizeTextareaToContent(event.currentTarget, minHeight);
      }}
      onInput={(event) => {
        resizeTextareaToContent(event.currentTarget, minHeight);
      }}
      onPaste={(event) => {
        onPaste?.(event);
        window.requestAnimationFrame(() => resize());
      }}
      className={`resize-none overflow-hidden ${className}`.trim()}
      style={{ minHeight, ...(rest.style || {}) }}
    />
  );
};
