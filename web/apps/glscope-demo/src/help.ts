// Every text that explains a control of the demo: its label, one sentence under it, and a longer
// text behind its help button. The texts are in one file, so their wording can be read and
// reviewed in one place. They follow the glscope README and the doc comments of `glscope.ts`.

import type { GlscopeAction } from 'glscope';

/** The texts of one control. */
export interface Help {
  /** The name of the control, as it shows beside the control. */
  label: string;
  /** One sentence that says what the control does. It shows under the control. */
  short: string;
  /** More detail and the caveats. The help button of the control shows it. */
  long?: string;
}

/** The tabs of the settings, in the order of the tab strip. */
export const TABS = [
  'data',
  'rendering',
  'axes',
  'hover',
  'view',
  'keys',
  'mouse',
  'limits',
  'traces',
  'theme',
] as const;

/** One tab of the settings. */
export type Tab = (typeof TABS)[number];

/** The title of each tab, and the text at its top that defines the terms the tab uses. */
export const TAB_HELP: Record<Tab, { title: string; intro: string[] }> = {
  data: {
    title: 'Data',
    intro: [
      'The demo makes its own data. It simulates drives, and each drive sends the same quantities. A quantity is one measured signal, such as the position or the velocity. Each pair of a drive and a quantity is one trace: one line on the chart.',
      'The data is a table of rows. A row holds one x, which is a time in ms, and one value for each trace. Live data adds rows as time goes on. Fixed data is a set of rows made at once.',
      'Live data goes into a ring: a store that keeps a fixed number of rows. When the ring is full, each new row replaces the oldest row.',
    ],
  },
  rendering: {
    title: 'Rendering',
    intro: [
      'These settings change how the chart draws the traces, not the data.',
      'A lane is one plot area. The lanes stack from top to bottom and share the x axis. A pixel column is one column of screen pixels of the plot.',
    ],
  },
  axes: {
    title: 'Axes',
    intro: [
      'x is the horizontal axis. In this demo, x is a time in ms. The chart can show x in any unit without a change of the data.',
      'A scale maps values to the height of a lane, and has a y axis. Each quantity of the demo has its own scale with its own range and unit, so position and velocity can share one lane.',
      'An auto range follows the data: the scale takes the smallest and the largest value in the visible x, and adds a margin of 5 %.',
    ],
  },
  hover: {
    title: 'Hover and cursors',
    intro: [
      'The hover line is the vertical line that follows the mouse over the plot. It snaps to the nearest row, and each trace gets a point and a label with its value.',
      'The cursors, A and B, mark two rows for a measurement. Click the plot to place A, and click again to place B. While both are placed, each hover label also shows the difference B−A, and the table under the chart shows the values at A and B.',
      'A CSS pixel is the pixel unit of the page. On a high-resolution screen, one CSS pixel is several screen pixels.',
    ],
  },
  view: {
    title: 'View',
    intro: [
      'The view is the part of the data that the plot shows. The mouse, the keys and the buttons under the chart zoom and pan it. A zoom changes the visible span. A pan moves it.',
      'On an axis, a drag pans and the wheel zooms. Shift and a drag zooms too, for a mouse without a wheel: up or to the right zooms in, around the value where the drag began.',
    ],
  },
  keys: {
    title: 'Keys',
    intro: [
      'The chart takes keys only while it has the focus. Click the plot or press Tab to give the chart the focus. A click also places cursor A. The border of the chart is red while it has the focus.',
      'Each field holds the keys of one action, separated by commas. A key is a KeyboardEvent.code value, such as KeyF or ArrowLeft, so a key keeps its place on every keyboard layout. Shift+ before a code needs Shift. An empty field turns the action off.',
      'The buttons under the chart show the first key of their action. Their tooltip shows every key of it.',
    ],
  },
  mouse: {
    title: 'Mouse',
    intro: [
      'The mouse actions of the chart are fixed, so this tab only lists them. The View tab sets how far each zoom and pan goes. "Click distance" in the Hover and cursors tab sets how far the mouse can move during a click. A longer move is a drag.',
    ],
  },
  limits: {
    title: 'Limits',
    intro: [
      'A limit is a value of one scale that the data must not pass, such as a software position limit. The chart draws a line at the value, a gradient that fades from the line to the outside, and a label at the right end of the line. The limits lie behind the traces.',
      'At start, each drive has an upper and a lower position limit, with values of its own.',
    ],
  },
  traces: {
    title: 'Traces',
    intro: [
      'A trace draws one data column as one line. The demo makes one trace for each drive and quantity, but this list can change each trace, remove it, or add another trace for any data column.',
      'A new number of drives or quantities in the Data tab replaces this list.',
    ],
  },
  theme: {
    title: 'Theme',
    intro: [
      'The theme holds every colour that is not a trace, and the font of the chart. The fields show the theme in use now, light or dark. The switch at the top of the page selects it.',
      'A colour is a hex colour: #rgb, #rgba, #rrggbb or #rrggbbaa. The colour picker has no alpha, so a pick keeps the alpha that the text had.',
    ],
  },
};

