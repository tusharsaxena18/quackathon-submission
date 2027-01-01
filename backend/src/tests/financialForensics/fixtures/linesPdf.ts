// Writes a real PDF with one text line per baseline (one entry per page), so tests exercise the actual text layer
// without new dependencies.
import fs from "fs";
import os from "os";
import path from "path";

export function writeLinesPdf(pages: string[][], fileName = "doc.pdf"): string {
    const escape = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
    const pageCount = pages.length;
    // Objects: 1 catalog, 2 pages, 3 font, then a page object and a content stream per page.
    const objects: string[] = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pageCount} >>`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];
    pages.forEach((lines, i) => {
        const content = `BT /F1 10 Tf 40 760 Td ${lines.map((l, k) => `${k === 0 ? "" : "0 -14 Td "}(${escape(l)}) Tj`).join(" ")} ET`;
        objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
        objects.push(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
    });
    let pdf = "%PDF-1.4\n";
    const offsets: number[] = [];
    objects.forEach((body, i) => {
        offsets.push(Buffer.byteLength(pdf, "latin1"));
        pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = Buffer.byteLength(pdf, "latin1");
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ff-pdf-")), fileName);
    fs.writeFileSync(file, pdf, "latin1");
    return file;
}
