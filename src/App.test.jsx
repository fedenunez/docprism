// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    run: vi.fn().mockImplementation(async ({ nodes }) => {
      for (const node of nodes) {
        node.innerHTML = "<svg data-testid=\"mermaid-svg\"></svg>";
      }
    })
  }
}));

vi.mock("@panzoom/panzoom", () => ({
  default: vi.fn(() => ({
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    zoom: vi.fn(),
    pan: vi.fn(),
    zoomWithWheel: vi.fn(),
    destroy: vi.fn()
  }))
}));

import App from "./App.jsx";

describe("App", () => {
  let menuHandler = null;
  let pathSelectedHandler = null;
  const directoryTree = {
    path: "/tmp/workspace",
    name: "workspace",
    type: "directory",
    children: [
      {
        path: "/tmp/workspace/docs",
        name: "docs",
        type: "directory",
        children: [
          {
            path: "/tmp/workspace/docs/guide.md",
            name: "guide.md",
            type: "file",
            children: []
          }
        ]
      }
    ]
  };

  beforeEach(() => {
    window.desktopApi = {
      notifyRendererReady: vi.fn(),
      openMarkdownFile: vi.fn().mockResolvedValue({ path: "/tmp/doc.md", type: "file", name: "doc.md" }),
      readFile: vi.fn().mockResolvedValue("# Title\n```mermaid\ngraph TD; A-->B;\n```"),
      loadTree: vi.fn().mockResolvedValue(directoryTree),
      watchFile: vi.fn().mockResolvedValue(1),
      unwatchFile: vi.fn().mockResolvedValue(undefined),
      listFileCommits: vi.fn().mockResolvedValue([
        { hash: "bbbbbbbb", message: "second", date: "2026-01-02" },
        { hash: "aaaaaaaa", message: "first", date: "2026-01-01" }
      ]),
      getFileAtCommit: vi.fn().mockImplementation(async (_, hash) => `# ${hash}`),
      addComment: vi.fn().mockResolvedValue({ id: "comment-1" }),
      listComments: vi.fn().mockResolvedValue([]),
      updateComment: vi.fn().mockResolvedValue({ id: "comment-1" }),
      deleteComment: vi.fn().mockResolvedValue(undefined),
      exportComments: vi.fn().mockResolvedValue({
        markdownPath: "/tmp/docviewer-comments/export/comments.md",
        markdown: "# Documentation Review Comments"
      }),
      clearComments: vi.fn().mockResolvedValue(undefined),
      onFileChanged: vi.fn().mockImplementation(() => () => {}),
      onFileDeleted: vi.fn().mockImplementation(() => () => {}),
      onMenuAction: vi.fn().mockImplementation((cb) => {
        menuHandler = cb;
        return () => {
          menuHandler = null;
        };
      }),
      onPathSelected: vi.fn().mockImplementation((cb) => {
        pathSelectedHandler = cb;
        return () => {
          pathSelectedHandler = null;
        };
      }),
      print: vi.fn().mockResolvedValue(undefined),
      savePdf: vi.fn().mockResolvedValue(null),
      notifyFileLoaded: vi.fn(),
      notifyRenderComplete: vi.fn()
    };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("opens a file and exposes preview and diff modes", async () => {
    render(<App />);
    fireEvent.click(screen.getAllByRole("button", { name: "Open" })[0]);

    await waitFor(() => expect(window.desktopApi.readFile).toHaveBeenCalledWith("/tmp/doc.md"));
    expect(screen.getByText("Preview")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Diff"));
    await waitFor(() => expect(screen.getAllByText("Working Tree").length).toBeGreaterThan(0));
    expect(screen.getByDisplayValue("aaaaaaaa first")).toBeInTheDocument();
  });

  it("opens a browser file directly outside the server root", async () => {
    window.desktopApi.openMarkdownFile.mockResolvedValue({
      name: "outside.md",
      path: "outside.md",
      content: "# Outside\n\nhello"
    });

    render(<App />);
    fireEvent.click(screen.getAllByRole("button", { name: "Open" })[0]);

    await waitFor(() => expect(screen.getByText("Outside")).toBeInTheDocument());
    expect(window.desktopApi.readFile).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Diff" })).toBeDisabled();
  });

  it("responds to menu file selection and diff view", async () => {
    render(<App />);

    pathSelectedHandler({ path: "/tmp/doc.md", type: "file", name: "doc.md" });
    await waitFor(() => expect(window.desktopApi.readFile).toHaveBeenCalledWith("/tmp/doc.md"));

    menuHandler("view-diff");
    await waitFor(() => expect(screen.getAllByText("Working Tree").length).toBeGreaterThan(0));
  });

  it("opens a directory and shows a collapsible tree sidebar", async () => {
    window.desktopApi.openMarkdownFile.mockResolvedValue({
      path: "/tmp/workspace",
      type: "directory",
      name: "workspace"
    });
    window.desktopApi.readFile.mockResolvedValue("# Guide\n");

    render(<App />);
    fireEvent.click(screen.getAllByRole("button", { name: "Open" })[0]);

    await waitFor(() => expect(window.desktopApi.loadTree).toHaveBeenCalledWith("/tmp/workspace"));
    expect(screen.getByText("workspace")).toBeInTheDocument();
    expect(screen.getByText("guide.md")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Sidebar" })[0]).toBeEnabled();
  });

  it("creates a persisted text comment from the current selection", async () => {
    render(<App />);
    pathSelectedHandler({ path: "/tmp/doc.md", type: "file", name: "doc.md" });
    await waitFor(() => expect(window.desktopApi.readFile).toHaveBeenCalledWith("/tmp/doc.md"));

    vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "Title",
      rangeCount: 1,
      getRangeAt: () => ({
        getBoundingClientRect: () => ({ left: 10, top: 20, bottom: 30 })
      })
    });

    fireEvent.mouseUp(screen.getByRole("main"));
    fireEvent.click(await screen.findByRole("button", { name: "Add comment" }));
    fireEvent.change(screen.getByLabelText("Comment"), {
      target: { value: "This title is wrong." }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));

    await waitFor(() =>
      expect(window.desktopApi.addComment).toHaveBeenCalledWith(
        expect.objectContaining({
          sourcePath: "/tmp/doc.md",
          anchorType: "text",
          anchor: expect.objectContaining({ selectedText: "Title" }),
          comment: "This title is wrong."
        })
      )
    );
  });

  it("shows saved comments in the margin and supports edit and remove", async () => {
    const savedComment = {
      id: "comment-1",
      createdAt: "2026-01-01T10:00:00.000Z",
      updatedAt: "2026-01-01T10:00:00.000Z",
      sourcePath: "/tmp/doc.md",
      sourceVersion: "working-tree",
      pane: "preview",
      anchorType: "text",
      anchor: { selectedText: "Title", lineStart: 1, lineEnd: 1 },
      comment: "Original note."
    };
    window.desktopApi.listComments.mockResolvedValue([savedComment]);

    render(<App />);
    pathSelectedHandler({ path: "/tmp/doc.md", type: "file", name: "doc.md" });
    await waitFor(() => expect(screen.getByRole("button", { name: "1" })).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "1" }));
    expect(screen.getByText("Original note.")).toBeInTheDocument();
    expect(screen.getByText("working-tree")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Edit comment"), {
      target: { value: "Updated note." }
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(window.desktopApi.updateComment).toHaveBeenCalledWith("/tmp/doc.md", "comment-1", {
        comment: "Updated note."
      })
    );

    fireEvent.click(screen.getByRole("button", { name: "1" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(window.desktopApi.deleteComment).toHaveBeenCalledWith("/tmp/doc.md", "comment-1")
    );
  });
});