/** The controls of the bar at the top of the page. */
export const BAR_HELP = {
  run: {
    label: 'Run / Stop',
    short: 'Starts or stops the live data.',
    long: 'Live data makes rows at the sample rate and sends them to the chart every append interval, both set in the Data tab. Stop keeps the rows on the chart. Run goes on from the x where it stopped, with no gap. After Fixed data or Clear, Run starts again at x = 0, and the first rows replace the fixed data.',
  },
  fixed: {
    label: 'Fixed data',
    short: 'Stops the live data and replaces all rows with one generated set.',
    long: 'The set is "Fixed duration" long at the sample rate, both set in the Data tab: 300 s at 1000 Hz is 300,000 rows. It is not held in a ring, so the capacity does not limit it. It replaces the live data. The view shows all of it, and the cursors are removed.',
  },
  clear: {
    label: 'Clear',
    short: 'Removes all rows and the cursors. Live data starts again at x = 0.',
    long: 'Clear keeps the trace list of the Traces tab, every setting, and the range of each scale. x follows the data again, and a pause ends. Clear does not change Run or Stop: running live data starts again from x = 0, and stopped live data stays empty until Run.',
  },
  theme: {
    label: 'Theme',
    short: 'Switches the page and the chart between the light and the dark theme.',
    long: 'The first visit takes the theme of the operating system. The browser keeps your choice for the next visit. Each theme has its own chart colours, which the Theme tab changes. The data stays.',
  },
} satisfies Record<string, Help>;

/** The buttons under the chart. */
export const VIEW_BUTTON_HELP = {
  zoomIn: {
    label: 'Zoom in',
    short: 'Shows a shorter span of x, around the middle of the view.',
    long: 'The new span is the old span times "Zoom step" in the View tab, and never shorter than "Smallest x span". The view stops following live data.',
  },
  zoomOut: {
    label: 'Zoom out',
    short: 'Shows a longer span of x, around the middle of the view.',
    long: 'The new span is the old span divided by "Zoom step" in the View tab. The view stops following live data.',
  },
  panLeft: {
    label: 'Pan left',
    short: 'Moves the view toward smaller x, to older rows.',
    long: 'One pan moves the view by "Pan step" in the View tab, as a share of the visible span. The view stops following live data.',
  },
  panRight: {
    label: 'Pan right',
    short: 'Moves the view toward larger x, to newer rows.',
    long: 'One pan moves the view by "Pan step" in the View tab, as a share of the visible span. The view stops following live data.',
  },
  live: {
    label: 'Pause / Resume / Follow',
    short: 'Holds the view, or makes it follow the data again.',
    long: 'One toggle with three labels. Pause shows while the view follows the data. It holds the view, and new rows are collected beside the chart, up to the capacity. Resume shows during a pause. It adds the collected rows and follows the newest rows again. Follow shows after a zoom or a pan, when no rows were held back. It follows the newest rows again, or shows all rows of fixed data. The button is off for fixed data that the view already shows in full.',
  },
  resetView: {
    label: 'Reset view',
    short: 'Makes x follow the data again, and resets every scale to its home state.',
    long: 'During a pause, x goes back to the view at the pause, and the pause stays. The home state of a scale is its range in the Axes tab, or its auto range when it is on there. A double-click on the plot does the same. A double-click on the x axis resets only x, and on a y axis only that scale.',
  },
  fitY: {
    label: 'Fit y',
    short: 'Fits every scale to the values in the visible x, with the fit margin of the View tab.',
    long: 'A scale with no value in the visible x stays as it is. A fitted scale turns its auto range off. Reset view turns it on again where the Axes tab sets it.',
  },
  clearCursors: {
    label: 'Clear cursors',
    short: 'Removes cursor A and cursor B.',
    long: 'A click on the plot places A, the next click places B, and a third click starts again with a new A.',
  },
} satisfies Record<string, Help>;

