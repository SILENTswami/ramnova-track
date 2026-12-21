/**
 * Opens .xlsx, .xls, .csv and .xml files as plain rows.
 * `raw` stops the reader guessing at text dates: it assumes the American order and would swap day and month.
 */
export function readWorkbook(XLSX, bytes, filename = '') {
  const isText = /\.(csv|tsv|txt)$/i.test(filename);
  const book = isText
    ? XLSX.read(new TextDecoder('utf-8').decode(bytes), { type: 'string', raw: true, dense: true })
    : XLSX.read(bytes, { type: 'array', raw: true, dense: true });
  const sheets = book.SheetNames.map((name) => ({ name, rows: XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, raw: true, defval: null, blankrows: true }) })).filter((s) => s.rows.length);
  return { sheets };
}
