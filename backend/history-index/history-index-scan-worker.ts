'use strict';

// Worker-thread entry for history-index deep scans. Parsing a whole recording
// takes seconds for long flights, and the backend thread also runs the 10 Hz
// telemetry loop. The coordinator keeps leases, summaries, SQLite and this
// worker's lifecycle, and sends one request at a time; this entry only reads
// the recording it is asked for.
const { parentPort } = require('node:worker_threads') as typeof import('node:worker_threads');
const timelineGenerator = require('../events/timeline-generator.js') as {
  buildListedCsvFlightFromPath: (_filePath: string) => Record<string, any> | null;
};
const { getFlightRecordsFromCsvFile } = require('../landing/flight-logbook.js') as {
  getFlightRecordsFromCsvFile: (
    _filePath: string,
    _options?: { bypassCache?: boolean; mtimeMs?: number },
  ) => Promise<{ landings: Record<string, any>[]; takeoffs: Record<string, any>[] }>;
};

type ScanRequest = { filePath: string; bypassCache: boolean; mtimeMs: number };
type ScanPort = NonNullable<typeof parentPort>;

async function scan(port: ScanPort, request: ScanRequest): Promise<void> {
  try {
    const flight = timelineGenerator.buildListedCsvFlightFromPath(request.filePath);
    const { landings, takeoffs } = await getFlightRecordsFromCsvFile(request.filePath, {
      bypassCache: request.bypassCache,
      mtimeMs: request.mtimeMs,
    });
    port.postMessage({ ok: true, flight, landings, takeoffs });
  } catch (error) {
    port.postMessage({ ok: false, error: error instanceof Error ? error.message : 'History scan failed' });
  }
}

if (parentPort) {
  const port = parentPort;
  port.on('message', (request: ScanRequest) => {
    void scan(port, request);
  });
}

export {};
