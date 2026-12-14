'use strict';

type CsvSplitOptions = {
  trimAndDropEmpty?: boolean;
};

type CsvParseOptions = {
  trimValues?: boolean;
};

// These flight-recording identifiers and labels remain text even when they
// contain only digits. Share this boundary between Logbook and Timeline so
// leading zeros and long identifiers survive both projections unchanged.
const TEXT_CSV_COLUMNS = new Set([
  'record_type', 'event_id', 'recording_session_id', 'flight_id', 'aircraft',
  'aircraft_profile_id', 'icao', 'runway',
]);

function isTextCsvColumn(column: string): boolean {
  return TEXT_CSV_COLUMNS.has(column);
}

function* iterateCsvLines(content: string | Buffer, options: CsvSplitOptions = {}): Generator<string> {
  const { trimAndDropEmpty = false } = options;
  let recordStart = 0;
  let inQuotes = false;

  // Quotes and line breaks are single-byte UTF-8 characters. For a verified
  // recording buffer, decode only the current logical record so a retained
  // aircraft name cannot keep an entire decoded flight alive.
  const codeAt = typeof content === 'string'
    ? (index: number) => content.charCodeAt(index)
    : (index: number) => content[index];
  const recordAt = typeof content === 'string'
    ? (end: number) => content.slice(recordStart, end)
    : (end: number) => content.toString('utf8', recordStart, end);

  for (let index = 0; index < content.length; index += 1) {
    const code = codeAt(index);

    if (code === 34) {
      if (inQuotes && codeAt(index + 1) === 34) {
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (!inQuotes && (code === 10 || code === 13)) {
      const record = recordAt(index);
      if (trimAndDropEmpty ? record.trim() : record) yield record;
      if (code === 13 && codeAt(index + 1) === 10) {
        index += 1;
      }
      recordStart = index + 1;
    }
  }

  if (recordStart < content.length) {
    const record = recordAt(content.length);
    if (trimAndDropEmpty ? record.trim() : record) yield record;
  }
}

function splitCsvLines(content: string, options: CsvSplitOptions = {}): string[] {
  return Array.from(iterateCsvLines(content, options));
}

function parseCsvLine(line: string, options: CsvParseOptions = {}): string[] {
  const { trimValues = false } = options;
  const values: string[] = [];
  let fieldStart = 0;
  let fieldParts: string[] | null = null;
  let inQuotes = false;

  // Unquoted fields take one slice. Only quoted/escaped fields need a small
  // parts array so quote removal retains the parser's existing behavior.

  function appendFieldPart(end: number): void {
    if (end <= fieldStart) return;
    if (!fieldParts) fieldParts = [];
    fieldParts.push(line.slice(fieldStart, end));
  }

  function finishField(end: number): void {
    let value: string;
    if (fieldParts) {
      appendFieldPart(end);
      value = fieldParts.join('');
    } else {
      value = line.slice(fieldStart, end);
    }
    values.push(trimValues ? value.trim() : value);
    fieldParts = null;
  }

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      appendFieldPart(index);
      if (inQuotes && line[index + 1] === '"') {
        if (!fieldParts) fieldParts = [];
        fieldParts.push('"');
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      fieldStart = index + 1;
    } else if (char === ',' && !inQuotes) {
      finishField(index);
      fieldStart = index + 1;
    }
  }

  finishField(line.length);
  return values;
}

function getCsvRowWidthError(headers: unknown[], values: unknown[], rowNumber: number): string | null {
  if (values.length === headers.length) return null;
  return `CSV row ${rowNumber} has ${values.length} columns; expected ${headers.length}`;
}

const csvApi = {
  getCsvRowWidthError,
  isTextCsvColumn,
  iterateCsvLines,
  parseCsvLine,
  splitCsvLines,
};

module.exports = csvApi;

export {};
