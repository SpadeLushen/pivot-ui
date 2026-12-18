import type { SessionMessagePreview } from "@/lib/session-search-types";

export function WorkspaceMessagePreview({ preview }: { preview: SessionMessagePreview }) {
  const { before, match, after } = preview;
  if (!before && !match && !after) return null;

  return (
    <span className="workspace-message-preview">
      <span className="workspace-message-preview-line">
        {before && (
          <span className="workspace-message-preview-before">
            <span className="workspace-message-preview-before-text" dir="ltr">
              {before}
            </span>
          </span>
        )}
        {match && (
          <strong className="workspace-search-match workspace-message-preview-match">
            {match}
          </strong>
        )}
        {after && (
          <span className="workspace-message-preview-after">
            {after}
          </span>
        )}
      </span>
    </span>
  );
}
