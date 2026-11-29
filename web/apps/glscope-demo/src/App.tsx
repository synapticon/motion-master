import { useEffect, useRef, useState } from 'react';
import { Glscope } from 'glscope';
import { Button, PageHeader } from '@synapticon/ui';

const LIGHT_BACKGROUND = '#ffffff';
// grey-900 of the Synapticon theme.
const DARK_BACKGROUND = '#191817';

// ocean of the Synapticon theme.
const TRACE_COLOR = '#00849b';

// A sine of 1000 points: 4 periods over 1000 ms.
const SAMPLES = 1000;
const x = new Float64Array(SAMPLES);
const y = new Float64Array(SAMPLES);
for (let i = 0; i < SAMPLES; i++) {
  x[i] = i;
  y[i] = Math.sin((2 * Math.PI * i) / 250);
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

/**
 * Holds one chart. The effect makes a new canvas for each chart, because a canvas keeps its
 * context for life: after `destroy`, the same canvas gives back the lost context, and React in
 * strict mode runs the effect twice in development.
 */
function Chart({ background }: { background: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) {
      return;
    }
    const canvas = document.createElement('canvas');
    // The canvas fills the box. The chart sizes its drawing buffer to match.
    canvas.className = 'block h-full w-full';
    container.append(canvas);
    const scope = new Glscope(canvas, { background, color: TRACE_COLOR, yRange: [-1.2, 1.2] });
    // The chart draws as soon as it knows the size of the canvas, and again on every resize.
    scope.setData(x, y);
    return () => {
      scope.destroy();
      canvas.remove();
    };
  }, [background]);

  // `resize` adds a handle at the bottom right corner. It needs `overflow-hidden`.
  return (
    <div
      ref={containerRef}
      className="h-[400px] min-h-24 w-full min-w-48 resize overflow-hidden border border-grey-700"
    />
  );
}

export default function App() {
  const [dark, setDark] = useState(darkQuery.matches);

  return (
    <div className={dark ? 'min-h-screen bg-grey-900 text-grey-100' : 'min-h-screen'}>
      <PageHeader
        eyebrow="glscope"
        title="Demo"
        description="A time-series chart that draws with WebGL2."
      />
      <div className="flex flex-col gap-4 px-8 py-7">
        <div>
          <Button onClick={() => setDark(!dark)}>{dark ? 'Light' : 'Dark'}</Button>
        </div>
        <Chart background={dark ? DARK_BACKGROUND : LIGHT_BACKGROUND} />
      </div>
    </div>
  );
}
