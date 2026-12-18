"use client";

import { ZoomableImage } from "./ZoomableImage";

import { memo, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { SyntaxHighlighter } from "@/lib/prism-highlighter";
import vs from "react-syntax-highlighter/dist/esm/styles/prism/vs";
import vscDarkPlus from "react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus";
import { useTheme } from "@/hooks/useTheme";
import { copyText } from "@/lib/clipboard";
import { resolveLocalFileHref } from "@/lib/file-links";
import { markdownRehypePlugins, markdownRemarkPlugins } from "@/lib/markdown";
import { useI18n } from "@/lib/i18n";
import { SessionFileLink, useSessionLink } from "./SessionLinks";

interface MarkdownBodyProps {
  children: string;
  className?: string;
  isStreaming?: boolean;
  cwd?: string;
  onOpenFile?: (filePath: string) => void;
  inline?: boolean;
}

export const MarkdownBody = memo(function MarkdownBody({ children, className, isStreaming, cwd, onOpenFile, inline = false }: MarkdownBodyProps) {
  const normalizedMarkdown = useMemo(() => normalizeDisplayMath(children), [children]);
  const Root = inline ? "span" : "div";
  // ReactMarkdown treats each renderer function as a component type. Recreating
  // them on hover/stream updates unmounts text nodes and invalidates selections.
  const components = useMemo<Components>(() => ({
          img({ ...props }) {
            delete props.node;
            return <ZoomableImage {...props} />;
          },
          p({ children, ...props }) {
            delete props.node;
            if (inline) return <span>{children}</span>;
            return <p {...props}>{children}</p>;
          },
          h1({ children, ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-heading">{children}</span>;
            return <h1 {...props}>{children}</h1>;
          },
          h2({ children, ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-heading">{children}</span>;
            return <h2 {...props}>{children}</h2>;
          },
          h3({ children, ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-heading">{children}</span>;
            return <h3 {...props}>{children}</h3>;
          },
          h4({ children, ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-heading">{children}</span>;
            return <h4 {...props}>{children}</h4>;
          },
          h5({ children, ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-heading">{children}</span>;
            return <h5 {...props}>{children}</h5>;
          },
          h6({ children, ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-heading">{children}</span>;
            return <h6 {...props}>{children}</h6>;
          },
          ul({ children, ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-list markdown-inline-list-unordered">{children}</span>;
            return <ul {...props}>{children}</ul>;
          },
          ol({ children, ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-list markdown-inline-list-ordered">{children}</span>;
            return <ol {...props}>{children}</ol>;
          },
          li({ children, ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-list-item">{children}</span>;
            return <li {...props}>{children}</li>;
          },
          blockquote({ children, ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-quote">{children}</span>;
            return <blockquote {...props}>{children}</blockquote>;
          },
          hr({ ...props }) {
            delete props.node;
            if (inline) return <span className="markdown-inline-rule">—</span>;
            return <hr {...props} />;
          },
          code({ className, children, ...props }) {
            const lang = className?.replace("language-", "").toLowerCase() ?? "";
            const raw = String(children);
            const isBlock = className?.includes("language-") || raw.includes("\n");
            if (isBlock) {
              if (inline) {
                delete props.node;
                return <code className="markdown-inline-code">{raw.replace(/\n$/, "")}</code>;
              }
              if (lang === "mermaid") {
                return <MermaidBlock code={raw.replace(/\n$/, "")} isStreaming={isStreaming} />;
              }
              return <CodeBlock code={raw.replace(/\n$/, "")} lang={lang} />;
            }
            // `node` is react-markdown metadata, not a DOM attribute.
            delete props.node;
            const filePath = onOpenFile ? resolveLocalFileHref(raw.trim(), cwd) : null;
            if (filePath && onOpenFile) {
              return (
                <SessionFileLink address={raw.trim()} className="markdown-inline-code markdown-inline-file" onClick={() => onOpenFile(filePath)} title={`Open ${filePath}`}>
                  {children}
                </SessionFileLink>
              );
            }
            return (
              <code
                className="markdown-inline-code"
                {...props}
              >
                {children}
              </code>
            );
          },
          pre({ children }) {
            return <>{children}</>;
          },
          a: function SessionLink({ href, children, ...props }) {
            delete props.node;
            const filePath = onOpenFile ? resolveLocalFileHref(href, cwd) : null;
            const openFile = filePath && onOpenFile ? () => onOpenFile(filePath) : undefined;
            const link = useSessionLink(href ?? "", openFile);
            if (inline || !href) return <span className="markdown-inline-link">{children}</span>;
            const activateLink = (event: MouseEvent<HTMLAnchorElement>) => {
              if (event.defaultPrevented || event.button !== 0) return;
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              const target = event.currentTarget.getAttribute("target");
              if (target && target !== "_self") return;
              event.preventDefault();
              openFile?.();
            };
            const destination = filePath ? {} : { target: "_blank", rel: "noopener noreferrer" };
            return (
              <a
                href={href}
                {...props}
                {...destination}
                {...link}
                onClick={!link && openFile ? activateLink : undefined}
              >
                {children}
              </a>
            );
          },
          table({ children }) {
            if (inline) return <span className="markdown-inline-table">{children}</span>;
            return (
              <div className="markdown-table-wrap">
                <table>{children}</table>
              </div>
            );
          },
  }), [inline, cwd, onOpenFile, isStreaming]);

  return (
    <Root className={["markdown-body", className].filter(Boolean).join(" ")}>
      <ReactMarkdown
        remarkPlugins={markdownRemarkPlugins}
        rehypePlugins={markdownRehypePlugins}
        components={components}
      >
        {normalizedMarkdown}
      </ReactMarkdown>
    </Root>
  );
});

function normalizeDisplayMath(markdown: string): string {
  const lineBreak = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.split(/\r?\n/);
  let fence: { marker: string; size: number } | null = null;

  return lines
    .map((line) => {
      const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (fenceMatch) {
        const marker = fenceMatch[1][0];
        const size = fenceMatch[1].length;
        if (!fence) fence = { marker, size };
        else if (marker === fence.marker && size >= fence.size) fence = null;
        return line;
      }

      if (fence) return line;

      const displayMathMatch = line.match(/^([ \t]{0,3})\$\$(.+)\$\$[ \t]*$/);
      if (!displayMathMatch) return line;

      const math = displayMathMatch[2].trim();
      if (!math) return line;

      return `${displayMathMatch[1]}$$${lineBreak}${math}${lineBreak}${displayMathMatch[1]}$$`;
    })
    .join(lineBreak);
}

function MermaidBlock({ code, isStreaming }: { code: string; isStreaming?: boolean }) {
  const { isDark } = useTheme();
  const [showPreview, setShowPreview] = useState(false);
  const [svg, setSvg] = useState<string | null>(null);
  const [renderedKey, setRenderedKey] = useState("");
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const currentKey = `${isDark ? "dark" : "light"}\n${code}`;

  useEffect(() => {
    if (!showPreview || isStreaming) return;

    let cancelled = false;
    setFailedKey(null);

    const render = async () => {
      const { default: mermaid } = await import("mermaid");
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        suppressErrorRendering: true,
        theme: isDark ? "dark" : "default",
      });

      const parsed = await mermaid.parse(code, { suppressErrors: true });
      if (!parsed) throw new Error("Invalid Mermaid diagram");

      const id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? `mermaid-${crypto.randomUUID()}`
          : `mermaid-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const result = await mermaid.render(id, code);
      if (!cancelled) {
        setSvg(result.svg);
        setRenderedKey(currentKey);
      }
    };

    render().catch(() => {
      if (!cancelled) setFailedKey(currentKey);
    });

    return () => {
      cancelled = true;
    };
  }, [code, currentKey, isDark, isStreaming, showPreview]);

  const previewButton = (
    <button
      onClick={() => setShowPreview((v) => !v)}
      disabled={isStreaming}
      title={isStreaming ? "Preview available after streaming" : (showPreview ? "Show Mermaid source" : "Preview Mermaid diagram")}
      className={["markdown-code-action", showPreview ? "is-active" : ""].filter(Boolean).join(" ")}
    >
      {showPreview ? "Source" : "Preview"}
    </button>
  );

  if (!showPreview || isStreaming) {
    return <CodeBlock code={code} lang="mermaid" headerAction={previewButton} />;
  }

  const body =
    failedKey === currentKey ? (
      <div className="mermaid-block mermaid-block-error">Invalid Mermaid diagram</div>
    ) : !svg || renderedKey !== currentKey ? (
      <div className="mermaid-block mermaid-block-loading" aria-label="Rendering Mermaid diagram" />
    ) : (
      <div
        className="mermaid-block"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );

  return (
    <div className="markdown-code-block">
      <div className="markdown-code-header">
        <span className="markdown-code-lang">mermaid</span>
        {previewButton}
      </div>
      {body}
    </div>
  );
}

function CodeBlock({ code, lang, headerAction }: { code: string; lang: string; headerAction?: ReactNode }) {
  const { isDark } = useTheme();
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const copy = () => {
    copyText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="markdown-code-block">
      <div className="markdown-code-header">
        <span className="markdown-code-lang">{lang || "text"}</span>
        <div className="markdown-code-actions">
          {headerAction}
          <button
            onClick={copy}
            className="markdown-code-action"
          >
            {copied ? t("general.copied") : t("general.copy")}
          </button>
        </div>
      </div>
      <SyntaxHighlighter
        language={lang || "text"}
        style={isDark ? vscDarkPlus : vs}
        showLineNumbers
        lineNumberStyle={{ color: "var(--text-dim)", fontStyle: "normal" }}
        customStyle={{
          margin: 0,
          padding: "11px 13px",
          fontSize: 12.5,
          lineHeight: 1.62,
          borderRadius: 0,
          background: "color-mix(in srgb, var(--bg) 92%, var(--bg-panel))",
        }}
        codeTagProps={{ style: { fontFamily: "var(--font-mono)" } }}
      >
        {code}
      </SyntaxHighlighter>
    </div>
  );
}
