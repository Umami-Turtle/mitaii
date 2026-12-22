import { Fragment, useLayoutEffect, useRef } from 'react';
import { joinBlock, lineRects } from '../../../extension/lib/manga/text.ts';
import type { MangaBlock } from '../../../extension/lib/manga/types.ts';

/** The text that was read, invisible over its picture, each line as long as it is there: so that pointing at a word finds it. */
export function BlockText({ block, lang, scale }: { block: MangaBlock; lang: string; scale: number }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const joined = joinBlock(block, lang);
  const rects = lineRects(block);
  const { vertical } = block;
  useLayoutEffect(() => {
    const range = document.createRange();
    for (const span of ref.current!.querySelectorAll('span')) {
      const rect = rects[Number(span.dataset.line)]!;
      span.style.transform = '';
      range.selectNodeContents(span);
      const own = range.getBoundingClientRect();
      const [is, wanted] = vertical ? [own.height, rect.y2 - rect.y1] : [own.width, rect.x2 - rect.x1];
      if (is) span.style.transform = `${vertical ? 'scaleY' : 'scaleX'}(${(wanted * scale) / is})`;
    }
  });
  let end = 0;
  return (
    <p ref={ref} className="block" lang={lang} data-vertical={vertical || undefined}>
      {joined.parts.map((part) => {
        const rect = rects[part.line]!;
        const text = joined.text.slice(part.start, part.start + part.to - part.from);
        const between = joined.text.slice(end, part.start);
        end = part.start + text.length;
        const [width, height] = [(rect.x2 - rect.x1) * scale, (rect.y2 - rect.y1) * scale];
        const across = vertical ? width : height;
        return (
          <Fragment key={part.line}>
            {between}
            <span data-line={part.line} style={{ left: rect.x1 * scale, top: rect.y1 * scale, ...(vertical ? { width } : { height }), lineHeight: `${across}px`, fontSize: across * 0.85 }}>
              {text}
            </span>
          </Fragment>
        );
      })}
    </p>
  );
}
