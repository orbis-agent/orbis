/**
 * CodeBlock — Syntax-highlighted code block with copy button.
 */

import React, { useState } from "react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism/index.js";

interface CodeBlockProps {
    language: string;
    code: string;
}

export function CodeBlock({ language, code }: CodeBlockProps) {
    const [copied, setCopied] = useState(false);

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            // Fallback for older browsers
            const ta = document.createElement("textarea");
            ta.value = code;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }
    };

    return (
        <div style={{
            margin: "12px 0",
            borderRadius: 8,
            overflow: "hidden",
            border: "1px solid #30363d",
        }}>
            {/* Header */}
            <div style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "6px 12px",
                background: "#161b22",
                borderBottom: "1px solid #30363d",
                fontSize: 12,
                color: "#8b949e",
            }}>
                <span>{language}</span>
                <button
                    onClick={handleCopy}
                    style={{
                        background: "none",
                        border: "1px solid #30363d",
                        borderRadius: 4,
                        color: copied ? "#3fb950" : "#8b949e",
                        cursor: "pointer",
                        fontSize: 12,
                        padding: "2px 8px",
                    }}
                >
                    {copied ? "Copied!" : "Copy"}
                </button>
            </div>
            {/* Code */}
            <SyntaxHighlighter
                language={language}
                style={vscDarkPlus}
                customStyle={{
                    margin: 0,
                    padding: 16,
                    background: "#0d1117",
                    fontSize: 13,
                    lineHeight: 1.5,
                }}
            >
                {code}
            </SyntaxHighlighter>
        </div>
    );
}
