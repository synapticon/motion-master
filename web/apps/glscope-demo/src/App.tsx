import { useEffect, useRef, useState } from 'react';
import { Glscope, type Rgba } from 'glscope';
import { Button, PageHeader } from '@synapticon/ui';

const LIGHT_BACKGROUND: Rgba = [1, 1, 1, 1];
// grey-900 of the Synapticon theme, #191817.
const DARK_BACKGROUND: Rgba = [0x19 / 255, 0x18 / 255, 0x17 / 255, 1];

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

/**
 * Holds one chart. The effect makes a new canvas for each chart, because a canvas keeps its
 * context for life: after `destroy`, the same canvas gives back the lost context, and React in
 * strict mode runs the effect twice in development.
 */
function Chart({ background }: { background: Rgba }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) {
      return;
    }
    const canvas = document.createElement('canvas');
    container.append(canvas);
    const scope = new Glscope(canvas, { background });
    scope.draw();
    return () => {
      scope.destroy();
      canvas.remove();
    };
  }, [background]);

  return <div ref={containerRef} className="border border-grey-700 w-fit" />;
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
