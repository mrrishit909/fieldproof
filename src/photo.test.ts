import { expect, it } from "vitest";
import { attempts, stripMetadata } from "./photo";
import { jpegProblem } from "../worker/report";

it("compression never upscales, tries quality before size, and always ends small", () => {
  const big = [...attempts(4032)], small = [...attempts(900)];
  expect(big[0]).toEqual({ edge: 1600, quality: 0.82 });
  expect(big.slice(0, 5).map((a) => a.edge)).toEqual([1600, 1600, 1600, 1600, 1280]);
  expect(Math.max(...small.map((a) => a.edge))).toBe(900);
  expect(big.at(-1)).toEqual({ edge: 320, quality: 0.4 });
  expect(small.at(-1)).toEqual({ edge: 320, quality: 0.4 });
});

it("strips Exif, IPTC and comment segments from an encoded JPEG and leaves the picture data alone", () => {
  const exif = [0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00], jfif = [0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46], scan = [0xff, 0xda, 0x00, 0x02, 1, 2, 3, 0xff, 0xd9];
  const dirty = new Uint8Array([0xff, 0xd8, ...jfif, ...exif, 0xff, 0xed, 0x00, 0x03, 9, 0xff, 0xfe, 0x00, 0x03, 9, ...scan]);
  expect(jpegProblem(dirty)).toBe("metadata_present");
  const clean = new Uint8Array(stripMetadata(dirty.buffer));
  expect([...clean]).toEqual([0xff, 0xd8, ...jfif, ...scan]);
  expect(jpegProblem(clean)).toBeNull();
});
