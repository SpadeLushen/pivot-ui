import { SharedChat } from "@/components/SharedChat";
import { I18nProvider } from "@/lib/i18n";
import { readPreferences } from "@/lib/preferences";

export default function SharePage() {
  return (
    <I18nProvider locale={readPreferences().locale}>
      <SharedChat />
    </I18nProvider>
  );
}
