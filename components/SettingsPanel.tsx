"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, Clock, UserRound } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { usePlantStore } from "@/data/PlantStore";
import { supabase } from "@/lib/supabase/client";
import {
  PushSetupError,
  collectPushDiagnostics,
  getNotificationSupport,
  saveCareNotificationSettings,
  sendTestCareNotification,
  subscribeToCarePush,
  accountReminderSettings,
  type PushDiagnostics
} from "@/lib/push-client";
import type { PushReminderState } from "@/lib/push-state";
import { AuthInput } from "./AuthInput";
import { HomeRoomSettings } from "./HomeRoomSettings";
import { LanguageSwitcher } from "./LanguageSwitcher";

export function SettingsPanel() {
  const { locale, t } = useI18n();
  const { signOut, userEmail } = usePlantStore();
  const [isPushSupported, setIsPushSupported] = useState(true);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | "unsupported">("default");
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [pushState, setPushState] = useState<PushReminderState>("not_requested");
  const [preferredTime, setPreferredTime] = useState("09:00");
  const [quietHoursStart, setQuietHoursStart] = useState("22:00");
  const [quietHoursEnd, setQuietHoursEnd] = useState("08:00");
  const [notificationMessage, setNotificationMessage] = useState<string | null>(null);
  const [isNotificationSaving, setIsNotificationSaving] = useState(false);
  const [pushDiagnostics, setPushDiagnostics] = useState<PushDiagnostics | null>(null);
  const [isPasswordFormOpen, setIsPasswordFormOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isPasswordSaving, setIsPasswordSaving] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);

  const isPermissionDenied = notificationPermission === "denied";
  const isInstallRequired = pushState === "requires_install";
  const isUnsupported = pushState === "unsupported";
  const showPushDiagnostics = process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_SHOW_PUSH_DIAGNOSTICS === "true";
  const ru = locale === "ru";
  const [loaded,setLoaded] = useState(false);
  const [partial,setPartial] = useState(false);
  const [deviceReady,setDeviceReady] = useState(false);
  const blocked = isUnsupported || !isPushSupported || isInstallRequired || isPermissionDenied;
  const refreshNotificationSupport = async () => {
    const prefs = await accountReminderSettings();
    setNotificationsEnabled(prefs.enabled);
    setPartial(prefs.partial);
    setPreferredTime(prefs.time);
    setQuietHoursStart(prefs.start);
    setQuietHoursEnd(prefs.end);
    try {
      const support = await getNotificationSupport();
      setIsPushSupported(support.supported || support.state === "requires_install");
      setNotificationPermission(support.permission);
      setDeviceReady(support.subscribed);
      setPushState(support.state);
      if (showPushDiagnostics) setPushDiagnostics(await collectPushDiagnostics());
    } finally { setLoaded(true); }
  };

  useEffect(() => {
    void refreshNotificationSupport().catch(()=>setNotificationMessage(t("notifications.failedMessage")));
  }, []);

  useEffect(() => {
    if (notificationMessage !== t("notifications.testSent")) {
      return;
    }
    const timeoutId = window.setTimeout(() => setNotificationMessage(null), 3500);
    return () => window.clearTimeout(timeoutId);
  }, [notificationMessage, t]);

  const notificationErrorMessage = (error: unknown) => {
    if (error instanceof PushSetupError) {
      const key = {
        open_installed_pwa: "notifications.error.openInstalled",
        notifications_not_supported: "notifications.error.unsupported",
        service_worker_failed: "notifications.error.serviceWorker",
        vapid_public_key_missing: "notifications.error.publicKey",
        notification_permission_denied: "notifications.error.permissionDenied",
        push_subscription_failed: "notifications.error.pushSubscribe",
        subscription_save_failed: "notifications.error.subscriptionSave",
        test_notification_failed: "notifications.error.testFailed"
      }[error.code] as Parameters<typeof t>[0];
      return t(key);
    }
    return t("notifications.failedMessage");
  };

  const enableNotifications = async () => {
    if (isNotificationSaving) return;
    setIsNotificationSaving(true);
    setNotificationMessage(null);
    setPushState("requesting");
    try {
      setPushDiagnostics(await collectPushDiagnostics("button_click"));
      await subscribeToCarePush(locale, setPushDiagnostics);
      setPushDiagnostics(await collectPushDiagnostics("save_preferences"));
      await saveCareNotificationSettings({ preferredTime, quietHoursStart, quietHoursEnd, locale });
      await refreshNotificationSupport();
      setNotificationMessage(t("notifications.enabledMessage"));
    } catch (error) {
      const safeError = {
        errorName: error instanceof Error ? error.name : "UnknownError",
        errorMessage: error instanceof Error ? error.message : "Unknown error",
        latestApiStatus: error instanceof PushSetupError ? error.apiStatus : pushDiagnostics?.latestApiStatus,
        currentStep: error instanceof PushSetupError ? error.step : pushDiagnostics?.currentStep ?? "idle"
      };
      console.info("push_subscription_failed", safeError);
      setPushDiagnostics((current) => current ? { ...current, ...safeError } : null);
      setPushState(error instanceof PushSetupError && error.code === "open_installed_pwa" ? "requires_install" : error instanceof PushSetupError && error.code === "notification_permission_denied" ? "denied" : "error");
      setNotificationMessage(notificationErrorMessage(error));
    } finally {
      setIsNotificationSaving(false);
    }
  };

  const changeScope = async (enabled: boolean) => {
    if (isNotificationSaving) return;
    setIsNotificationSaving(true);
    setNotificationMessage(null);
    try {
      await accountReminderSettings(enabled);
      await refreshNotificationSupport();
      setNotificationMessage(t(enabled ? "notifications.enabledMessage" : "notifications.disabledMessage"));
    } catch (error) {
      console.info("push_unsubscribe_failed", { message: error instanceof Error ? error.message : "Unknown error" });
      setNotificationMessage(t("notifications.failedMessage"));
    } finally {
      setIsNotificationSaving(false);
    }
  };

  const saveNotificationSettings = async () => {
    if (isNotificationSaving) return;
    setIsNotificationSaving(true);
    setNotificationMessage(null);
    try {
      await saveCareNotificationSettings({ preferredTime, quietHoursStart, quietHoursEnd, locale });
      setNotificationMessage(t("notifications.savedMessage"));
    } catch (error) {
      console.info("push_settings_failed", { message: error instanceof Error ? error.message : "Unknown error" });
      setNotificationMessage(t("notifications.failedMessage"));
    } finally {
      setIsNotificationSaving(false);
    }
  };

  const sendTest = async () => {
    if (isNotificationSaving) return;
    setIsNotificationSaving(true);
    setNotificationMessage(null);
    try {
      await sendTestCareNotification(locale);
      setNotificationMessage(t("notifications.testSent"));
    } catch (error) {
      console.info("push_test_failed", {
        message: error instanceof Error ? error.message : "Unknown error",
        status: error instanceof PushSetupError ? error.apiStatus : undefined
      });
      setNotificationMessage(notificationErrorMessage(error));
    } finally {
      setIsNotificationSaving(false);
    }
  };


  const savePassword = async () => {
    if (isPasswordSaving) return;
    setPasswordMessage(null);
    if (newPassword.length < 8) {
      setPasswordMessage(t("auth.passwordTooShort"));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMessage(t("auth.passwordMismatch"));
      return;
    }
    if (!supabase) {
      setPasswordMessage(t("auth.notConfigured"));
      return;
    }

    setIsPasswordSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        throw error;
      }
      setNewPassword("");
      setConfirmPassword("");
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      setPasswordMessage(t("auth.passwordUpdated"));
    } catch (error) {
      console.info("password_update_failed", {
        message: error instanceof Error ? error.message : "Unknown error"
      });
      setPasswordMessage(t("auth.passwordUpdateFailed"));
    } finally {
      setIsPasswordSaving(false);
    }
  };

  const timeRow = (label: string, value: string, setValue: (time: string) => void) => (
    <label className="flex min-h-[52px] items-center justify-between gap-2 rounded-[18px] bg-white/90 px-3 py-1 text-[15px] font-bold leading-[22px]">
      <span className="min-w-0">{label}</span>
      <span className="relative flex h-11 w-[82px] shrink-0 items-center justify-end text-base font-extrabold tabular-nums text-[#2d774f] focus-within:w-[132px]">
        <input type="time" value={value} onChange={event=>setValue(event.target.value)} onBlur={()=>void saveNotificationSettings()}
          className="peer absolute inset-0 h-full cursor-pointer bg-transparent text-right opacity-0 focus:opacity-100" />
        <span aria-hidden="true" className="pointer-events-none inline-flex items-center gap-2 peer-focus:invisible">
          {value.slice(0, 5) || "--:--"}
          <Clock size={16} className="text-ink" />
        </span>
      </span>
    </label>
  );

  return (
    <main className="mx-auto min-h-screen w-full max-w-[430px] bg-cream px-5 pb-10 pt-12">
      <div className="mb-7 flex items-center justify-between">
        <Link
          href="/"
          aria-label={t("settings.back")}
          className="flex size-11 items-center justify-center rounded-[15px] bg-white/85 text-[#7d776b] shadow-[0_1px_8px_rgba(0,0,0,0.07)]"
        >
          <ArrowLeft aria-hidden="true" size={20} />
        </Link>
        <h1 className="font-rounded text-[30px] font-black leading-none text-ink">{t("settings.title")}</h1>
        <div aria-hidden="true" className="size-11" />
      </div>

      <section className="rounded-[28px] bg-[#fffaf3] p-4 shadow-soft">
        <h2 className="mb-3 px-1 font-rounded text-xl font-extrabold text-ink">{t("settings.language")}</h2>
        <LanguageSwitcher />
      </section>

      <section className="mt-4 rounded-[28px] bg-[#fffaf3] p-4 shadow-soft">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#f1eadf] text-[#7d776b]">
            <UserRound aria-hidden="true" size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-rounded text-xl font-extrabold text-ink">{t("settings.account")}</h2>
            <p className="mt-1 truncate text-sm font-bold leading-5 text-[#7a7166]">{userEmail ?? t("auth.emailAccount")}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void signOut()}
          className="mt-4 min-h-12 w-full rounded-[18px] bg-white/75 px-4 text-sm font-extrabold text-[#7d776b]"
        >
          {t("auth.logout")}
        </button>
        <button
          type="button"
          onClick={() => {
            setIsPasswordFormOpen((current) => !current);
            setPasswordMessage(null);
          }}
          className="mt-2 min-h-12 w-full rounded-[18px] bg-[#ddf2dc] px-4 text-sm font-extrabold text-[#2d7a4f]"
        >
          {t("auth.setPassword")}
        </button>
        {isPasswordFormOpen ? (
          <div className="mt-3 rounded-[22px] bg-white/70 p-3">
            <AuthInput
              label={t("auth.newPassword")}
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={setNewPassword}
              disabled={isPasswordSaving}
              isPasswordVisible={showNewPassword}
              onTogglePassword={() => setShowNewPassword((current) => !current)}
              showPasswordLabel={t("auth.showPassword")}
              hidePasswordLabel={t("auth.hidePassword")}
            />
            <div className="mt-3">
              <AuthInput
                label={t("auth.confirmPassword")}
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={setConfirmPassword}
                disabled={isPasswordSaving}
                isPasswordVisible={showConfirmPassword}
                onTogglePassword={() => setShowConfirmPassword((current) => !current)}
                showPasswordLabel={t("auth.showPassword")}
                hidePasswordLabel={t("auth.hidePassword")}
              />
            </div>
            <button
              type="button"
              onClick={() => void savePassword()}
              disabled={isPasswordSaving}
              className="mt-3 min-h-11 w-full rounded-[16px] bg-[#2d7a4f] px-4 text-sm font-extrabold text-white disabled:opacity-60"
            >
              {isPasswordSaving ? t("auth.passwordSaving") : t("auth.savePassword")}
            </button>
            {passwordMessage ? <p className="mt-3 text-sm font-bold leading-5 text-[#6f675c]">{passwordMessage}</p> : null}
          </div>
        ) : null}
      </section>

      <HomeRoomSettings />

      <section className="mt-6">
        <h2 className="mb-3 font-rounded text-[28px] font-black text-ink">{ru ? "Уведомления" : "Notifications"}</h2>
        <div className="rounded-[28px] bg-[#fff9f1] p-[18px] shadow-soft">
          <div className="flex items-center justify-between gap-3">
            <h3 id="account-care-label" className="font-rounded text-xl font-black text-ink">{ru ? "Для всех растений" : "For all plants"}</h3>
            {loaded ? <button type="button" role="switch" aria-labelledby="account-care-label"
              aria-checked={notificationsEnabled && !partial}
              disabled={isNotificationSaving || (!notificationsEnabled && blocked)}
              onClick={() => void (partial ? changeScope(true) : notificationsEnabled ? changeScope(false) : enableNotifications())}
              className="flex min-h-11 min-w-14 items-center justify-end disabled:opacity-60">
              <span className={`block h-8 w-[54px] rounded-full p-[3px] ${notificationsEnabled && !partial ? "bg-[#6ba86b]" : "bg-[#c8c7c2]"}`}>
                <span className={`block size-[26px] rounded-full bg-white shadow-sm transition-transform ${notificationsEnabled && !partial ? "translate-x-[22px]" : ""}`} />
              </span>
            </button> : <span aria-live="polite">…</span>}
          </div>
          <p className="mt-3 text-base leading-6 text-[#514f49]">{ru ? "Напоминать о проверке почвы и новых фото для всех растений, в том числе добавленных позже." : "Get soil and photo reminders for all plants, including those you add later."}</p>
          {partial && <div className="mt-3 rounded-[18px] bg-[#fff1d6] p-3 text-sm font-bold text-[#705736]">
            {ru ? "Сейчас напоминания включены для отдельных растений. Включи переключатель, чтобы получать их для всех." : "Only selected plants have reminders. Turn on the switch to include all plants."}
            <button type="button" disabled={isNotificationSaving} onClick={()=>void changeScope(false)} className="mt-2 block min-h-11 font-extrabold text-[#286946]">{ru?"Отключить все уведомления":"Disable all reminders"}</button>
          </div>}
          {loaded && blocked && <p className="mt-3 text-sm font-bold text-[#7a7166]">
            {isInstallRequired ? t("notifications.requiresInstallBody") : isPermissionDenied ? t("notifications.deniedAction") : t("notifications.unsupported")}
          </p>}
          {loaded && notificationsEnabled && !partial && !deviceReady && !blocked && <button type="button" disabled={isNotificationSaving} className="mt-3 min-h-11 font-extrabold text-[#2d7a4f]" onClick={()=>void enableNotifications()}>
            {ru?"Разрешить на этом устройстве":"Allow on this device"}
          </button>}
        </div>
        {loaded && notificationsEnabled && <>
          <div className="mt-4 rounded-[28px] bg-[#fff9f1] p-4 shadow-soft">
            {timeRow(ru ? "Время напоминания" : "Reminder time", preferredTime, setPreferredTime)}
            <fieldset className="mt-5 min-w-0">
              <legend className="mb-3 font-rounded text-xl font-extrabold leading-[26px] text-ink">
                {ru ? "Не беспокоить" : "Do not disturb"}
              </legend>
              <div className="grid gap-2">
                {timeRow(ru ? "Начало" : "Start", quietHoursStart, setQuietHoursStart)}
                {timeRow(ru ? "Конец" : "End", quietHoursEnd, setQuietHoursEnd)}
              </div>
            </fieldset>
          </div>
          {deviceReady && <button type="button" onClick={()=>void sendTest()} disabled={isNotificationSaving}
            className="mt-4 min-h-[52px] w-full rounded-[20px] bg-[#dff2de] px-4 text-[15px] font-extrabold text-[#2d774f]">
            {ru?"Отправить тестовое уведомление":"Send a test notification"}
          </button>}
        </>}
        <p className="mx-4 mt-4 text-[15px] leading-[22px] text-[#66675e]">{ru?"Все задачи и даты проверок останутся в приложении, даже если отключить уведомления.":"Tasks and check dates remain in the app even if you turn off notifications."}</p>
        <div aria-live="polite">
          {notificationMessage && <p className="mt-3 text-sm font-bold">{notificationMessage}</p>}
            {showPushDiagnostics && pushDiagnostics ? (
              <div className="rounded-[20px] bg-white/70 p-3 text-left">
                <p className="text-xs font-extrabold uppercase tracking-[0.08em] text-[#9a9286]">{t("notifications.diagnostics")}</p>
                <dl className="mt-2 grid grid-cols-[1.2fr_1fr] gap-x-3 gap-y-1 text-[11px] font-bold leading-4 text-[#6f675c]">
                  <dt>isStandalone</dt>
                  <dd>{String(pushDiagnostics.isStandalone)}</dd>
                  <dt>isLikelyIos</dt>
                  <dd>{String(pushDiagnostics.isLikelyIos)}</dd>
                  <dt>isSecureContext</dt>
                  <dd>{String(pushDiagnostics.isSecureContext)}</dd>
                  <dt>serviceWorkerSupported</dt>
                  <dd>{String(pushDiagnostics.serviceWorkerSupported)}</dd>
                  <dt>serviceWorkerState</dt>
                  <dd>{pushDiagnostics.serviceWorkerState}</dd>
                  <dt>serviceWorkerReady</dt>
                  <dd>{String(pushDiagnostics.serviceWorkerReady)}</dd>
                  <dt>notificationApiSupported</dt>
                  <dd>{String(pushDiagnostics.notificationApiSupported)}</dd>
                  <dt>Notification.permission</dt>
                  <dd>{pushDiagnostics.notificationPermission}</dd>
                  <dt>pushManagerSupported</dt>
                  <dd>{String(pushDiagnostics.pushManagerSupported)}</dd>
                  <dt>vapidPublicKeyPresent</dt>
                  <dd>{String(pushDiagnostics.vapidPublicKeyPresent)}</dd>
                  <dt>browserSubscriptionExists</dt>
                  <dd>{String(pushDiagnostics.browserSubscriptionExists)}</dd>
                  <dt>subscriptionPersisted</dt>
                  <dd>{String(pushDiagnostics.subscriptionPersisted)}</dd>
                  <dt>careNotificationsEnabled</dt>
                  <dd>{String(pushDiagnostics.careNotificationsEnabled)}</dd>
                  <dt>reminderState</dt>
                  <dd>{pushDiagnostics.reminderState}</dd>
                  <dt>missingConfig</dt>
                  <dd className="break-words">{pushDiagnostics.missingConfig.join(", ") || "-"}</dd>
                  <dt>currentStep</dt>
                  <dd>{pushDiagnostics.currentStep}</dd>
                  <dt>errorName</dt>
                  <dd>{pushDiagnostics.errorName ?? "-"}</dd>
                  <dt>errorMessage</dt>
                  <dd className="break-words">{pushDiagnostics.errorMessage ?? "-"}</dd>
                  <dt>latestApiStatus</dt>
                  <dd>{pushDiagnostics.latestApiStatus ?? "-"}</dd>
                </dl>
              </div>
            ) : null}
          </div>

      </section>
    </main>
  );
}