/** The controls of the Data tab. */
export const DATA_HELP = {
  drives: {
    label: 'Drives (1 to 8)',
    short: 'The number of simulated drives.',
    long: 'Each drive sends every quantity, so the chart has drives × quantities traces. Drive 1 uses the colour of each quantity. Each later drive uses a lighter shade of the same colour, and the last drive is the lightest. A new number replaces the trace list, clears the chart and starts live data again from time 0.',
  },
  quantities: {
    label: 'Quantities (1 to 8)',
    short: 'The number of signals that each drive sends.',
    long: 'The quantities come in this order: position, velocity, torque, current, DC link voltage, temperature, following error and digital input. Each quantity has its own scale, colour and unit. The values are made up. They look plausible but are not data of a real drive. A new number replaces the trace list, clears the chart and starts live data again from time 0.',
  },
  window: {
    label: 'Window (ms)',
    short: 'The span of x that the chart shows while it follows live data.',
    long: 'The window is in the unit of x, which is ms in this demo. A zoom or a pan changes the visible span until the view follows the data again.',
  },
  capacity: {
    label: 'Capacity (rows)',
    short: 'The number of rows that the ring keeps for live data.',
    long: 'When the ring is full, each new row replaces the oldest row. 120,000 rows hold 2 minutes at 1 kHz. Memory grows with the capacity times the columns, one column per trace plus x. Each value takes 8 bytes on the CPU and 4 bytes on the GPU, or about 10 bytes on each once the reduction is in use. x takes about twice that. The memory estimate under the fields computes it for the values you type. The capacity applies when you press Enter or leave the field. A new capacity builds a new chart, which starts empty, and stops live data. Press Run to start it again.',
  },
  appendInterval: {
    label: 'Append interval (ms)',
    short: 'How often live data goes to the chart.',
    long: 'Each append sends every row that is due by then, so the interval changes the size of each append and not the number of rows. The chart draws at most once per frame of the screen, so an interval shorter than a frame does not draw more often. The browser waits at least 4 ms between two appends, so a shorter interval acts as 4 ms. A new interval applies at once.',
  },
  sampleRate: {
    label: 'Sample rate (Hz)',
    short: 'The rows per second that the generator makes, for live and for fixed data.',
    long: 'Every trace shares one x column, so every trace has the same sample rate. The highest rate is 100,000 Hz. A new rate applies from the next row.',
  },
  fixedDuration: {
    label: 'Fixed duration (s)',
    short: 'The length of the data that "Fixed data" makes.',
    long: 'The fixed data holds at most 5,000,000 rows: the duration times the sample rate.',
  },
  phaseStep: {
    label: 'Phase step per drive (°)',
    short: 'How far each drive is shifted in time from the drive before it.',
    long: 'The step is in degrees of a period. With a step of 0, every drive sends the same values, and the traces lie on top of each other.',
  },
  scalePerDrive: {
    label: 'Scale per drive',
    short: 'Gives each drive its own scale for each quantity, such as "Drive 2 Velocity".',
    long: 'Off, the drives share one scale per quantity, so a y zoom or a y pan in one lane moves every lane that shows the quantity. On, each drive has its own scales, so a y zoom stays in the lanes of that drive. The Axes tab then has a row per drive and quantity, and the limits of a drive move to the scale of that drive. "A lane per quantity" then gives each drive and quantity a lane.',
  },
  rangesFromGenerators: {
    label: 'Use generator ranges',
    short: 'Sets the range of each scale to the range of its generator.',
    long: 'Each range goes from min to max of the generator, widened by the noise and by 5 % on each side. Spikes are left out, because they would make the signal flat. The ranges go into the Axes tab.',
  },
  quantity: {
    label: 'Quantity',
    short: 'The quantity whose generator the fields after it change.',
    long: 'Each quantity has its own generator settings. Every drive uses the settings of the quantity, shifted by the phase step. A change of a generator field also sets the range of the scale of the quantity, as "Use generator ranges" does.',
  },
  waveform: {
    label: 'Waveform',
    short: 'The shape of the signal.',
    long: 'A step response rises in the first half of each period and falls in the second, with an overshoot and a ringing, as a spring and a damper do. Noise is random values between min and max, so it uses no period, phase or added noise. Slider holds the value that the slider sets, so live data steps to each new value. It shows how an auto range grows and shrinks.',
  },
} satisfies Record<string, Help>;

