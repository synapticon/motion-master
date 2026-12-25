// Read the value of every parameter of a device, and print the entries that were not read.
//
// POST /api/devices/{slavePosition}/parameters/read reads the value of every entry of the parameter
// list and keeps the list. A PDO-mapped entry comes from the process image while the device
// exchanges process data, and every other entry is read by SDO. An entry that fails to read keeps
// its value, and its syncState turns from synced to stale. An entry that was never read is unknown.
// initialize-parameters.ts builds the list again and prints every value.
//
// Opens the fieldbus driver, scans and moves the device to PREOP first when needed, because the
// mailbox is live from PREOP up. A device in SAFEOP or OP stays there. A device with no parameter
// list gets one first, without values.
//
//     pnpm example examples/read-all-parameter-values.ts
//     pnpm example examples/read-all-parameter-values.ts --slave 2

import {
  AlState,
  MotionMasterClient,
  objectAddressText,
  run,
} from '@synapticon/motion-master-client';
import { cli, integer } from './options';

async function main(): Promise<void> {
  const { slave } = cli()
    .description(
      'Read the value of every parameter of a device, and print the entries that were not read.',
    )
    .option('--slave <n>', 'the position of the device on the bus', integer, 1)
    .parse()
    .opts<{ slave: number }>();

  const client = await MotionMasterClient.fromConfig();
  await client.init();
  await client.ensureState(AlState.PREOP, { positions: [slave] });

  if ((await client.parameters(slave)).length === 0) {
    console.log(`building the parameter list of slave ${slave}...`);
    await client.initializeParameters(slave);
  }

  console.log(`reading the parameter values of slave ${slave}...`);
  const start = performance.now();
  const params = await client.readAllParameterValues(slave);
  const seconds = (performance.now() - start) / 1000;

  for (const p of params) {
    if (p.readable && p.syncState !== 'synced') {
      console.log(
        `  ${objectAddressText(p.index, p.subindex)}  ${p.syncState.padEnd(8)}  ${p.name}`,
      );
    }
  }
  const readable = params.filter((p) => p.readable);
  const states = (['synced', 'stale', 'unknown', 'pending'] as const)
    .map((s) => `${readable.filter((p) => p.syncState === s).length} ${s}`)
    .join(', ');
  console.log(`${params.length} parameter(s) in ${seconds.toFixed(1)} s; readable: ${states}`);
}

await run(main);
