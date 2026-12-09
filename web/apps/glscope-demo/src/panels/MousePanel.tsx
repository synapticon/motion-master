import { Intro } from '../controls.tsx';
import { MOUSE_HELP, TAB_HELP } from '../help.ts';

/** The Mouse tab: what each mouse action does. The actions have no setting. */
export function MousePanel() {
  return (
    <>
      <Intro paragraphs={TAB_HELP.mouse.intro} />
      <table className="w-fit max-w-[960px] text-sm">
        <thead>
          <tr className="text-left text-xs text-grey-600">
            <th className="p-1 pr-4 font-normal">Where</th>
            <th className="p-1 pr-4 font-normal">Action</th>
            <th className="p-1 font-normal">Result</th>
          </tr>
        </thead>
        <tbody>
          {MOUSE_HELP.map((row) => (
            <tr key={`${row.where} ${row.action}`} className="align-top">
              <td className="p-1 pr-4 whitespace-nowrap">{row.where}</td>
              <td className="p-1 pr-4 whitespace-nowrap">{row.action}</td>
              <td className="p-1">{row.result}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
