// Write many parameters of one or more devices in one request (POST /api/devices/parameters/write).
//
// Each argument is SLAVE:INDEX:SUBINDEX=VALUE. An integer is decimal or 0x-prefixed hex, a number
// with a fraction is a real number, and any other text is a string. The server converts each value
// to the data type of the parameter. It sends the value in the process data when the object is
// output-mapped and the device exchanges process data, and with an SDO write otherwise. The program
// prints one line for each value, and ends with exit code 1 when one was not written.
//
// A write to a parameter that controls the drive, such as a target, takes effect at once. Run
// store-parameters.ts to keep the values across a power cycle.
//
// Opens the fieldbus driver, scans and moves the devices to PREOP first when needed. A device in
// SAFEOP or OP stays there.
//
//     pnpm example examples/write-parameter-values.ts 1:0x6060:0=8 2:0x6060:0=8
//     pnpm example examples/write-parameter-values.ts 1:0x607D:1=-100000 1:0x607D:2=100000

import {
  AlState,
  MotionMasterClient,
  objectAddressText,
  run,
} from '@synapticon/motion-master-client';
import { type Assignment, assignment, cli } from './options';

async function main(): Promise<void> {
  const [assignments] = cli()
    .description(
      'Write many parameters of one or more devices in one request (POST /api/devices/parameters/write).',
    )
    .argument(
      '<SLAVE:INDEX:SUBINDEX=VALUE...>',
      'a value to write, such as 1:0x6060:0=8',
      (text: string, previous: Assignment[] | undefined) => [...(previous ?? []), assignment(text)],
    )
    .parse().processedArgs as [Assignment[]];

  const client = await MotionMasterClient.fromConfig();
  await client.init();
  const positions = [...new Set(assignments.map(([position]) => position))].sort((a, b) => a - b);
  await client.ensureState(AlState.PREOP, { positions });

  let failed = false;
  for (const result of await client.writeParameterValues(assignments)) {
    const address = objectAddressText(result.index, result.subindex);
    const outcome = result.error ?? `written by ${result.via?.toUpperCase()}`;
    failed ||= result.error !== null;
    console.log(`slave ${result.slavePosition} ${address}: ${outcome}`);
  }
  if (failed) {
    process.exit(1);
  }
}

await run(main);
