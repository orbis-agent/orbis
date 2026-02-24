/**
 * MarkdownRenderer — Renders markdown content with inline-styled components.
 * Uses react-markdown + remark-gfm for GitHub Flavored Markdown.
 */

import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "./CodeBlock.js";

interface MarkdownRendererProps {
    content: string;
}

const components: Record<string, React.FC<any>> = {
    code({ inline, className, children, ...props }: any) {
        const match = /language-(\w+)/.exec(className || "");
        const code = String(children).replace(/\n$/, "");

        if (!inline && (match || code.includes("\n"))) {
            return <CodeBlock language={match ? match[1] : "text"} code={code} />;
        }

        return (
            <code
                style={{
                    background: "#161b22",
                    padding: "2px 6px",
                    borderRadius: 4,
                    fontSize: "0.9em",
                    fontFamily: "'SF Mono', 'Fira Code', 'Cascadia Code', monospace",
                    color: "#e6edf3",
                }}
                {...props}
            >
                {children}
            </code>
        );
    },

    p({ children }: any) {
        return <p style={{ margin: "8px 0", lineHeight: 1.6, color: "#e6edf3" }}>{children}</p>;
    },

    h1({ children }: any) {
        return <h1 style={{ color: "#e6edf3", fontSize: 24, fontWeight: 600, margin: "20px 0 8px", borderBottom: "1px solid #21262d", paddingBottom: 8 }}>{children}</h1>;
    },
    h2({ children }: any) {
        return <h2 style={{ color: "#e6edf3", fontSize: 20, fontWeight: 600, margin: "16px 0 6px", borderBottom: "1px solid #21262d", paddingBottom: 6 }}>{children}</h2>;
    },
    h3({ children }: any) {
        return <h3 style={{ color: "#e6edf3", fontSize: 16, fontWeight: 600, margin: "14px 0 4px" }}>{children}</h3>;
    },
    h4({ children }: any) {
        return <h4 style={{ color: "#c9d1d9", fontSize: 14, fontWeight: 600, margin: "12px 0 4px" }}>{children}</h4>;
    },

    ul({ children }: any) {
        return <ul style={{ margin: "8px 0", paddingLeft: 24, color: "#e6edf3" }}>{children}</ul>;
    },
    ol({ children }: any) {
        return <ol style={{ margin: "8px 0", paddingLeft: 24, color: "#e6edf3" }}>{children}</ol>;
    },
    li({ children }: any) {
        return <li style={{ margin: "4px 0", lineHeight: 1.5 }}>{children}</li>;
    },

    blockquote({ children }: any) {
        return (
            <blockquote style={{
                borderLeft: "3px solid #58a6ff",
                paddingLeft: 16,
                margin: "8px 0",
                color: "#8b949e",
            }}>
                {children}
            </blockquote>
        );
    },

    strong({ children }: any) {
        return <strong style={{ color: "#e6edf3", fontWeight: 600 }}>{children}</strong>;
    },
    em({ children }: any) {
        return <em style={{ color: "#c9d1d9" }}>{children}</em>;
    },

    a({ href, children }: any) {
        return (
            <a
                href={href}
                style={{ color: "#58a6ff", textDecoration: "none" }}
                target="_blank"
                rel="noopener noreferrer"
            >
                {children}
            </a>
        );
    },

    table({ children }: any) {
        return (
            <div style={{ overflowX: "auto", margin: "12px 0" }}>
                <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 14 }}>
                    {children}
                </table>
            </div>
        );
    },
    thead({ children }: any) {
        return <thead>{children}</thead>;
    },
    tbody({ children }: any) {
        return <tbody>{children}</tbody>;
    },
    tr({ children }: any) {
        return <tr>{children}</tr>;
    },
    th({ children }: any) {
        return (
            <th style={{
                padding: "8px 12px",
                borderBottom: "2px solid #30363d",
                color: "#e6edf3",
                textAlign: "left",
                fontWeight: 600,
            }}>
                {children}
            </th>
        );
    },
    td({ children }: any) {
        return (
            <td style={{
                padding: "8px 12px",
                borderBottom: "1px solid #21262d",
                color: "#c9d1d9",
            }}>
                {children}
            </td>
        );
    },

    hr() {
        return <hr style={{ border: "none", borderTop: "1px solid #21262d", margin: "16px 0" }} />;
    },
};

export function MarkdownRenderer({ content }: MarkdownRendererProps) {
    return (
        <div style={{ fontSize: 14, wordBreak: "break-word" }}>
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
                {content}
            </ReactMarkdown>
        </div>
    );
}
