import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { renderMarkdown } from "./markdown.js";

describe("renderMarkdown", () => {
  it("renders mermaid fence blocks", () => {
    const dom = new JSDOM("");
    const html = renderMarkdown("```mermaid\ngraph TD; A-->B;\n```", dom.window);
    expect(html).toContain('class="diagram-frame diagram-loading"');
    expect(html).toContain('class="mermaid mermaid-source"');
    expect(html).toContain("Rendering Mermaid diagram...");
    expect(html).toContain("graph TD; A--&gt;B;");
  });

  it("does not send plantuml fence blocks to a public renderer", () => {
    const dom = new JSDOM("");
    const html = renderMarkdown("```plantuml\n@startuml\nAlice->Bob: Hi\n@enduml\n```", dom.window);
    expect(html).toContain("PlantUML remote rendering is disabled");
    expect(html).not.toContain("https://www.plantuml.com/plantuml/svg/");
  });

  it("highlights generic code blocks", () => {
    const dom = new JSDOM("");
    const html = renderMarkdown("```js\nconst x = 1;\n```", dom.window);
    expect(html).toContain("class=\"hljs language-js\"");
  });
});