/** The number fields of the generator of one quantity. */
export const GENERATOR_HELP = {
  min: {
    label: 'Min',
    short: 'The lowest value of the shape, before noise.',
  },
  max: {
    label: 'Max',
    short: 'The highest value of the shape, before noise.',
  },
  periodMs: {
    label: 'Period (ms)',
    short: 'The length of one period of the shape.',
  },
  phaseDeg: {
    label: 'Phase (°)',
    short: 'The shift of the shape in time, in degrees of a period.',
  },
  noise: {
    label: 'Noise (share of range)',
    short: 'Random noise on top of the shape. 0.1 is 10 % of the range.',
  },
  spikeEverySeconds: {
    label: 'Spike interval (s)',
    short: 'One row far above the range every so many seconds. 0 makes no spikes.',
    long: 'A spike is three ranges above the max. It shows what an auto range and the reduction do with a single outlier.',
  },
  value: {
    label: 'Value',
    short:
      'The value of the slider waveform, from min to max. Live data takes it from the next row.',
    long: 'A move of the slider does not change the range of the scale, so an auto range follows the value. Set min and max wider than the range of the scale, and move the slider past the range to see the auto range grow, and back to see it shrink after the shrink delay. Fixed data holds the value it had when it was made.',
  },
} satisfies Record<string, Help>;

/** The controls of the Rendering tab. */
export const RENDERING_HELP = {
  chartWidth: {
    label: 'Chart width (CSS px)',
    short: 'The width of the chart. Empty gives the chart the full width of the page.',
    long: 'The handle at the bottom right corner of the chart sets the size too, and the field then shows the new width. A width below the smallest size of the chart or wider than the page is not applied.',
  },
  chartHeight: {
    label: 'Chart height (CSS px)',
    short: 'The height of the chart. Empty gives the chart its height from the page.',
    long: 'The handle at the bottom right corner of the chart sets the size too, and the field then shows the new height. A height below the smallest size of the chart is not applied.',
  },
  layout: {
    label: 'Layout',
    short: 'How the chart puts the traces into lanes.',
    long: 'One plot puts every trace into one lane. A lane per drive puts the traces of each drive into a lane of its own. A lane per quantity gives each scale a lane, so with a scale per drive each drive and quantity gets a lane. A lane per trace uses the lane name of each trace, which the Traces tab sets.',
  },
  laneGap: {
    label: 'Lane gap (CSS px)',
    short: 'The gap between two lanes.',
  },
  reduction: {
    label: 'Reduction',
    short:
      'Draws only the smallest and the largest value of each pixel column when many rows fall on it.',
    long: 'The picture stays the same, except that a gap inside one pixel column does not show, and the GPU draws far fewer points. The reduction does some work for each pixel column of each trace in each draw, so with few rows per pixel column it costs more than it saves. Turn it off and watch the draw statistics to see what it saves.',
  },
  reductionThreshold: {
    label: 'Reduce from (rows per pixel column)',
    short: 'How many visible rows per pixel column the chart needs before it reduces.',
    long: 'The lowest value is 1. The info line above the chart shows whether the last draw reduced.',
  },
  joins: {
    label: 'Joins',
    short: 'How two segments of a wide trace meet.',
    long: 'Round gives each segment round ends, which closes the notch at a corner. None draws plain rectangles. A join keeps the alpha of the trace colour, because the chart blends each pixel of a wide trace once. A trace of width 1 has no joins.',
  },
  maxPixelRatio: {
    label: 'Max pixel ratio',
    short:
      'The largest number of canvas pixels per CSS pixel that the chart draws at. Empty means no cap.',
    long: 'A screen with a high pixel ratio, such as a phone, has many device pixels per CSS pixel, and the GPU fills each of them. A cap draws fewer pixels, and the browser scales the canvas up to its size on the page. Lines and text then turn a little softer, but keep their size. The info line above the chart shows the ratio that the chart draws at.',
  },
  antialias: {
    label: 'Antialias',
    short: 'Smooths the edges of a wide trace.',
    long: 'A trace of width 1 keeps the smoothing of the browser. Set a width in the Traces tab to see the effect.',
  },
  stats: {
    label: 'Draw statistics',
    short:
      'Shows the draws per second and the mean CPU and GPU time of a draw, in the top right corner of the plot.',
    long: 'The chart draws only after a change, so an idle chart shows 0 draws/s. The "?" beside the info line above the chart explains each number.',
  },
} satisfies Record<string, Help>;

/** The numbers of the draw statistics in the top right corner of the plot. */
export const STATS_HELP = {
  draws: {
    label: 'draws/s',
    short: 'The number of draws in the last second.',
    long: 'The chart draws only after a change: new rows, a zoom, a pan or a new setting. It draws at most once per frame of the screen, so the appends that arrive in one frame share one draw. An append every 8 ms on a 60 Hz screen gives 60 draws/s, and an append every 50 ms gives 20 draws/s. An idle chart shows 0. A hover redraws only the overlay and is not counted. A rate below both means that the chart or the page cannot keep up.',
  },
  cpu: {
    label: 'CPU',
    short: 'How long one draw keeps the CPU busy, as a mean over the last second.',
    long: 'It counts what the chart does to prepare a frame: find the rows to show, draw the axes and the labels, and tell the GPU what to draw. It leaves out the work of the GPU itself, which GPU shows, and the copy of new rows, which happens when they arrive.',
  },
  gpu: {
    label: 'GPU',
    short: 'How long the GPU works on one draw, as a mean over the last second.',
    long: 'It counts the work the CPU gave the GPU in the draw: mostly the drawing of the traces, and with reduction on, finding the min and max of each pixel column. The axes and the labels are not in it, because the CPU draws them. The browser must offer a GPU timer, which Firefox and Safari often do not. Without one, GPU shows a dash (–) in place of a time.',
  },
} satisfies Record<string, Help>;

