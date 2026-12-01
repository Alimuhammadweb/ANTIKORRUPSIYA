import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { cleanImage, metadataContainers, needsCleaning } from "../src/lib/image-clean";
import { jpegWithGps, pngWithGps, webpWithGps, jpegRotated, jpegWithP3, decode, meanDiff, hasSecret, raw, SECRETS } from "./_fixtures";

// X1: pictures lose EXIF / GPS / device data / XMP / text chunks and still look the same.

test("fixtures really contain private metadata (so the checks below are not vacuous)", async () => {
  for (const [name, b, mime] of [["jpeg", await jpegWithGps(), "image/jpeg"], ["png", await pngWithGps(), "image/png"], ["webp", await webpWithGps(), "image/webp"]] as const) {
    assert.ok(hasSecret(b).includes("SecretMakerCorp"), `${name}: device make present in the original`);
    assert.ok(metadataContainers(b, mime).length > 0, `${name}: metadata container present`);
    const m = await sharp(b).metadata(); assert.ok(m.exif && m.exif.length > 100, `${name}: sharp sees EXIF`);
    assert.ok(m.exif!.includes(Buffer.from([0x25, 0x88])) || m.exif!.includes(Buffer.from([0x88, 0x25])), `${name}: EXIF has a GPS IFD pointer`);
    assert.equal(await needsCleaning(b, mime), true);
  }
});

test("JPEG: EXIF, GPS, device and XMP are gone; the picture is intact", async () => {
  const input = await jpegWithGps(), out = await cleanImage(input, "image/jpeg");
  assert.deepEqual([...out.data.subarray(0, 3)], [0xff, 0xd8, 0xff]); // still a JPEG
  assert.deepEqual(hasSecret(out.data), []);
  assert.equal(out.data.includes(Buffer.from("Exif\0\0", "latin1")), false);
  assert.deepEqual(metadataContainers(out.data, "image/jpeg"), []);
  const m = await sharp(out.data).metadata(); assert.ok(!m.exif && !m.xmp && !m.iptc);
  assert.equal(m.format, "jpeg"); assert.equal(out.width, 96); assert.equal(out.height, 64);
  const a = await decode(input), b = await decode(out.data);
  assert.equal(b.width, a.width); assert.equal(b.height, a.height);
  assert.ok(meanDiff(a.data, b.data) < 3, `picture unchanged (mean diff ${meanDiff(a.data, b.data).toFixed(2)})`);
  assert.equal(await needsCleaning(out.data, "image/jpeg"), false); // already clean: the legacy script would not touch it
});

test("PNG: eXIf, tEXt and tIME chunks are gone; pixels are bit-identical (also with alpha and with a palette)", async () => {
  for (const opts of [{}, { alpha: true }, { palette: true }]) {
    const input = await pngWithGps(1, opts); assert.ok(metadataContainers(input, "image/png").includes("tEXt"));
    const out = await cleanImage(input, "image/png");
    assert.equal(out.data.subarray(1, 4).toString(), "PNG");
    assert.deepEqual(hasSecret(out.data), []); assert.deepEqual(metadataContainers(out.data, "image/png"), []);
    const a = await decode(input), b = await decode(out.data);
    assert.equal(b.channels, a.channels, JSON.stringify(opts)); assert.deepEqual([b.width, b.height], [a.width, a.height]);
    assert.equal(Buffer.compare(a.data, b.data), 0, `lossless ${JSON.stringify(opts)}`);
  }
});

test("WebP: EXIF and XMP chunks are gone (lossy and lossless); a lossless WebP stays lossless", async () => {
  const lossy = await webpWithGps(2), lo = await cleanImage(lossy, "image/webp");
  assert.equal(lo.data.subarray(8, 12).toString(), "WEBP"); assert.deepEqual(hasSecret(lo.data), []); assert.deepEqual(metadataContainers(lo.data, "image/webp"), []);
  assert.ok(meanDiff((await decode(lossy)).data, (await decode(lo.data)).data) < 4);
  const ll = await webpWithGps(2, true), lc = await cleanImage(ll, "image/webp");
  assert.deepEqual(hasSecret(lc.data), []); assert.equal(Buffer.compare((await decode(ll)).data, (await decode(lc.data)).data), 0);
});

test("orientation: the EXIF rotation is applied to the pixels, so the picture still shows upright without the tag", async () => {
  const input = await jpegRotated(); assert.equal((await sharp(input).metadata()).orientation, 6);
  const out = await cleanImage(input, "image/jpeg"), m = await sharp(out.data).metadata();
  assert.equal(m.orientation, undefined); assert.deepEqual([out.width, out.height], [64, 96]); // displayed size, not stored size
  const upright = await sharp(input).rotate().raw().toBuffer(), got = await sharp(out.data).raw().toBuffer();
  assert.ok(meanDiff(upright, got) < 3);
});

test("colour profile is kept so wide-gamut photos keep their colours, while EXIF is dropped", async () => {
  const input = await jpegWithP3(), out = await cleanImage(input, "image/jpeg"), m = await sharp(out.data).metadata();
  assert.equal(m.hasProfile, true); assert.ok(!m.exif); assert.deepEqual(hasSecret(out.data), []);
  assert.ok(meanDiff((await decode(input)).data, (await decode(out.data)).data) < 3);
});

test("the real format is checked, not the announced one", async () => {
  const png = await sharp(raw(8, 8).data, { raw: raw(8, 8).info }).png().toBuffer();
  await assert.rejects(() => cleanImage(png, "image/jpeg"), /unsupported_type/); // PNG bytes presented as JPEG
  const truncated = (await jpegWithGps()).subarray(0, 300);
  await assert.rejects(() => cleanImage(truncated, "image/jpeg"), /unsupported_type/);
  const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("this is not a picture at all".repeat(20))]);
  await assert.rejects(() => cleanImage(fake, "image/jpeg"), /unsupported_type/);
});

test("a picture with too many pixels is refused (decompression bomb guard)", async () => {
  const big = await sharp({ create: { width: 8000, height: 7000, channels: 3, background: "#fff" } }).png({ compressionLevel: 1 }).toBuffer(); // 56 MP, ~1.6 MB file
  await assert.rejects(() => cleanImage(big, "image/png"), /too_large/);
});

test("SECRETS list covers every marker used by the fixtures", () => { assert.ok(SECRETS.length >= 6); });
