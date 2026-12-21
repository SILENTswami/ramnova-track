import writeExcelFile from 'write-excel-file/node';
import { KINDS } from '../shared/sheets.js';

const HEAD = { fontWeight: 'bold', backgroundColor: '#1E1E1E', textColor: '#FFFFFF', alignVertical: 'center', height: 22 };
const FORMAT = { money: '#,##0.00', number: '#,##0.##', percent: '0.0"%"' };
const NUMERIC = new Set(['money', 'number', 'percent']);

function cell(value, type) {
  if (value == null || value === '') return null;
  if (type === 'date') return { value: new Date(`${value}T00:00:00Z`), type: Date, format: 'dd-mmm-yyyy', align: 'left' };
  if (NUMERIC.has(type) && Number.isFinite(value)) return { value, type: Number, format: FORMAT[type] };
  return { value: String(value), type: String };
}

/** One worksheet from { name, columns: [{ key, label, type }], rows, totals }. */
function sheet({ name, columns, rows, totals }) {
  const data = [
    columns.map((c) => ({ value: c.label, type: String, align: NUMERIC.has(c.type) ? 'right' : 'left', ...HEAD })),
    ...rows.map((r) => columns.map((c) => cell(r[c.key], c.type))),
  ];
  if (totals && rows.length) data.push(columns.map((c, i) => {
    const base = i === 0 ? { value: 'Total', type: String } : totals[c.key] != null ? cell(totals[c.key], c.type) : { value: '', type: String };
    return { ...base, fontWeight: 'bold', topBorderStyle: 'thin', topBorderColor: '#1E1E1E' };
  }));
  const width = (c) => Math.min(42, Math.max(c.label.length + 4, c.type === 'date' ? 13 : 9, ...rows.slice(0, 300).map((r) => String(r[c.key] ?? '').length + 2)));
  return { data, sheet: name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), columns: columns.map((c) => ({ width: width(c) })), stickyRowsCount: 1 };
}

export const workbook = (sheets) => writeExcelFile(sheets.map(sheet)).toBuffer();

/** A blank sheet in the right format, with one example row and a page explaining each column. */
export function template(kind) {
  const { fields, label, hint } = KINDS[kind];
  const typeOf = (f) => (f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text');
  return workbook([
    { name: label, columns: fields.map((f) => ({ key: f.key, label: f.label, type: typeOf(f) })), rows: [Object.fromEntries(fields.map((f) => [f.key, f.example]))] },
    {
      name: 'How to fill',
      columns: [{ key: 'col', label: 'Column' }, { key: 'need', label: 'Needed?' }, { key: 'also', label: 'These headings work too' }],
      rows: [
        ...fields.map((f) => ({ col: f.label, need: f.required ? 'Yes' : 'Optional', also: f.aliases.slice(0, 5).join(', ') })),
        {}, { col: hint }, { col: 'Delete the example row before you import.' },
      ],
    },
  ]);
}