/** One mouse action of the chart: where it happens, what the user does, and what it does. */
export interface MouseAction {
  where: string;
  action: string;
  result: string;
}

/** The mouse actions of the chart, as the glscope README lists them. */
export const MOUSE_HELP: MouseAction[] = [
  {
    where: 'Plot',
    action: 'Click',
    result: 'Places cursor A, then cursor B. A third click starts again with A.',
  },
  { where: 'Plot', action: 'Drag near a cursor', result: 'Moves the cursor.' },
  {
    where: 'Plot',
    action: 'Drag with the left button',
    result:
      'Selects a span and zooms to it. A drag mostly across selects x. A drag mostly up or down selects y for every scale of the lane.',
  },
  {
    where: 'Plot',
    action: 'Drag with the middle button',
    result: 'Pans x and the scales of the lane.',
  },
  {
    where: 'Plot',
    action: 'Wheel',
    result: 'Zooms x. The value under the mouse stays under the mouse.',
  },
  { where: 'Plot', action: 'Shift and wheel', result: 'Zooms every scale of the lane.' },
  {
    where: 'Plot',
    action: 'Double-click',
    result: 'Resets the whole view. It places no cursor.',
  },
  { where: 'x axis', action: 'Drag', result: 'Pans x.' },
  {
    where: 'x axis',
    action: 'Shift and drag',
    result:
      'Zooms x around the value where the drag began. A drag to the right zooms in, and a drag to the left zooms out. For a mouse without a wheel.',
  },
  { where: 'x axis', action: 'Wheel', result: 'Zooms x.' },
  { where: 'x axis', action: 'Double-click', result: 'Resets x.' },
  { where: 'y axis', action: 'Drag', result: 'Pans the scale of the axis.' },
  {
    where: 'y axis',
    action: 'Shift and drag',
    result:
      'Zooms the scale of the axis around the value where the drag began. A drag up zooms in, and a drag down zooms out.',
  },
  { where: 'y axis', action: 'Wheel', result: 'Zooms the scale of the axis.' },
  { where: 'y axis', action: 'Double-click', result: 'Resets the scale of the axis.' },
];

/** The parts of the info line above the chart. */
export const INFO_HELP = {
  kind: {
    label: 'Live or Fixed',
    short: 'The kind of data that the chart holds.',
    long: 'Live data goes into a ring of "Capacity" rows, and a new row replaces the oldest row when the ring is full. Fixed data is one set of any length, which "Fixed data" gives.',
  },
  rows: {
    label: 'Rows',
    short:
      'The number of rows that the chart holds. For live data, it also shows the capacity of the ring and how full the ring is, in percent.',
  },
  range: {
    label: 'x from … to …',
    short: 'The x of the oldest row and of the newest row that the chart holds.',
  },
  sent: {
    label: 'Sent, dropped',
    short:
      'The rows that the demo sent since live data started, and the rows that the chart no longer holds.',
    long: 'A row is dropped when a newer row replaces it in the full ring, or when a pause collects more rows than the capacity.',
  },
  visible: {
    label: 'Visible rows',
    short: 'The rows inside the visible x, as the last draw counted them.',
  },
  drawn: {
    label: 'Points drawn',
    short: 'The points that the GPU drew in the last draw, for all traces together.',
    long: 'The words after the number say how the last draw worked. "every row" means that the chart drew a point for each visible row of each trace. "min and max per pixel column" means that many rows fell on one pixel column, so the chart drew only the smallest and the largest value of each column. "Reduction" and "Reduce from" in the Rendering tab set when the chart does that.',
  },
  pixelRatio: {
    label: 'Pixel ratio',
    short: 'The canvas pixels per CSS pixel that the chart draws at.',
    long: 'It is the pixel ratio of the screen, or "Max pixel ratio" in the Rendering tab when that is smaller.',
  },
  memory: {
    label: 'Memory',
    short: 'The memory that the chart holds on the CPU and on the GPU.',
    long: 'It counts the columns, the buffers and the textures of the chart, and with reduction on the pyramids and the copies of the columns. Fixed data is the arrays of the demo, which the chart keeps and does not copy. Turning "Reduction" off frees the part of the reduction. The browser and the driver add their own overhead, which the page cannot see. The estimate in the Data tab is for a capacity or a duration before it applies.',
  },
  view: {
    label: 'View',
    short: 'What the visible x does.',
    long: '"following" keeps the newest row at the right edge. "stopped" holds the x that a zoom, a pan or a selection left. "paused" holds the rows on screen and collects the new rows beside them.',
  },
} satisfies Record<string, Help>;

