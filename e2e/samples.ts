import { writeFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";

import { tmpPath } from "./helpers";

/**
 * Files a browser can show, written for the tests that look at them. Each
 * function returns the file's path.
 */

export type Colour = readonly [red: number, green: number, blue: number];

/** A video of four seconds without sound, 320 pixels wide. */
export const CLIP = path.join(import.meta.dirname, "fixtures", "clip.mp4");

/** A picture of one colour. */
export function makeImage(name: string, width: number, height: number, colour: Colour): string {
  const part = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // Eight bits each of red, green and blue.
  header.set([8, 2], 8);
  const row = Buffer.concat([Buffer.alloc(1), ...Array<Buffer>(width).fill(Buffer.from(colour))]);
  const target = tmpPath(name);
  writeFileSync(
    target,
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      part("IHDR", header),
      part("IDAT", deflateSync(Buffer.concat(Array<Buffer>(height).fill(row)))),
      part("IEND", Buffer.alloc(0)),
    ]),
  );
  return target;
}

/** Bytes of a second of sound, as `makeSound` writes it. */
export const SOUND_BYTES_PER_SECOND = 44_100 * 4;

/** Silence, as a WAV file of `bytes` bytes. */
export function makeSound(name: string, bytes: number): string {
  const sound = Buffer.alloc(bytes);
  sound.write("RIFF", 0, "latin1");
  sound.writeUInt32LE(bytes - 8, 4);
  sound.write("WAVEfmt ", 8, "latin1");
  sound.writeUInt32LE(16, 16);
  // Uncompressed, two channels, 44.1 kHz, 16 bits.
  sound.writeUInt16LE(1, 20);
  sound.writeUInt16LE(2, 22);
  sound.writeUInt32LE(44_100, 24);
  sound.writeUInt32LE(SOUND_BYTES_PER_SECOND, 28);
  sound.writeUInt16LE(4, 32);
  sound.writeUInt16LE(16, 34);
  sound.write("data", 36, "latin1");
  sound.writeUInt32LE(bytes - 44, 40);
  const target = tmpPath(name);
  writeFileSync(target, sound);
  return target;
}

/** A PDF with each of `lines` on a page of its own. Letters of the Latin alphabet only. */
export function makePdf(name: string, lines: readonly string[]): string {
  const pages = lines.map((_, index) => `${4 + 2 * index} 0 R`);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.join(" ")}] /Count ${lines.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const [index, line] of lines.entries()) {
    const drawing = `BT /F1 36 Tf 72 700 Td (${line}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + 2 * index} 0 R` +
        " /Resources << /Font << /F1 3 0 R >> >> >>",
      `<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`,
    );
  }
  let pdf = "%PDF-1.4\n";
  let index = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const [place, object] of objects.entries()) {
    index += `${String(pdf.length).padStart(10, "0")} 00000 n \n`;
    pdf += `${place + 1} 0 obj\n${object}\nendobj\n`;
  }
  const root = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  pdf += `${index}${root}startxref\n${pdf.length}\n%%EOF\n`;
  const target = tmpPath(name);
  writeFileSync(target, pdf, "latin1");
  return target;
}
