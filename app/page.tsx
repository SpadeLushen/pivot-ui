import { Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { I18nProvider } from "@/lib/i18n";
import { PreferencesProvider } from "@/lib/preferences-context";
import { readPreferences } from "@/lib/preferences";

export default function Home() {
  return (
    <PreferencesProvider initialPreferences={readPreferences()}>
      <I18nProvider>
        <Suspense>
          <AppShell />
        </Suspense>
      </I18nProvider>
    </PreferencesProvider>
  );
}
