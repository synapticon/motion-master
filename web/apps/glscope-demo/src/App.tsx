import { useEffect, useRef, useState, type RefObject } from 'react';
import { Glscope } from 'glscope';
import { Button, PageHeader } from '@synapticon/ui';

const LIGHT_BACKGROUND = '#ffffff';
// grey-900 of the Synapticon theme.
const DARK_BACKGROUND = '#191817';

// ocean of the Synapticon theme.
const TRACE_COLOR = '#00849b';

// A small ring, so that it wraps after 20 appends and the wrap can be seen.
const CAPACITY = 2000;
// The rows of one append: 100 ms at 1 kHz.
const ROWS_PER_APPEND = 100;
// One period of the sine, in rows.
const PERIOD = 250;

/** Returns the sine value at a row. */
function sine(row: number): number {
  return Math.sin((2 * Math.PI * row) / PERIOD);
}

// Fixed data: a sine of 1000 rows, 4 periods over 1000 ms.
const FIXED_ROWS = 1000;
const fixedX = new Float64Array(FIXED_ROWS);
const fixedY = new Float64Array(FIXED_ROWS);
for (let i = 0; i < FIXED_ROWS; i++) {
  fixedX[i] = i;
  fixedY[i] = sine(i);
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

/**
 * Holds one chart, and puts it into `scopeRef` so that the buttons can reach it. The effect makes
 * a new canvas for each chart, because a canvas keeps its context for life: after `destroy`, the
 * same canvas gives back the lost context, and React in strict mode runs the effect twice in
 * development.
 */
function Chart({
  background,
  scopeRef,
}: {
  background: string;
  scopeRef: RefObject<Glscope | null>;
}) {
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
    const scope = new Glscope(canvas, {
      background,
      color: TRACE_COLOR,
      yRange: [-1.2, 1.2],
      capacity: CAPACITY,
    });
    scopeRef.current = scope;
    return () => {
      scopeRef.current = null;
      scope.destroy();
      canvas.remove();
    };
  }, [background, scopeRef]);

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
  const scopeRef = useRef<Glscope | null>(null);
  // The number of rows appended since the last switch to live data. It is also the x of the next
  // row, in ms.
  const [appended, setAppended] = useState(0);

  function append() {
    const x = new Float64Array(ROWS_PER_APPEND);
    const y = new Float64Array(ROWS_PER_APPEND);
    for (let i = 0; i < ROWS_PER_APPEND; i++) {
      x[i] = appended + i;
      y[i] = sine(appended + i);
    }
    scopeRef.current?.append(x, y);
    setAppended(appended + ROWS_PER_APPEND);
  }

  // A new background builds a new chart, which starts empty.
  function switchTheme() {
    setDark(!dark);
    setAppended(0);
  }

  function showFixed() {
    scopeRef.current?.setData(fixedX, fixedY);
    setAppended(0);
  }

  return (
    <div className={dark ? 'min-h-screen bg-grey-900 text-grey-100' : 'min-h-screen'}>
      <PageHeader
        eyebrow="glscope"
        title="Demo"
        description="A time-series chart that draws with WebGL2."
      />
      <div className="flex flex-col gap-4 px-8 py-7">
        <div className="flex items-center gap-3">
          <Button onClick={switchTheme}>{dark ? 'Light' : 'Dark'}</Button>
          <Button onClick={append}>Append 100 ms</Button>
          <Button onClick={showFixed}>Fixed data</Button>
          <span className="text-sm text-grey-600">
            {appended} rows appended, the ring holds {Math.min(appended, CAPACITY)} of {CAPACITY}
          </span>
        </div>
        <Chart background={dark ? DARK_BACKGROUND : LIGHT_BACKGROUND} scopeRef={scopeRef} />
      </div>
    </div>
  );
}
