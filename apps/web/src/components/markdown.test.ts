import { describe, expect, it } from "vitest";

import { chatHref } from "./markdown";

// P162: a finished file's link in chat opens the file, never /chat/<file id>. P200: the file itself
// in the browser (Prima's Library, where it opened before, is gone).
describe("chatHref", () => {
  const id = "fl_01m8tmkhjs303ac283s6qmvbeb";
  const preview = `/api/files/${id}/download?inline=1`;

  it("turns every way an agent links a saved file into the file's own address", () => {
    expect(chatHref(id)).toBe(preview);
    expect(chatHref(`sandbox:/api/files/${id}/download?inline=1`)).toBe(preview);
    expect(chatHref(`/api/files/${id}/download`)).toBe(preview);
    expect(chatHref(`api/files/${id}/download?inline=1`)).toBe(preview);
    expect(chatHref(`files/${id}`)).toBe(preview);
    expect(chatHref(`${window.location.origin}/api/files/${id}/download`)).toBe(preview);
  });

  it("keeps web links and the app's own addresses, drops anything unsafe or relative", () => {
    expect(chatHref("https://example.com/a")).toBe("https://example.com/a");
    expect(chatHref("/tasks?t=1")).toBe("/tasks?t=1");
    expect(chatHref("#top")).toBe("#top");
    expect(chatHref("javascript:alert(1)")).toBeUndefined();
    expect(chatHref("notes.docx")).toBeUndefined();
    expect(chatHref("//evil.example/x")).toBeUndefined();
    expect(chatHref("")).toBeUndefined();
  });
});
