"use client";

import { Archive } from "lucide-react";
import { useI18n } from "@/lib/i18n";

export function SessionArchiveIndicator() {
  const { t } = useI18n();
  const label = t("session.archived");
  return (
    <span className="session-archive-indicator" role="img" aria-label={label} title={label}>
      <Archive size={11} strokeWidth={2.2} aria-hidden="true" />
    </span>
  );
}