/** The controls of the Axes tab. */
export const AXES_HELP = {
  yFormat: {
    label: 'y labels',
    short: 'How the numbers on the y axes are written.',
    long: 'SI prefix gives the whole axis one prefix, such as 0.5M and 1.0M. Full number writes every digit.',
  },
  xScale: {
    label: 'x scale (x is ms)',
    short: 'The factor that x is multiplied by on the x axis, at the hover line and in B−A.',
    long: 'The data does not change. 0.001 with the unit s shows x in ms as seconds. 1 with an empty unit shows x as it is, such as a sample number.',
  },
  xUnit: {
    label: 'x unit',
    short: 'The unit after the x numbers.',
  },
  xOrigin: {
    label: 'x from the first row',
    short: 'Makes the x labels count from the first row of the data, not from 0.',
    long: 'The first row is the first row since the last clear. The data of this demo always starts at x 0, so here this changes no label. It matters for data whose x is a time stamp, such as epoch µs, which then reads as the time since the data started.',
  },
  locale: {
    label: 'Locale (empty: browser)',
    short: 'The language of every number that the chart writes, such as de-DE.',
    long: 'de-DE writes 1.234,5, and en-US writes 1,234.5. An empty field takes the language of the browser.',
  },
  gridToggles: {
    label: 'Grid toggles',
    short: 'Shows an icon below each y axis that shows or hides the grid of its scale.',
  },
  axisUnits: {
    label: 'Axis units',
    short: 'Shows the unit of the traces above each y axis.',
    long: 'An axis shows a unit only when all its traces have the same unit.',
  },
  scaleSide: {
    label: 'Side',
    short: 'The side of the plot for the axis.',
    long: 'Axes on one side stack outward.',
  },
  scaleMin: {
    label: 'Min',
    short: 'The value at the bottom of the plot.',
    long: 'Min and max are the home range of the scale. A zoom with the mouse writes the new range here.',
  },
  scaleMax: {
    label: 'Max',
    short: 'The value at the top of the plot.',
  },
  scaleAxis: {
    label: 'Axis visible',
    short: 'Whether the axis of the scale is drawn.',
  },
  scaleAuto: {
    label: 'Auto range',
    short: 'Makes the range follow the data in the visible x.',
    long: 'An auto range takes the smallest and the largest value in the visible x, adds a margin of 5 %, and rounds the ends. It grows at once. It shrinks only after the data fits a smaller range for "Auto shrink delay" in the View tab. A zoom or a pan of the scale turns it off. Reset view turns it on again.',
  },
  scaleGrid: {
    label: 'Grid',
    short: 'Whether the scale draws its horizontal grid in a lane with more than one scale.',
    long: 'Auto lets only the first scale of such a lane draw its grid. The grid toggle icons change this field too.',
  },
} satisfies Record<string, Help>;

/** The controls of the Hover and cursors tab. */
export const HOVER_HELP = {
  lineWidth: {
    label: 'Hover line width (CSS px)',
    short: 'The width of the hover line.',
  },
  lineDash: {
    label: 'Hover line dash (CSS px)',
    short: 'The dash pattern of the hover line, as lengths of dash and gap.',
    long: 'Write the lengths separated by commas, such as 4, 3. An empty field draws a solid line.',
  },
  pointRadius: {
    label: 'Hover point radius (CSS px)',
    short: 'The radius of the point where a trace crosses the hover line.',
    long: '0 draws no points.',
  },
  labels: {
    label: 'Hover labels',
    short:
      'Shows a label at each hover point, and a label with x and the row at the foot of the hover line.',
  },
  labelPadding: {
    label: 'Label padding (CSS px)',
    short: 'The space between the text of a hover label and its edge.',
  },
  labelHeight: {
    label: 'Label height (CSS px)',
    short: 'The height of a hover label.',
  },
  labelGap: {
    label: 'Label gap (CSS px)',
    short: 'The gap between the hover line and its labels.',
  },
  deltaGap: {
    label: 'Gap before B−A (CSS px)',
    short: 'The gap before the difference B−A in a hover label.',
    long: 'A hover label shows B−A only while both cursors are placed.',
  },
  valueFormat: {
    label: 'Label values',
    short: 'How the values in the hover labels and the limit labels are written.',
  },
  cursorLineWidth: {
    label: 'Cursor line width (CSS px)',
    short: 'The width of the lines of cursor A and cursor B.',
  },
  clickDistance: {
    label: 'Click distance (CSS px)',
    short: 'How far the mouse can move during a click.',
    long: 'A longer move is a drag, which selects a span to zoom to, and places no cursor.',
  },
  grabDistance: {
    label: 'Cursor grab distance (CSS px)',
    short: 'How near the mouse must be to a cursor to drag it.',
  },
  cursorShade: {
    label: 'Cursor shade',
    short: 'Shades the span between cursor A and cursor B.',
  },
} satisfies Record<string, Help>;

