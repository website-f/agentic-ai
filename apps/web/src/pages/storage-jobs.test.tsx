/** P217: what the AI learned, kept on the file server: how much, how our own mail sorter does,
 * and bringing back what the database no longer has. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { type Knowledge, KnowledgeCard } from "./storage-jobs";

const FILE = { bytes: 10, at: "2026-12-25T03:00:00+00:00" };
const K: Knowledge = {
  files: { facts: { rows: 1036, ...FILE }, skills: { rows: 76, ...FILE }, "models/mail-sorter.npz": { rows: 18403, level: 0.95, right: 0.988, ...FILE } },
  saved_at: "2026-12-25T03:00:00+00:00", mail_sorted: 290,
};
let posts: string[] = [];
let missing = 0;

beforeEach(() => {
  posts = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const action = String(input).split("/").pop() ?? "";
    posts.push(action);
    const found = action === "save" ? null : { facts: { kept: 1036, missing, back: action === "bring-back" ? missing : 0 } };
    if (action === "bring-back") missing = 0;
    return new Response(JSON.stringify({ knowledge: K, found }), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (k: Knowledge) => render(<QueryClientProvider client={new QueryClient()}><KnowledgeCard k={k} name="Grey file server" /></QueryClientProvider>);

it("says how much is kept and how our own sorter does", () => {
  show(K);
  expect(screen.getByText("1,036 facts")).toBeTruthy();
  expect(screen.getByText(/learned from 18,403 emails and is right 98.8% of the time when it is sure. It sorted 290 emails/)).toBeTruthy();
  cleanup();
  show({ ...K, files: { ...K.files, "models/mail-sorter.npz": { rows: 500, level: null, right: null, ...FILE } } });
  expect(screen.getByText(/still learning \(500 emails so far\)/)).toBeTruthy();
});

it("offers to bring back only what is missing", async () => {
  missing = 3;
  show(K);
  expect(screen.queryByText("Bring back")).toBeNull();
  fireEvent.click(screen.getByText("Look for anything missing"));
  await waitFor(() => screen.getByText("3 on the file server are no longer in the database."));
  fireEvent.click(screen.getByText("Bring back"));
  await waitFor(() => expect(screen.queryByText("Bring back")).toBeNull());
  expect(posts).toEqual(["missing", "bring-back"]);
});
