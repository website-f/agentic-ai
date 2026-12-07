// A file must be what its label says (security checklist review, 30 Nov 2026). Synthetic bytes only.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import { mislabelledFile, uploadCheck } from '../src/upload-check';

const url = (mime: string, bytes: Buffer | string) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom')]);
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f]);
const HTML = '<!doctype html><script>alert(1)</script>';

function run(body: unknown, path = '/api/claims') {
  let status = 0;
  let sent: unknown = null;
  let passed = false;
  const res = { status: (s: number) => ((status = s), res), json: (b: unknown) => ((sent = b), res) } as unknown as Response;
  uploadCheck({ path, body } as Request, res, (() => (passed = true)) as NextFunction);
  return { status, sent: sent as { message: string } | null, passed };
}

describe('upload check', () => {
  it('lets through real pictures, PDFs and videos, wherever they sit in the body', () => {
    const body = {
      photo: url('image/jpeg', JPEG),
      proof: [{ name: 'a.pdf', data: url('application/pdf', '%PDF-1.4 synthetic') }, { data: url('image/png', PNG) }],
      deep: { list: [[{ v: url('image/webp', WEBP) }]] },
      clip: url('video/mp4', MP4),
      cam: url('video/webm;codecs=vp9', WEBM),
    };
    assert.equal(mislabelledFile(body), null);
    assert.equal(run(body).passed, true);
  });

  it('accepts a picture whose label names another picture format (a browser guesses from the file name)', () => {
    assert.equal(mislabelledFile({ p: url('image/png', JPEG) }), null);
    assert.equal(mislabelledFile({ p: url('image/jpeg', PNG) }), null);
  });

  it('accepts a PDF with a few bytes before its marker, as PDF readers do', () => {
    assert.equal(
      mislabelledFile({ d: url('application/pdf', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf, 0x0a]), Buffer.from('%PDF-1.7')])) }),
      null,
    );
  });

  it('refuses a web page or program labelled as a picture, a PDF or a video', () => {
    for (const mime of ['image/jpeg', 'image/png', 'application/pdf', 'video/mp4', 'video/webm']) {
      const r = run({ items: [{ data: url(mime, HTML) }] });
      assert.equal(r.status, 400, mime);
      assert.equal(r.passed, false, mime);
      assert.doesNotMatch(r.sent!.message, /script|alert/, 'never repeats the file');
    }
    assert.match(run({ d: url('application/pdf', 'MZ\x90\x00 program') }).sent!.message, /says it is a PDF/);
    assert.match(run({ d: url('image/jpeg', HTML) }).sent!.message, /says it is a picture/);
    assert.deepEqual(mislabelledFile({ a: { b: [0, url('image/png', HTML)] } }), { path: 'a.b[1]', mime: 'image/png' });
  });

  it('leaves types with no fixed first bytes, plain text, empty files and non-file text to each screen', () => {
    const body = {
      sheet: url('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'PK\x03\x04'),
      note: url('text/plain', 'hello'),
      empty: 'data:application/pdf;base64,',
      words: 'data: not a file at all',
      n: 12,
      none: null,
    };
    assert.equal(mislabelledFile(body), null);
  });

  it('leaves signed system feeds to their own signature checks', () => {
    assert.equal(run({ d: url('application/pdf', HTML) }, '/api/integrations/ja/v1/attendance').passed, true);
  });

  it('refuses a body nested deeper than any screen sends, without overflowing', () => {
    let deep: unknown = 'x';
    for (let i = 0; i < 5000; i++) deep = [deep];
    const r = run({ deep });
    assert.equal(r.status, 400);
    assert.equal(r.passed, false);
  });
});
