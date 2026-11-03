/** Resource limits for one document. Larger inputs fail with a clear error rather than exhausting the worker. */
export const LIMITS = {
  maxBytes: 25 * 1024 * 1024,
  maxPdfPages: 60,
  maxRows: 3000,
  maxColumns: 120,
  maxCellChars: 4000,
  /** XLSX is a zip: cap the inflated size to stop zip bombs. */
  maxUncompressedBytes: 200 * 1024 * 1024,
  maxZipEntries: 5000,
  /** Below this many characters per page a PDF has no usable text layer. */
  minPdfCharsPerPage: 40,
};
