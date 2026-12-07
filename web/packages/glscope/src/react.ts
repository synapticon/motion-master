// glscope as a React component. Each option is a prop. A changed prop goes to the chart through
// the set method of its option, so the chart keeps its data and its view. The data does not go
// through props: a page appends rows through the `Glscope` that the ref gives, because a render for
// every batch of rows would cost more than the drawing.

import {
  createElement,
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { Glscope, type GlscopeOptions } from './glscope.ts';
import { applyOptions, type OptionValues, type SettableOption } from './react-props.ts';

export type { SettableOption } from './react-props.ts';

/** The props of `GlscopeReact`: every option of the chart, and the look of its box. */
export interface GlscopeReactProps extends GlscopeOptions {
  /** The class of the box. The chart fills the box, so the box needs a size, for example from CSS. */
  className?: string;
  /** The style of the box. */
  style?: CSSProperties;
  /**
   * Gets the option and the error when the chart refuses the value of a prop. The chart then keeps
   * the value it had. Without this callback, the error is thrown during the commit, as any error of
   * a component is.
   */
  onOptionError?: (option: SettableOption, error: Error) => void;
}

/**
 * A chart in a box. The ref gives the `Glscope` of the chart, for its methods such as `append`,
 * `setData`, `clear` and `resetView`, or `null` while there is no chart.
 *
 * A prop that changes calls the set method of its option. A prop changes when its value is another
 * value or another object than before, so keep an array or an object the same while it does not
 * change, for example with `useState` or `useMemo`. A new `scales` object also gives each scale its
 * range again, which ends a zoom of the user.
 *
 * A new `capacity` builds a new chart, which starts empty. The callbacks may change on every render.
 */
export const GlscopeReact = forwardRef<Glscope, GlscopeReactProps>(
  function GlscopeReact(props, ref) {
    /** The box that holds the chart. */
    const boxRef = useRef<HTMLDivElement>(null);
    /** The chart, or `null` before it is built and after it is destroyed. */
    const scopeRef = useRef<Glscope | null>(null);
    /** The same chart, for the ref. A new chart renders once more, so the ref gets it. */
    const [scope, setScope] = useState<Glscope | null>(null);
    /** The props of the last render, which the callbacks of the chart read. */
    const propsRef = useRef(props);
    /** The value of each option given to the chart last, so an unchanged prop is not given again. */
    const givenRef = useRef<OptionValues>(new Map());
    /** The value of each option that the chart took. A new chart is built with these values. */
    const heldRef = useRef<OptionValues>(new Map());
    const { capacity } = props;

    // First of the effects, so the others see the props of this render.
    useLayoutEffect(() => {
      propsRef.current = props;
    });

    useLayoutEffect(() => {
      const box = boxRef.current;
      if (box === null) {
        return;
      }
      // The values the last chart took are valid, so the new chart takes them without an error.
      // The next effect gives it the props that differ from them.
      const scope = new Glscope(box, {
        ...(Object.fromEntries(heldRef.current) as GlscopeOptions),
        capacity,
        onGridChange: (scale, shown) => propsRef.current.onGridChange?.(scale, shown),
        onScaleRange: (scale, range) => propsRef.current.onScaleRange?.(scale, range),
        onScaleAuto: (scale, on) => propsRef.current.onScaleAuto?.(scale, on),
        onHover: (hover) => propsRef.current.onHover?.(hover),
        onCursors: (cursors) => propsRef.current.onCursors?.(cursors),
      });
      scopeRef.current = scope;
      setScope(scope);
      givenRef.current = new Map(heldRef.current);
      return () => {
        scopeRef.current = null;
        setScope(null);
        scope.destroy();
      };
    }, [capacity]);

    // After every render, and after a new chart: give the chart each prop that changed.
    useLayoutEffect(() => {
      const scope = scopeRef.current;
      if (scope === null) {
        return;
      }
      applyOptions(scope, props, givenRef.current, heldRef.current, (option, error) => {
        /** The callback of the page, if it has one. */
        const onOptionError = propsRef.current.onOptionError;
        if (onOptionError === undefined) {
          throw error;
        }
        onOptionError(option, error);
      });
    });

    // The types of React want a handle that is not null. A null handle sets the ref to null, which
    // is what the ref holds while there is no chart.
    useImperativeHandle(ref, () => scope as Glscope, [scope]);

    return createElement('div', { ref: boxRef, className: props.className, style: props.style });
  },
);
