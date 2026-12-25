// Read many parameters of one or more devices in one request (POST /api/devices/parameters/read).
//
// Each argument is SLAVE:INDEX:SUBINDEX. The server takes a value from the process data when the
// object is mapped and the device exchanges process data, and reads it with an SDO read otherwise. The
// program prints one line for each parameter, and ends with exit code 1 when one was not read.
//
// Opens the fieldbus driver, scans and moves the devices to PREOP first when needed. A device in
// SAFEOP or OP stays there.
//
//     pnpm example examples/read-parameter-values.ts 1:0x6041:0 2:0x6041:0
//     pnpm example examples/read-parameter-values.ts 1:0x6064:0 1:0x606C:0

import {
  AlState,
  MotionMasterClient,
  objectAddressText,
  run,
} from '@synapticon/motion-master-client';
import { cli, type ParameterAddress, parameterAddress } from './options';

async function main(): Promise<void> {
  const [objects] = cli()
    .description(
      'Read many parameters of one or more devices in one request (POST /api/devices/parameters/read).',
    )
    .argument(
      '<SLAVE:INDEX:SUBINDEX...>',
      'a parameter to read, such as 1:0x6041:0',
      (text: string, previous: ParameterAddress[] | undefined) => [
        ...(previous ?? []),
        parameterAddress(text),
      ],
    )
    .parse().processedArgs as [ParameterAddress[]];

  const client = await MotionMasterClient.fromConfig();
  await client.init();
  const positions = [...new Set(objects.map(([position]) => position))].sort((a, b) => a - b);
  await client.ensureState(AlState.PREOP, { positions });

  let failed = false;
  for (const result of await client.readParameterValues(objects)) {
    const address = objectAddressText(result.index, result.subindex);
    failed ||= result.error !== null;
    const outcome = result.error ? `: ${result.error}` : ` = ${JSON.stringify(result.value)}`;
    console.log(`slave ${result.slavePosition} ${address}${outcome}`);
  }
  if (failed) {
    process.exit(1);
  }
}

await run(main);
