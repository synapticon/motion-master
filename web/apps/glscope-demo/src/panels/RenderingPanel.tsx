import type { GlscopeJoins, GlscopeLayout } from 'glscope';
import type { ChartSizeTexts } from '../App.tsx';
import { CheckField, FieldGrid, Intro, NumberField, SelectField } from '../controls.tsx';
import { RENDERING_HELP, TAB_HELP } from '../help.ts';
import { LAYOUTS } from '../model.ts';

/** The joins, as options of a select. */
const JOIN_OPTIONS: [GlscopeJoins, string][] = [
  ['round', 'Round'],
  ['none', 'None'],
];

/**
 * The Rendering tab: the size of the chart, the lanes, the reduction, the look of a wide line and
 * the pixel ratio.
 */
export function RenderingPanel(props: {
  chartSizeTexts: ChartSizeTexts;
  onChartSizeChange: (field: keyof ChartSizeTexts, text: string) => void;
  onChartSizeCommit: () => void;
  layout: GlscopeLayout;
  onLayoutChange: (layout: GlscopeLayout) => void;
  laneGapText: string;
  onLaneGapChange: (text: string) => void;
  reduction: boolean;
  onReductionChange: (on: boolean) => void;
  reductionThresholdText: string;
  onReductionThresholdChange: (text: string) => void;
  joins: GlscopeJoins;
  onJoinsChange: (joins: GlscopeJoins) => void;
  antialias: boolean;
  onAntialiasChange: (on: boolean) => void;
  maxPixelRatioText: string;
  onMaxPixelRatioChange: (text: string) => void;
  showStats: boolean;
  onShowStatsChange: (on: boolean) => void;
}) {
  return (
    <>
      <Intro paragraphs={TAB_HELP.rendering.intro} />
      <FieldGrid>
        <NumberField
          help={RENDERING_HELP.chartWidth}
          value={props.chartSizeTexts.width}
          onChange={(text) => props.onChartSizeChange('width', text)}
          onCommit={props.onChartSizeCommit}
        />
        <NumberField
          help={RENDERING_HELP.chartHeight}
          value={props.chartSizeTexts.height}
          onChange={(text) => props.onChartSizeChange('height', text)}
          onCommit={props.onChartSizeCommit}
        />
        <SelectField
          help={RENDERING_HELP.layout}
          value={props.layout}
          options={LAYOUTS}
          onChange={props.onLayoutChange}
        />
        <NumberField
          help={RENDERING_HELP.laneGap}
          value={props.laneGapText}
          min={0}
          onChange={props.onLaneGapChange}
        />
        <CheckField
          help={RENDERING_HELP.reduction}
          checked={props.reduction}
          onChange={props.onReductionChange}
        />
        <NumberField
          help={RENDERING_HELP.reductionThreshold}
          value={props.reductionThresholdText}
          onChange={props.onReductionThresholdChange}
        />
        <SelectField
          help={RENDERING_HELP.joins}
          value={props.joins}
          options={JOIN_OPTIONS}
          onChange={props.onJoinsChange}
        />
        <CheckField
          help={RENDERING_HELP.antialias}
          checked={props.antialias}
          onChange={props.onAntialiasChange}
        />
        <NumberField
          help={RENDERING_HELP.maxPixelRatio}
          value={props.maxPixelRatioText}
          min={0}
          onChange={props.onMaxPixelRatioChange}
        />
        <CheckField
          help={RENDERING_HELP.stats}
          checked={props.showStats}
          onChange={props.onShowStatsChange}
        />
      </FieldGrid>
    </>
  );
}