/** The controls of the View tab. */
export const VIEW_HELP = {
  zoomStep: {
    label: 'Zoom step',
    short: 'The new span after one zoom in, as a share of the old span.',
    long: '0.8 makes the span 80 % as wide. A zoom out divides by it. It applies to the buttons and the keys.',
  },
  panStep: {
    label: 'Pan step',
    short: 'How far one pan moves the view, as a share of the visible span.',
  },
  minXSpan: {
    label: 'Smallest x span (ms)',
    short: 'The smallest span of x that a zoom in can show.',
    long: 'The span is in the unit of x, which is ms in this demo.',
  },
  wheelZoomFactor: {
    label: 'Wheel zoom factor',
    short:
      'The new span after one notch of the mouse wheel toward the screen, as a share of the old span.',
    long: 'A notch away from the screen divides by it.',
  },
  dragZoomFactor: {
    label: 'Drag zoom factor',
    short:
      'The new span after a Shift drag over the whole plot on an axis, up or to the right, as a share of the old span.',
    long: '0.25 makes the span 4 times narrower. A drag the other way divides by it. A drag over half the plot zooms half as far: 2 times for 0.25.',
  },
  fitMargin: {
    label: 'Fit margin',
    short: 'The room that Fit y and an auto range leave above and below the data.',
    long: 'It is a share of the range of the data: 0.05 adds 5 % on each side. 0 puts the highest and the lowest value on the edges of the plot. An auto range takes a new margin at once. A range that Fit y set keeps its margin until the next Fit y.',
  },
  autoShrinkDelay: {
    label: 'Auto shrink delay (ms)',
    short: 'How long the data must fit a smaller range before an auto range shrinks.',
    long: 'An auto range grows at once, but waits to shrink, so it does not jump with each period of the data. 0 shrinks at once.',
  },
} satisfies Record<string, Help>;

/** What each key action does. */
export const KEY_ACTION_HELP: Record<GlscopeAction, string> = {
  panLeft: 'Pans x to older rows.',
  panRight: 'Pans x to newer rows.',
  panUp: 'Pans the scales of the lane under the mouse up.',
  panDown: 'Pans the scales of the lane under the mouse down.',
  zoomInX: 'Zooms x in.',
  zoomOutX: 'Zooms x out.',
  zoomInY: 'Zooms the scales of the lane under the mouse in.',
  zoomOutY: 'Zooms the scales of the lane under the mouse out.',
  toggleLive: 'Holds the view, or makes it follow the data again.',
  resetView: 'Resets x and every scale.',
  fitY: 'Fits every scale to the data in the visible x.',
  clearCursors: 'Removes both cursors.',
  cancel: 'Cancels a selection, a drag, or a cursor A that waits for B.',
};

/** The controls of the Limits tab. */
export const LIMIT_HELP = {
  show: {
    label: 'Show limits',
    short: 'Shows or hides every limit.',
  },
  groups: {
    label: 'Group in label',
    short: 'When a limit label names the group of its limit, such as Drive 2.',
    long: 'Auto names the group only in a lane that shows more than one group, such as the lane of one plot with two drives. A limit without a group is never named.',
  },
  grain: {
    label: 'Grain (0 to 1)',
    short: 'The strength of the random grain in the gradient of a limit.',
    long: 'A smooth fade at a low alpha shows bands, because a colour channel has only 256 steps. The grain breaks the bands up. 0 is no grain.',
  },
  fadeHeight: {
    label: 'Fade height (CSS px)',
    short: 'The height of the gradient on the outside of a limit.',
  },
  fadeAlpha: {
    label: 'Fade alpha (0 to 1)',
    short: 'The strength of the gradient at the line.',
  },
  add: {
    label: 'Add limit',
    short: 'Adds an upper limit at 0 on the first scale.',
  },
} satisfies Record<string, Help>;

