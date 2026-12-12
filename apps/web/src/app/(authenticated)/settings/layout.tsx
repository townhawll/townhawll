import { SettingsTabs } from "./settings-tabs";

export default function AccountSettingsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="mx-auto w-full max-w-2xl">
      <SettingsTabs />
      {children}
    </div>
  );
}
