# glscope

<!-- An absolute URL, so the logo shows on the npm page as well as on GitHub. -->

![glscope logo](https://raw.githubusercontent.com/synapticon/motion-master/main/web/packages/glscope/logo.svg)

[npm](https://www.npmjs.com/package/glscope) ·
[Demo](https://motion-master.synapticon.com/apps/glscope-demo/) ·
[Benchmark](https://motion-master.synapticon.com/apps/glscope-demo/benchmark.html) ·
[README](https://github.com/synapticon/motion-master/blob/main/web/packages/glscope/README.md)

glscope is a time-series chart for the browser, by Synapticon GmbH. It draws the traces with WebGL2,
and the rest, such as the axes and the labels, with the Canvas 2D API. It is made for many traces of
live or recorded data, for example the position, the velocity and the torque of eight servo drives
at 1 kHz.

The chart has these features:

- [Live data](#live-and-fixed-data) in a ring of fixed size, with pause and resume, or fixed data of
  any length.
- [Reduction](#reduction): when many rows fall on one pixel column, the chart draws only
  the smallest and the largest value.
- [Lanes](#lanes): plot areas stacked from top to bottom, one per group, per scale or by name.
- [Scales](#scales) with a fixed range or an auto range that follows the data.
- Zoom and pan with the [mouse](#mouse) or the [keys](#keys).
- A [hover line](#hover-and-cursors) with a label at each trace, and two measurement cursors, A
  and B.
- [Limits](#limits): a line at a value that the data must not pass, with a gradient on the side
  beyond it.
- [Traces of any width](#line-width), with round joins and smooth edges.
- [Themes](#themes-formats-and-locale): a light theme and a dark theme. A page can change every
  colour.
- Numbers in the language of the browser, or in a language that the page sets, such as `de-DE`.
- [Draw statistics](#draw-statistics) and the memory that the chart holds.
- Recovery from a lost WebGL context, with no data lost.
- A [React component](#react), `GlscopeReact`, in `glscope/react`.

## Install

```bash
npm install glscope
```

The package is an ES module with TypeScript types. It has no dependencies. React is an optional
peer dependency: only `glscope/react` needs it, from React 18 on.

The browser must support WebGL2. Without it, `new Glscope` throws an error. glscope is tested in the
major desktop browsers.

## Quick start

The chart fills its container, so the container needs a height:

```html
<div id="chart" style="height: 400px"></div>
```

```ts
import { Glscope } from 'glscope';

const scope = new Glscope(document.getElementById('chart')!, {
  traces: [
    { column: 1, label: 'Position', unit: 'inc', color: '#00849b', scale: 'position' },
    { column: 2, label: 'Velocity', unit: 'rpm', color: '#e0004d', scale: 'velocity' },
  ],
  scales: {
    position: { side: 'left', range: [-100_000, 100_000] },
    // The range before data arrives. Then the range follows the data.
    velocity: { side: 'right', range: [-3000, 3000], auto: true },
  },
});

// Live data: one array per column, x first. Call it as often as rows arrive.
scope.append([
  [0, 1, 2], // x, in ms. The axis shows seconds by default (see xScale).
  [10, 20, 30], // column 1
  [0, 5, 10], // column 2
]);

// Later, when the chart is no longer needed:
scope.destroy();
```

For recorded data, `setData` takes the whole columns at once. See [Live and fixed
data](#live-and-fixed-data).

An empty `<div>` gets its height from its content, and the chart adds none, so without a height the
container is 0 pixels high and the chart shows nothing.

A `<div>` takes the full width of its parent, so it needs no width. A container that gets its width
from its content needs one as well, for the same reason: a flex item in a row, an element with
`display: inline-block`, or an element with `position: absolute`.

The chart watches the size of its container. When the size changes, for example when the window
gets wider, the chart resizes its canvases and draws again. The page does not need to call a method
for this.

## Terms

glscope uses these terms. The sections below give the details.

- **Chart**: an instance of `Glscope`, made with `new Glscope(container, options)`. It draws into
  its container and holds the data, the view and the options.

### Data terms

- **Row**: one sample of every column at one moment.
- **Column**: one value for each row. Column 0 is x, which is a time in ms by default. Columns 1
  and up hold the signals.
- **Gap**: a `NaN` or a `null` in the data. A gap in x leaves out the whole row: no trace draws a
  point for it, and the hover line and the cursors skip it. A gap in a value leaves out the point of
  that one trace. When the chart reduces, a gap inside one pixel column does not show. A gap that
  reaches into another pixel column breaks the line.
- **Fixed data**: data that `setData` gives. It replaces all rows, and the chart shows every row.
- **Live data**: data that `append` adds to the ring.
- **Ring**: the store of live data. It keeps `capacity` rows. When it is full, a new row replaces
  the oldest row.
- **Window**: the span of x that live data shows.

### What the chart draws

- **Trace**: one column, drawn as one line. A trace has a label, a colour, a unit and a scale, and
  it can have a group and a lane.
- **Scale**: a named y range, with the side of its axis, an auto range and a grid. Every trace on a
  scale uses the same range, in every lane that shows the scale.
- **Home range**: the range that the page sets for a scale. A reset goes back to it.
- **Auto range**: a range that follows the data in the visible x, with `fitMargin` on each side.
- **Lane**: one plot area. Lanes stack from top to bottom, and every lane shares x. The `layout`
  puts the traces into lanes: one lane for all traces, one lane for each group, one lane for each
  scale, or one lane for each `lane` name of the traces.
- **Group**: a name that traces share, such as `Drive 1`. The `group` layout gives each group a
  lane, and a limit can apply to one group only.
- **Limit**: a line at a value of a scale that the data must not pass. The side outside the limit
  has a gradient.

### The view

- **View**: the visible span of x and the range of every scale.
- **Follow**: the state in which the newest row of live data stays at the right edge. A zoom, a pan
  or a selection of x stops it.
- **Pause**: the state in which the chart holds the rows on screen. New rows are collected beside
  them until the chart resumes.
- **Selection**: a drag in the plot that zooms to a span of x or of y.
- **Fit y**: an action that sets every scale to the data in the visible x.
- **Reset**: an action that goes back to the home state of x and of every scale. For x, the home
  state is to follow the data. During a pause, it is the visible x at the start of the pause. For a
  scale, the home state is its home range, or its auto range when auto is on.

### Values and drawing

- **Hover line**: a vertical line that follows the mouse and snaps to the nearest row. Each trace
  gets a label with its value.
- **Cursors A and B**: two rows that the user marks. Each hover label then also shows the
  difference B−A.
- **Pixel column**: one column of pixels of the plot, one device pixel wide. It is not a data
  column.
- **Reduction**: when many rows fall on one pixel column, the chart draws only the smallest and the
  largest value of that pixel column. It starts at `reductionThreshold` rows per pixel column.
- **Draw statistics**: the draws in the last second, and the mean CPU time and GPU time of a draw.

## Data

### Columns and gaps

The data is a set of columns of equal length. Each row holds one sample of every column.

- **Column 0 is x.** x can be in any unit. By default the chart reads x as a time in ms and
  writes it in seconds, such as `15.4 s`. `xScale` and `xUnit` set another unit. x must not
  decrease from one row to the next.
- **Each trace draws one column**, from column 1 on, on one scale.
- **A row with `NaN` as its x is a gap.** It has no point, and the hover line and the cursors
  skip it.
- **A `NaN` value is a gap in its trace.** The trace draws no point for that row. The other traces
  do.

### Live and fixed data

There are two kinds of data:

| Kind  | Method             | What it does                                                                       |
| ----- | ------------------ | ---------------------------------------------------------------------------------- |
| Fixed | `setData(columns)` | Replaces all data with the columns, as `Float64Array`s. The chart shows every row. |
| Live  | `append(columns)`  | Adds rows to a ring. When the ring is full, a new row replaces the oldest row.     |

Data that arrives in rows, one sample per row, can go in as it is. `setDataRows(rows)` and
`appendRows(rows)` do what `setData` and `append` do. A row is the x, then the value of every other
column, such as `[x, position, velocity]`. A `null` is a gap, as `NaN` is. The chart stores columns,
so it sorts each value into its column on the way in.

```ts
scope.appendRows([
  [0, 39, 1200],
  [1, 39, 1201],
  [2, null, null], // a gap in both traces
]);
```

`clear()` removes all rows and keeps every setting. The option `capacity` sets the number of rows
of the ring, 120 000 by default, which is 2 minutes at 1 kHz. The option `window` sets the visible
span of live data, 5000 ms by default. `setWindow` changes it.

### Following and pausing

While the chart follows the data, the newest row stays at the right edge. A zoom, a pan or a
selection of x stops it. New rows still go into the ring, so after `capacity` rows they replace the
rows on screen.

A pause keeps the rows on screen. `pause()` holds the view and the rows the chart has. New rows
from `append` are collected beside them, up to `capacity` rows, so a long pause keeps the newest
rows. Hover, the cursors and a zoom work on the paused rows. `resume()` adds the collected rows to
the ring in one step, and the view follows the newest row again. `clear()` and `setData()` also
end a pause. A reset does not end it: `resetX()` and `resetView()` go back to the visible x at the
pause, so a reset undoes a zoom into the paused rows.

`toggleLive()` and the Space key do what fits the state:

| State                                | `toggleLive()` and Space               |
| ------------------------------------ | -------------------------------------- |
| Live data, and the view follows it   | Pauses.                                |
| Paused                               | Resumes.                               |
| A zoom, a pan or a selection holds x | Follows the data again, with no pause. |

### State and memory

`dataInfo` reports the state: the rows, the capacity, the first and the last x, the visible rows,
the drawn points, whether the chart follows the data, whether it is paused, how many rows the
pause collected, the number of draws, the CPU time of the last draw, the size of the canvas in
device pixels, and the memory.

`dataInfo.memory` gives the bytes that the chart holds: `cpu` and `gpu`, and the parts of the
reduction in them, `reductionCpu` and `reductionGpu`. It counts every array, buffer and texture
whose size follows the rows or the canvas. `setData` keeps the arrays of the page and does not copy
them, so the columns of fixed data are in `cpu`, but they are the memory of the page. A browser
does not report the memory of the GPU, so the GPU bytes are the sizes that the chart asked for. The
overhead of the browser and the driver is not in either number.

`estimateMemory` gives the same numbers before the chart holds the data, for example to show what a
capacity costs before a page applies it:

```ts
import { estimateMemory } from 'glscope';

const memory = estimateMemory({
  rows: 120_000,
  traces: 64,
  live: false,
  reduction: true,
  canvasWidth: 2000,
  canvasHeight: 333,
  wideTraces: false,
});
```

It assumes one data column per trace and no gaps in the data, and it takes the canvas width as the
plot width. `wideTraces` says whether a trace has a width other than 1, because only then does the
chart hold the cover images (see [Line width](#line-width)).

### Copying the data

`copyColumns()` copies the data that the chart holds as one array per column, x first. Each array
starts with the oldest row. `copyColumns('visible')` copies only the rows inside the visible x,
after a zoom or a pan. A page uses it to export the data or to compute statistics over it. It copies
every row it returns, so a page calls it when needed, not for every frame. `copyRows()` copies the
same data as one array per row, with `null` for a gap, the form that `appendRows` takes. It builds
one array per row, so `copyColumns` is faster for many rows.

### Reduction

When many rows fall on one pixel column, the chart draws only the smallest and the largest value of
that pixel column. The picture stays the same, and the GPU draws far fewer points. Only a gap
inside one pixel column does not show (see [Gap](#data-terms)). The reduction does some work for
each pixel column of each trace in each draw, so with few rows per pixel column it costs more than
it saves.
The option `reductionThreshold` sets how many visible rows per pixel column the chart needs before
it reduces, 4 by default. The option `reduction` turns the reduction off.

The reduction keeps its own data: a pyramid of each column, which holds the minimum and the maximum
of blocks of rows, and a copy of each column and of the pyramids on the GPU. It builds them at the
first draw that reduces. `setReduction(false)` frees them, together with the textures of the
min/max pass and the buffer of the reduced points. The next draw that reduces builds them again.

## Line width

The field `width` of a trace sets the width of its line in CSS pixels, 1 by default. Any width
larger than 0 is allowed, such as 1.5.

WebGL draws a line only 1 pixel of the canvas wide. So only a width of exactly 1 draws as a plain
line, the fastest way. At the ratio that the chart draws at, see [Pixel ratio](#pixel-ratio), a
plain line is 1 / ratio CSS pixels wide: at a ratio of 2 it is half a CSS pixel wide, as thin as a
width of 0.5. Any other width, also one below 1, draws each segment as a rectangle of two triangles.

One draw call draws every segment of a run of rows. Live data that wraps around the end of the ring
is two runs, so it takes two draw calls. At every width, a segment with a gap at one end is not
drawn (see [Gap](#data-terms)).

The rectangles of a wide trace do not go onto the canvas directly. Each one writes how much of each
pixel it covers into a cover image, an image off the canvas that keeps the highest coverage of each
pixel. Then a pass lays the cover image onto the canvas, so each pixel is blended once. Where
segments overlap, which is most of the line when there are more rows than pixels, the edges stay as
smooth as one segment and do not grow darker. Four traces share one cover image, one per colour
channel. The chart has four cover images, so one pass lays up to 16 wide traces onto the canvas.
Each cover image costs four bytes per pixel of the canvas, 16 bytes per pixel together. That is
about 10.7 MB for a canvas of 2000 × 333 device pixels. The chart holds them only while a trace that
draws is wide, and frees them when none is.

| Option      | Default   | Meaning                                                                                                            |
| ----------- | --------- | ------------------------------------------------------------------------------------------------------------------ |
| `joins`     | `'round'` | `'round'` gives each segment round ends, which closes the notch at a corner. `'none'` draws plain rectangles.      |
| `antialias` | `true`    | Smooths the edges of a wide line. A line of width 1 keeps the antialiasing that the browser applies to the canvas. |

With `'round'`, two segments overlap where they meet. The cover image keeps the highest coverage
there, so a join gets the same alpha as the rest of the line, also for a trace colour with alpha
below 1.

## Pixel ratio

A screen has a pixel ratio: the number of device pixels per CSS pixel. It is about 1 on many
desktop screens, 2 on many laptops, and 3 or more on many phones. The chart draws at that ratio,
and the GPU fills every pixel. At a ratio of 3.5, a chart has about 12 times the pixels of the same
chart at a ratio of 1.

The option `maxPixelRatio` caps the ratio that the chart draws at. It is any number larger than 0,
and there is no cap by default. On a screen whose ratio is above the cap, the canvases get fewer
pixels, and the browser scales them up to their size on the page. Lines and text keep their size in
CSS pixels, but turn a little softer. The mouse and touch positions still hit the right row and the
right cursor. When the [draw statistics](#draw-statistics) show a high GPU time on a screen with a
high ratio, a cap is the first thing to try.

```ts
const scope = new Glscope(container, { maxPixelRatio: 2 });
scope.setMaxPixelRatio(Infinity); // no cap
```

`setMaxPixelRatio` changes the cap, and `Infinity` removes it. The cover images of wide traces
follow the canvas, so a cap also saves GPU memory. `dataInfo` reports the ratio that the chart draws
at as `pixelRatio`.

## Lanes

A lane is one plot area. The lanes stack from top to bottom in the order their first trace appears,
with equal heights, and share the x axis. Each lane shows the axes of only the scales its traces
use. A trace whose scale does not exist gets no lane. The option `layout` gives each trace its lane,
and `setLayout` changes it later:

| Layout     | Lanes                                                                |
| ---------- | -------------------------------------------------------------------- |
| `'one'`    | One lane for all traces. The default.                                |
| `'group'`  | One lane for each `group` of the traces, such as one lane per drive. |
| `'scale'`  | One lane for each scale.                                             |
| `'manual'` | One lane for each `lane` name of the traces.                         |

In `'group'` and `'manual'`, the traces without a `group` or a `lane` share one lane.

`laneGap` sets the gap between two lanes, 12 CSS pixels by default, and `setLaneGap` changes it. A
lane whose axis shows a unit above it gets at least the room for that line of text.

## Scales

A scale maps values to the height of a lane. A trace names its scale in `scale`. When a trace names
none, it takes the first scale.

The order of `scales` is the order in which the axes stack outward. A trace that names a scale that
does not exist draws nothing. A scale that traces in several lanes use has one range in all of them.

```ts
scales: {
  position: { side: 'left', range: [-100_000, 100_000], axis: true, grid: true, auto: false },
}
```

| Field   | Meaning                                                                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `side`  | The side of the plot for its axis: `'left'` or `'right'`. Axes on one side stack outward.                                                        |
| `range` | The value at the bottom and the value at the top of the plot. With `auto` on, the range before there is data.                                    |
| `axis`  | Whether its axis is drawn. Drawn by default.                                                                                                     |
| `grid`  | Whether its horizontal grid is drawn in a lane with more than one scale. When it is not set, only the first scale of such a lane draws its grid. |
| `auto`  | Whether the range follows the data in the visible x. Off by default.                                                                             |

An auto range takes the smallest and the largest value in the visible x, adds `fitMargin` on each
side, 5 % by default, and widens each end to the next multiple of a round step: 1, 2 or 5 times a
power of ten, about 1/20 of the range. It grows at once. It shrinks only after the data fits a
smaller range for `autoShrinkDelay` ms, 1000 by default.

The range that the page sets is the home range of the scale. A wheel, a drag, a selection, a y key,
Fit y and `setScaleRange` turn the auto range off. `setScaleAuto` turns it on or off, and an auto
range then fits the data from the next frame. A reset goes back to the home state: the home range,
or the auto range when the page set one.

`setScales` replaces every scale, and each new range is also the new home range. `onScaleRange`
tells the page when the user changed a range, `onScaleAuto` when the chart turned an auto range on
or off, and `onGridChange` when a grid toggle showed or hid a grid. A page that keeps its own copy
of the scales updates it there, so a later `setScales` keeps what the user chose.

With `axisUnits` on, each axis shows the unit of its traces above it, when they all have the same
unit. It is off by default. With `gridToggles` on, the default, a small icon below each y axis of
the last lane shows or hides the grid of its scale. `setScaleGrid`, `setFitMargin`,
`setAutoShrinkDelay`, `setAxisUnits` and `setGridToggles` change these later.

## Mouse

| Where  | Action                      | Result                                                                                                                                                              |
| ------ | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plot   | Click                       | Places cursor A, then cursor B. A third click starts again with A.                                                                                                  |
| Plot   | Drag near a cursor          | Moves the cursor.                                                                                                                                                   |
| Plot   | Drag with the left button   | Selects a span and zooms to it. See below the table.                                                                                                                |
| Plot   | Drag with the middle button | Pans x and the scales of the lane.                                                                                                                                  |
| Plot   | Wheel                       | Zooms x. The value under the mouse stays under the mouse.                                                                                                           |
| Plot   | Shift and wheel             | Zooms every scale of the lane.                                                                                                                                      |
| Plot   | Double-click                | Resets the whole view.                                                                                                                                              |
| x axis | Drag                        | Pans x.                                                                                                                                                             |
| x axis | Shift and drag              | Zooms x around the value where the drag began: to the right zooms in, to the left zooms out. A drag over the whole plot zooms 4 times. For a mouse without a wheel. |
| x axis | Wheel                       | Zooms x.                                                                                                                                                            |
| x axis | Double-click                | Resets x.                                                                                                                                                           |
| y axis | Drag                        | Pans the scale of the axis.                                                                                                                                         |
| y axis | Shift and drag              | Zooms the scale of the axis around the value where the drag began: up zooms in, down zooms out.                                                                     |
| y axis | Wheel                       | Zooms the scale of the axis.                                                                                                                                        |
| y axis | Double-click                | Resets the scale of the axis.                                                                                                                                       |

A drag mostly across selects x, which every lane shares. A drag mostly up or down selects y for
every scale of the lane. Each shows the edges of its span in every lane that shares x or one of
those scales, because a scale has one range in every lane.

A double-click places no cursor. The cursors from before it stay.

A zoom or a pan of x stops following live data. Space or `toggleLive()` follows it again (see
[Following and pausing](#following-and-pausing)). A selection, a pan or a zoom of y turns the auto
range of those scales off (see [Scales](#scales)).

`zoomStep`, `panStep`, `wheelZoomFactor`, `dragZoomFactor` and `minXSpan` set how far a zoom or a
pan goes, and how far a zoom in can go. `clickDistance` sets how far the mouse can move during a
click, 4 CSS pixels by default. A longer move is a drag. `cursorGrabDistance` sets how near a drag
must start to a cursor to move it, 5 CSS pixels by default. [Options and
methods](#options-and-methods) gives every default.

## Keys

The chart takes keys only while it has the focus. A click on the chart or the Tab key gives it the
focus. A focus from the keyboard shows an outline inside the chart, in the theme colour `axisText`.
A click shows none, because the whole chart would get a frame on every click.

| Action                | Default keys                                          | Result                                                           |
| --------------------- | ----------------------------------------------------- | ---------------------------------------------------------------- |
| `panLeft`, `panRight` | ← →                                                   | Pans x.                                                          |
| `panUp`, `panDown`    | ↑ ↓                                                   | Pans the scales of the lane under the mouse.                     |
| `zoomInX`, `zoomOutX` | = and −, or + and − on the number pad                 | Zooms x.                                                         |
| `zoomInY`, `zoomOutY` | Shift with = and −, or with + and − on the number pad | Zooms the scales of the lane under the mouse.                    |
| `toggleLive`          | Space                                                 | Pauses, resumes, or follows the data after a zoom.               |
| `resetView`           | 0, also on the number pad, and Home                   | Resets x and every scale.                                        |
| `fitY`                | F                                                     | Fits every scale to the data in the visible x, with `fitMargin`. |
| `clearCursors`        | C                                                     | Removes both cursors.                                            |
| `cancel`              | Escape                                                | Cancels a selection, a drag, or a cursor A that waits for B.     |

The option `keys` changes the keys of some actions, and `setKeys` changes them later. An action that
the page leaves out keeps its default keys. A key is a
[`KeyboardEvent.code`](https://developer.mozilla.org/docs/Web/API/KeyboardEvent/code) value, so a
key keeps its place on every keyboard layout. `Shift+` before a code needs Shift. A key without
`Shift+` works with or without Shift, unless its `Shift+` form has an action of its own. An empty
list turns an action off. A key given to two actions, or an action that does not exist, throws an
error.

```ts
keys: { fitY: ['KeyY'], clearCursors: [] },
```

`DEFAULT_KEYS` holds the default map. The actions that do not need the mouse are also methods:
`panLeft`, `panRight`, `zoomInX`, `zoomOutX`, `toggleLive`, `resetView`, `fitY` and `clearCursors`.
So a page can give them buttons.

## Hover and cursors

The hover line follows the mouse. It snaps to the nearest row. Each trace gets a point and a label
with its name, its value and its unit. A label at the foot of the line shows x and the row number.
`hoverLabels` turns the labels off. [Options and methods](#options-and-methods) lists the sizes of
the line, the points and the labels.

`onHover` reports the row under the mouse, or `null`. The chart draws no legend: a page shows the
values from `onHover` where it wants them. With live data, `onHover` is called up to once per frame,
because the data moves under a mouse that stands still. The row index of a row drops as new rows
arrive.

The two cursors, A and B, mark two rows. A click places them, a drag moves one, and C or
`clearCursors()` removes both (see [Mouse](#mouse) and [Keys](#keys)). While both are placed, each
hover label also shows the difference B−A of its trace, and the span between them is shaded.
`onCursors` reports both cursors, `dx`, and the values of every trace at them. A cursor stays at its
x. Its row becomes `null` when the ring of live data has dropped the row.

A trace with a gap at the row has the value `null` in both reports.

## Limits

A limit is a value of one scale that the data must not pass, such as a software position limit. The
chart draws a line at the value, a gradient that fades from the line to the outside, and a label at
the right end of the line. The limits lie behind the traces.

The chart only draws a limit. It does not check the data against it, and a limit does not count in
an auto range or in Fit y, so a limit outside the data can lie outside the plot.

```ts
limits: [
  { scale: 'position', value: 90_000, side: 'upper', label: 'Software position limit' },
  { scale: 'position', value: -95_000, side: 'lower', label: 'Software position limit' },
],
```

| Field   | Meaning                                                                                             |
| ------- | --------------------------------------------------------------------------------------------------- |
| `scale` | The scale of the value.                                                                             |
| `value` | The value.                                                                                          |
| `side`  | `'upper'` when the outside is above the line, `'lower'` when it is below.                           |
| `label` | The name in the label, before the value. `hoverValueFormat` writes the value.                       |
| `unit`  | The unit in the label. The unit of the traces on the scale when it is not set.                      |
| `group` | Only lanes with a trace of this group draw the limit. Every lane with the scale when it is not set. |
| `color` | A hex colour. The `limit` colour of the theme when it is not set.                                   |
| `width` | The thickness of the line in CSS pixels, 2 by default.                                              |

`setLimits` replaces the limits. A value that is not finite, a side other than `'upper'` or
`'lower'`, a width not larger than 0, or a colour that is not a hex colour throws an error, and the
limits stay as they were. A limit on a scale that no lane shows draws nothing.

A label sits outside its line, or inside when the lane has no room outside. A label that would
overlap another label moves to the left of it.

A smooth fade at a low alpha shows bands, because a colour channel has only 256 steps. A grain of
random alpha breaks the bands up. `limitGrain` sets its strength from 0 to 1, 0.6 by default.
`limitFadeHeight` sets how far the gradient reaches outside the line, 48 CSS pixels by default, and
`limitFadeAlpha` its strength at the line, 0.15 by default. `showLimits` hides and shows all limits,
which stay set while they are hidden. Each of these options has a setter, such as `setLimitGrain`
and `setShowLimits`.

A lane can show traces of several groups, such as two drives, each with its own limits. A label then
names the group of its limit, such as `Drive 2 · Software position limit 85,000 inc`. `limitGroups`
sets when: `'auto'`, the default, names the group only in a lane that shows more than one group.
`'always'` names it in every lane, and `'never'` in none. A limit without a group is never named.
`setLimitGroups` changes it.

## Draw statistics

`showStats` shows a label in the top right corner of the first lane, such as `60 draws/s · CPU 0.4
ms · GPU 3.1 ms`. It is off by default. `setShowStats` turns it on and off.

- **draws/s** is the number of draws in the last second. The chart draws only after a change, such
  as new rows or a move of the view. An idle chart shows 0, and a chart with live data shows the
  rate of the screen, often 60. A lower rate with live data means that the chart or the page cannot
  keep up.
- **CPU** is the mean CPU time of `draw` in the last second. It counts all the work of a draw on the
  CPU: the reduction when it runs there, the axes and labels on Canvas 2D, and the WebGL calls. The
  GPU runs those calls later.
- **GPU** is the mean time the GPU took for a draw in the last second. It needs the WebGL extension
  `EXT_disjoint_timer_query_webgl2`. Not every browser offers it, and the label then shows `–`. A
  result comes back some frames after its draw, so the measurement adds no wait.

When `showStats` turns on, the counts start from zero. The chart counts nothing while the label is
off.

The label changes only when the chart draws. So that an idle chart does not keep showing its last
rate, the chart draws the label once more one second after its last draw. The label then shows 0
draws/s.

The label is for a person who watches the chart. A page that needs the numbers in code reads them
from `dataInfo`: `draws` is the number of draws since the chart was made, and `drawMs` is the CPU
time of the last draw. The page cannot read the GPU time.

A page can measure the GPU time of `draw` itself, with its own WebGL timer query. WebGL allows only
one timer query at a time. During such a draw the page's query runs and the chart skips its own, so
that draw adds no GPU time to the label.

## Themes, formats and locale

`lightTheme` and `darkTheme` hold every colour that is not a trace, the font, and two shares.
`boost` moves the trace and axis colours toward white or black for contrast. `scaleGridFade` sets
how far each grid moves from the colour of its axis toward the plot background, in a lane that draws
the grids of several scales. A page can copy one and change any field:

```ts
import { darkTheme } from 'glscope';

scope.setTheme({ ...darkTheme, limit: '#ff8800' });
```

A colour is a hex colour: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. A theme with a value that is
not valid throws an error, and the chart keeps the theme it had.

`fontSize` is 11 CSS pixels in both themes. The room for text grows and shrinks with it: the width
of a y axis, the height of the x axis, the room above a lane for a unit, the room per tick label and
the height of a limit label. So a larger font keeps its numbers inside the chart, and shows fewer
ticks.

The y labels come from `yTickFormat`. `siTickFormat`, the default, gives the whole axis one SI
prefix, such as `0.5M` and `1.0M`. `fullTickFormat` writes the full number. The values in the hover
labels and the limit labels come from `hoverValueFormat`. A page can pass its own function for both:
`yTickFormat` takes `(value, ticks, locale)` and `hoverValueFormat` takes `(value, locale)`, and
each returns the text. `setYTickFormat` and `setHoverValueFormat` change them later.

The x labels, the x at the hover line and the distance `B−A` show x times `xScale`, followed by
`xUnit`. The data does not change. The defaults, 0.001 and `s`, write x in ms as seconds.

| x holds         | `xScale` | `xUnit` | 15 400 reads |
| --------------- | -------- | ------- | ------------ |
| ms, shown in s  | 0.001    | `s`     | `15.4 s`     |
| µs, shown in s  | 0.000001 | `s`     | `0.0154 s`   |
| µs, shown in ms | 0.001    | `ms`    | `15.4 ms`    |
| a sample number | 1        | empty   | `15,400`     |
| degrees         | 1        | `°`     | `15,400 °`   |

The ticks fall on round values of the shown unit. The hover line and `B−A` show at least the
decimals of one x, so a step of one x shows. Time stamps in epoch µs take
`xScale: 0.000001` and `xUnit: 's'`.

`xOrigin` is the x that the labels count from. It is 0 by default. With `'first'`, the labels count
from the first row of the data, so an epoch time reads as `0 s`, `15.4 s`, and so on.

Every option that holds a span of x, such as `window` and `minXSpan`, is in the unit of x. With x
in µs, a window of 5 s is 5 000 000.

`locale` sets the language of every number the chart writes, such as `de-DE`, which writes
`1.234,5`. A format that the page sets gets the locale as an argument. The language of the browser
is the default.

## Options and methods

Every option is in `GlscopeOptions`, with a doc comment that gives its default. Every option but
`capacity` has a method that changes it later, with the name `set` and the option name, such as
`setLimits` for `limits`. A new capacity needs a new chart. Values lists what each option accepts,
and every number must be finite unless the row says `Infinity`. A value outside it throws an `Error`
that names the value. In `new Glscope` no chart is built. In a method the chart keeps the value it
had. The callbacks are in [Callbacks](#callbacks), and the data methods in [Data](#data).

| Option               | Values                                    | Default                      | Method                                                       |
| -------------------- | ----------------------------------------- | ---------------------------- | ------------------------------------------------------------ |
| `theme`              | a `GlscopeTheme`                          | `lightTheme`                 | `setTheme`                                                   |
| `traces`             | a list of `GlscopeTrace`                  | none                         | `setTraces`                                                  |
| `scales`             | `GlscopeScale` by name, at least one      | `y` from −1 to 1 on the left | `setScales`, `setScaleRange`, `setScaleAuto`, `setScaleGrid` |
| `layout`             | `'one'`, `'group'`, `'scale'`, `'manual'` | `'one'`                      | `setLayout`                                                  |
| `laneGap`            | 0 or more                                 | 12 CSS px                    | `setLaneGap`                                                 |
| `capacity`           | a whole number, 1 or more                 | 120 000 rows                 | none                                                         |
| `window`             | above 0                                   | 5000 ms                      | `setWindow`                                                  |
| `reduction`          | `true`, `false`                           | `true`                       | `setReduction`                                               |
| `reductionThreshold` | 1 or more                                 | 4 rows per pixel column      | `setReductionThreshold`                                      |
| `joins`              | `'round'`, `'none'`                       | `'round'`                    | `setJoins`                                                   |
| `antialias`          | `true`, `false`                           | `true`                       | `setAntialias`                                               |
| `maxPixelRatio`      | above 0, or `Infinity`                    | no cap                       | `setMaxPixelRatio`                                           |
| `yTickFormat`        | a `TickFormat`                            | `siTickFormat`               | `setYTickFormat`                                             |
| `xScale`             | above 0                                   | 0.001                        | `setXScale`                                                  |
| `xUnit`              | any text                                  | `'s'`                        | `setXUnit`                                                   |
| `xOrigin`            | a number, or `'first'`                    | 0                            | `setXOrigin`                                                 |
| `locale`             | a language tag, such as `de-DE`           | the browser's                | `setLocale`                                                  |
| `axisUnits`          | `true`, `false`                           | `false`                      | `setAxisUnits`                                               |
| `gridToggles`        | `true`, `false`                           | `true`                       | `setGridToggles`                                             |
| `autoShrinkDelay`    | 0 or more                                 | 1000 ms                      | `setAutoShrinkDelay`                                         |
| `zoomStep`           | above 0 and below 1                       | 0.8                          | `setZoomStep`                                                |
| `panStep`            | above 0 and below 1                       | 0.1                          | `setPanStep`                                                 |
| `wheelZoomFactor`    | above 0 and below 1                       | 0.9                          | `setWheelZoomFactor`                                         |
| `dragZoomFactor`     | above 0 and below 1                       | 0.25                         | `setDragZoomFactor`                                          |
| `fitMargin`          | 0 to 1                                    | 0.05                         | `setFitMargin`                                               |
| `minXSpan`           | above 0                                   | 1 ms                         | `setMinXSpan`                                                |
| `keys`               | a `GlscopeKeys`                           | `DEFAULT_KEYS`               | `setKeys`                                                    |
| `hoverLineWidth`     | 0 or more                                 | 1 CSS px                     | `setHoverLineWidth`                                          |
| `hoverLineDash`      | lengths of 0 or more                      | `[4, 3]`                     | `setHoverLineDash`                                           |
| `hoverPointRadius`   | 0 or more                                 | 3.5 CSS px                   | `setHoverPointRadius`                                        |
| `hoverLabels`        | `true`, `false`                           | `true`                       | `setHoverLabels`                                             |
| `hoverLabelPadding`  | 0 or more                                 | 4 CSS px                     | `setHoverLabelPadding`                                       |
| `hoverLabelHeight`   | 1 or more                                 | 16 CSS px                    | `setHoverLabelHeight`                                        |
| `hoverLabelGap`      | 0 or more                                 | 8 CSS px                     | `setHoverLabelGap`                                           |
| `hoverDeltaGap`      | 0 or more                                 | 12 CSS px                    | `setHoverDeltaGap`                                           |
| `hoverValueFormat`   | a `ValueFormat`                           | 1 decimal                    | `setHoverValueFormat`                                        |
| `cursorLineWidth`    | 0 or more                                 | 1 CSS px                     | `setCursorLineWidth`                                         |
| `cursorShade`        | `true`, `false`                           | `true`                       | `setCursorShade`                                             |
| `clickDistance`      | 0 or more                                 | 4 CSS px                     | `setClickDistance`                                           |
| `cursorGrabDistance` | 0 or more                                 | 5 CSS px                     | `setCursorGrabDistance`                                      |
| `limits`             | a list of `GlscopeLimit`                  | none                         | `setLimits`                                                  |
| `showLimits`         | `true`, `false`                           | `true`                       | `setShowLimits`                                              |
| `limitGroups`        | `'auto'`, `'always'`, `'never'`           | `'auto'`                     | `setLimitGroups`                                             |
| `limitGrain`         | 0 to 1                                    | 0.6                          | `setLimitGrain`                                              |
| `limitFadeHeight`    | 0 or more                                 | 48 CSS px                    | `setLimitFadeHeight`                                         |
| `limitFadeAlpha`     | 0 to 1                                    | 0.15                         | `setLimitFadeAlpha`                                          |
| `showStats`          | `true`, `false`                           | `false`                      | `setShowStats`                                               |

The view methods are `zoomInX`, `zoomOutX`, `panLeft`, `panRight`, `toggleLive`, `pause`,
`resume`, `resetView`, `resetX`, `resetScale`, `fitY` and `clearCursors`.

## Callbacks

| Option         | Called                                                                               |
| -------------- | ------------------------------------------------------------------------------------ |
| `onHover`      | When the row under the mouse or its values change, with the row or `null`.           |
| `onCursors`    | When a cursor is placed, moved or removed, with both cursors and the values at them. |
| `onScaleRange` | When the user changes the range of a scale: the mouse, a key or Fit y.               |
| `onScaleAuto`  | When the chart turns the auto range of a scale on or off.                            |
| `onGridChange` | When a click on a grid toggle shows or hides the grid of a scale.                    |

A page that keeps its own copy of the scales updates it in `onScaleRange`, `onScaleAuto` and
`onGridChange`. A later `setScales` then keeps what the user chose. The chart takes the callbacks
once, from the options, and no method changes them later. The React component passes a changed
callback on by itself.

## Lifetime

The chart draws in the next animation frame after a change, so many changes in one task cost one
draw. `draw()` draws at once. The browser sends no animation frames to a tab in the background, so
the chart draws again when the tab is shown. Rows that arrive in the meantime are kept.

`destroy()` removes the canvases, stops the resize observer and the timers, and frees the GPU
memory. After `destroy()`, the chart draws nothing.

The browser can take the WebGL context away, for example when the GPU resets or when a page holds
too many contexts. The page does nothing then. While the context is lost, the plot shows no new
frames, and `append` and `setData` go on taking rows. When the browser gives the context back, the
chart uploads its data again and draws as before.

## React

`glscope/react` holds `GlscopeReact`, the chart as a React component. Each option of the chart is a
prop. The ref gives the chart, a `Glscope`.

```tsx
import { useRef } from 'react';
import type { Glscope, GlscopeTrace } from 'glscope';
import { GlscopeReact } from 'glscope/react';

// Outside the component, so the array stays the same object on every render.
const TRACES: GlscopeTrace[] = [{ column: 1, label: 'Position', unit: 'inc', color: '#00849b' }];

function PositionChart() {
  const scopeRef = useRef<Glscope>(null);
  // Live data goes through the ref: scopeRef.current?.append(columns).
  return <GlscopeReact ref={scopeRef} className="h-96" traces={TRACES} window={10_000} />;
}
```

The rules of the component:

- **A changed prop calls the set method of its option.** The chart keeps its data and its view. A
  prop changes when its value is another value or another object than in the render before. So an
  array or an object that is made in the render, such as `traces={[...]}`, calls its set method on
  every render. Keep such a value in a constant, in state, or in `useMemo`.
- **A new `scales` object gives each scale its range again.** That ends a zoom of the user. So give
  the chart a new object only when the page changes a scale. Do not make one in `onScaleRange`,
  `onScaleAuto` or `onGridChange`, which report a change that the chart already has.
- **A prop that goes back to `undefined` keeps the value of the chart.** The exception is `locale`,
  where `undefined` is the language of the browser.
- **A new `capacity` builds a new chart.** The new chart starts empty, and keeps every other option.
- **The data does not go through props.** A page calls `append`, `appendRows`, `setData`,
  `setDataRows` and `clear` through the ref, because a render for every batch of rows costs more
  than the draw.
- **The callbacks can change on every render.** The chart calls the callback of the last render.
- **`onOptionError` gets a value that the chart refuses**, with the name of the option and the
  error. The chart then keeps the value it had, and it does not try the same value again. Without
  `onOptionError`, React throws the error as it throws any error of a component.

The ref is `null` before the chart is built and after it is destroyed.

## Demo

The demo in
[`web/apps/glscope-demo`](https://github.com/synapticon/motion-master/tree/main/web/apps/glscope-demo)
has a control for every option. It is served at
<https://motion-master.synapticon.com/apps/glscope-demo/>.

## Licence

MIT, copyright 2026 Synapticon GmbH. See [LICENSE](./LICENSE).
