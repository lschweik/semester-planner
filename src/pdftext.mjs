// Dump text from a PDF so syllabus schedules can be cross-checked against Canvas.
//   node src/pdftext.mjs "data/syllabi/syllabus.pdf" [grepRegex]
import fs from 'node:fs';

const file = process.argv[2];
const grep = process.argv[3] ? new RegExp(process.argv[3], 'i') : null;

// pdf-parse v2 exports a PDFParse class, not the v1 callable default.
const { PDFParse } = await import('pdf-parse');
const parser = new PDFParse({ data: new Uint8Array(fs.readFileSync(file)) });
const data = await parser.getText();

const lines = data.text
  .split(/\r?\n/)
  .map((l) => l.replace(/\s{2,}/g, ' ').trim())
  .filter(Boolean);

for (const l of lines) {
  if (!grep || grep.test(l)) console.log(l);
}
