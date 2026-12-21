import type { ReactNode } from "react";

type Block =
  | { type: "heading"; level: 2 | 3; text: string }
  | { type: "bullets"; items: string[] }
  | { type: "paragraph"; text: string };

function parsePlaintextArticle(body: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let bullets: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", text: paragraph.join(" ") });
      paragraph = [];
    }
  };
  const flushBullets = () => {
    if (bullets.length) {
      blocks.push({ type: "bullets", items: bullets });
      bullets = [];
    }
  };

  for (const rawLine of body.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      flushBullets();
      continue;
    }
    if (line.startsWith("### ")) {
      flushParagraph();
      flushBullets();
      blocks.push({ type: "heading", level: 3, text: line.slice(4).trim() });
    } else if (line.startsWith("## ")) {
      flushParagraph();
      flushBullets();
      blocks.push({ type: "heading", level: 2, text: line.slice(3).trim() });
    } else if (line.startsWith("- ")) {
      flushParagraph();
      bullets.push(line.slice(2).trim());
    } else {
      flushBullets();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushBullets();
  return blocks;
}

/** Safe plaintext renderer: article bodies are never injected as HTML. */
export function ArticleBody({ body }: { body: string }) {
  const rendered: ReactNode[] = parsePlaintextArticle(body).map((block, index) => {
    if (block.type === "heading") {
      const className =
        block.level === 2
          ? "mt-8 text-2xl font-black tracking-tight text-zinc-950 first:mt-0"
          : "mt-6 text-xl font-black tracking-tight text-zinc-950 first:mt-0";
      return block.level === 2 ? (
        <h2 key={index} className={className}>{block.text}</h2>
      ) : (
        <h3 key={index} className={className}>{block.text}</h3>
      );
    }
    if (block.type === "bullets") {
      return (
        <ul key={index} className="mt-4 list-disc space-y-2 pl-5 text-sm leading-7 text-zinc-700 marker:text-zinc-950">
          {block.items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      );
    }
    return <p key={index} className="mt-4 text-sm leading-7 text-zinc-700 sm:text-base sm:leading-8">{block.text}</p>;
  });
  return <div>{rendered}</div>;
}