/** The columns of the limit table. */
export const LIMIT_COLUMN_HELP: [string, string][] = [
  ['Scale', 'The scale of the value.'],
  ['Side', 'Upper when the outside is above the line, lower when it is below.'],
  ['Label', 'The name in the label, before the value.'],
  ['Value', 'The value of the limit, in the unit of the scale.'],
  ['Unit', 'The unit in the label. Empty takes the unit of the traces on the scale.'],
  [
    'Group',
    'Only lanes with a trace of this group draw the limit. Empty draws it in every lane with the scale.',
  ],
  ['Colour', 'The colour of the line, the gradient and the label. Empty takes the theme colour.'],
  ['Width', 'The thickness of the line in CSS px. Empty is 2.'],
];

/** The controls of the Traces tab. */
export const TRACE_HELP = {
  column: {
    label: 'Data column',
    short: 'The data column that "Add trace" draws.',
    long: 'The new trace takes the label, colour, unit, scale, group and lane that the demo gives that column.',
  },
  add: {
    label: 'Add trace',
    short: 'Adds a trace for the selected data column.',
    long: 'Two traces can draw the same column, for example with two widths or on two scales.',
  },
} satisfies Record<string, Help>;

/** The columns of the trace table. */
export const TRACE_COLUMN_HELP: [string, string][] = [
  ['Column', 'The data column that the trace draws. Column 0 is x.'],
  ['Label', 'The name of the trace in the hover labels and the cursor table.'],
  ['Colour', 'The colour of the line.'],
  [
    'Width',
    'The width of the line in CSS px. Empty is 1. A width other than 1 draws the trace with joins and antialias from the Rendering tab.',
  ],
  ['Unit', 'The unit after the values of the trace.'],
  ['Scale', 'The scale that maps the values of the trace to the height of its lane.'],
  ['Group', 'The group of the trace, such as its drive. The layout "A lane per drive" uses it.'],
  ['Lane', 'The name of the lane of the trace. The layout "A lane per trace" uses it.'],
];

/** The controls of the Theme tab. */
export const THEME_HELP = {
  plotBackground: {
    label: 'Plot background',
    short: 'The background of the plot, behind the grid and the traces.',
  },
  grid: { label: 'Grid', short: 'The grid lines inside the plot.' },
  border: { label: 'Border', short: 'The border around the plot.' },
  axisText: {
    label: 'Axis text',
    short: 'The ticks and numbers of the x axis.',
    long: 'A y axis takes the colour of its first trace.',
  },
  hoverLine: { label: 'Hover line', short: 'The vertical line that follows the mouse.' },
  cursorA: { label: 'Cursor A', short: 'The line of cursor A.' },
  cursorB: { label: 'Cursor B', short: 'The line of cursor B.' },
  cursorSpan: {
    label: 'Cursor span',
    short: 'The shade between cursor A and cursor B.',
    long: 'It is drawn over the plot, so it needs alpha to let the traces show.',
  },
  selection: {
    label: 'Selection',
    short: 'The span that a drag selects.',
    long: 'It is drawn over the plot, so it needs alpha to let the traces show.',
  },
  limit: {
    label: 'Limit',
    short: 'The colour of a limit that sets no colour of its own.',
  },
  labelBackground: {
    label: 'Label background',
    short: 'The background of the labels at the hover line.',
    long: 'Alpha lets the plot show through a little.',
  },
  boost: {
    label: 'Boost',
    short: 'Moves the trace and axis colours toward white or black, so a trace keeps its contrast.',
    long: 'From -1 to 1. 0 draws the colours unchanged. 0.3 moves each colour 30 % of the way toward white, which suits a dark background. -0.3 moves it 30 % toward black.',
  },
  scaleGridFade: {
    label: 'Scale grid fade',
    short: 'How far the grid of a scale moves from its axis colour toward the background.',
    long: 'This applies only in a lane that draws the grids of several scales, so each grid shows which axis it belongs to. From 0 to 1. 0 draws the grid in the axis colour, and 1 hides it. A lane that draws one grid uses the Grid colour.',
  },
  fontFamily: {
    label: 'Font family',
    short: 'The font of the axis numbers and the labels, as in CSS, such as monospace.',
  },
  fontSize: {
    label: 'Font size (px)',
    short: 'The font size of the axis numbers and the labels, in CSS pixels.',
  },
  reset: {
    label: 'Reset',
    short: 'Sets every field of this theme back to the built-in value.',
    long: 'The other theme keeps its changes.',
  },
} satisfies Record<string, Help>;
