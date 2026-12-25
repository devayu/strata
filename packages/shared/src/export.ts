function serializeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

function escapeCsvCell(text: string): string {
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function exportToCsv(
  rows: Record<string, unknown>[],
  columns?: string[],
): string {
  const cols =
    columns && columns.length > 0
      ? columns
      : Array.from(
          rows.reduce<Set<string>>((set, row) => {
            for (const key of Object.keys(row)) {
              set.add(key);
            }
            return set;
          }, new Set<string>()),
        );

  if (cols.length === 0) return '';

  const header = cols.map(escapeCsvCell).join(',');
  const lines = rows.map((row) =>
    cols.map((col) => escapeCsvCell(serializeCell(row[col]))).join(','),
  );
  return [header, ...lines].join('\n');
}

export function exportToJson(
  rows: Record<string, unknown>[],
  pretty = true,
): string {
  return JSON.stringify(rows, null, pretty ? 2 : undefined);
}

export function flattenDocumentForTable(
  doc: Record<string, unknown>,
  maxDepth = 2,
  prefix = '',
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(doc)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      !(value instanceof Date) &&
      !('$oid' in value) &&
      !('$date' in value) &&
      !('$numberDecimal' in value) &&
      maxDepth > 1 &&
      Object.keys(value).length > 0 &&
      Object.keys(value).length <= 8
    ) {
      Object.assign(
        result,
        flattenDocumentForTable(
          value as Record<string, unknown>,
          maxDepth - 1,
          path,
        ),
      );
    } else {
      result[path] = value;
    }
  }

  return result;
}
