import React from "react";

interface FormattedAssistantTextProps {
  text: string;
  streaming?: boolean;
}

function renderInline(line: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const boldPattern = /\*\*([^*\n]+?)\*\*/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null = null;
  let partIdx = 0;

  while ((match = boldPattern.exec(line)) !== null) {
    if (match.index > lastIdx) {
      const plain = line.slice(lastIdx, match.index).replace(/\*\*/g, "");
      if (plain) nodes.push(plain);
    }
    nodes.push(
      <strong key={`${keyPrefix}-b-${partIdx++}`} className="font-semibold text-[#111214]">
        {match[1].trim()}
      </strong>,
    );
    lastIdx = boldPattern.lastIndex;
  }

  if (lastIdx < line.length) {
    const tail = line.slice(lastIdx).replace(/\*\*/g, "");
    if (tail) nodes.push(tail);
  }

  return nodes;
}

/**
 * 轻量纯 JSX Markdown 渲染器（零 HTML 注入，杜绝 XSS）：
 * 将大模型返回的 **加粗**、无序列表 (- / * / •) 与 ### 小标题渲染为清爽气泡排版。
 */
export function FormattedAssistantText({ text, streaming = false }: FormattedAssistantTextProps) {
  const lines = String(text || "").split(/\r?\n/);
  const blocks: React.ReactNode[] = [];

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (blocks.length > 0) {
        blocks.push(<div key={`sp-${idx}`} className="h-1.5" />);
      }
      return;
    }

    const isBullet = /^[-*•]\s+/.test(trimmed);
    const isHeading = /^#{1,3}\s+/.test(trimmed);

    if (isHeading) {
      const headingText = trimmed.replace(/^#{1,3}\s+/, "");
      blocks.push(
        <div
          key={`h-${idx}`}
          className="text-[14px] font-bold text-[#111214] pt-0.5 leading-[1.45]"
        >
          {renderInline(headingText, `h-${idx}`)}
        </div>,
      );
      return;
    }

    if (isBullet) {
      const itemText = trimmed.replace(/^[-*•]\s+/, "");
      blocks.push(
        <div key={`li-${idx}`} className="flex items-start gap-2 leading-[1.55]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#111214]/45 mt-[9px] shrink-0" />
          <span className="flex-1 min-w-0">{renderInline(itemText, `li-${idx}`)}</span>
        </div>,
      );
      return;
    }

    blocks.push(
      <p key={`p-${idx}`} className="leading-[1.55]">
        {renderInline(trimmed, `p-${idx}`)}
      </p>,
    );
  });

  return (
    <div className="text-[14px] font-normal text-[#525B69] text-pretty flex flex-col gap-0.5">
      {blocks}
      {streaming && (
        <span className="inline-block w-1.5 h-3.5 bg-[#111214] ml-0.5 animate-pulse align-middle" />
      )}
    </div>
  );
}
