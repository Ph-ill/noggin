const hasLaunchData = /(?:^|[?&])tgWebAppData=/.test(location.hash.slice(1));
export const inTelegram = !!window.TelegramWebviewProxy || hasLaunchData;
export let telegram;

export async function initTelegram() {
  if (!inTelegram) return;
  try {
    // The SDK reads the launch fragment before Noggin takes over hash routing.
    if (!window.Telegram?.WebApp)
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "/telegram-web-app.js";
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
    const app = window.Telegram.WebApp;
    const layout = () => {
      const style = document.documentElement.style;
      if (app.viewportStableHeight > 0)
        style.setProperty(
          "--tg-viewport-stable-height",
          app.viewportStableHeight + "px",
        );
      for (const side of ["top", "bottom", "left", "right"]) {
        const safe = app.safeAreaInset?.[side] || 0;
        const content = app.contentSafeAreaInset?.[side] || 0;
        style.setProperty("--telegram-" + side, safe + content + "px");
      }
    };
    document.documentElement.dataset.telegram = "";
    layout();
    for (const event of [
      "safeAreaChanged",
      "contentSafeAreaChanged",
      "viewportChanged",
    ])
      app.onEvent?.(event, layout);
    app.ready();
    app.expand();
    telegram = app;
  } catch {
    // Stay in the Mini App sign-in flow even if the SDK fails to load.
  } finally {
    if (hasLaunchData) history.replaceState(null, "", "/");
  }
}

export function applyPalette(params) {
  const style = document.documentElement.style;
  const colors = {
    bg: params?.secondary_bg_color || params?.bg_color,
    panel: params?.section_bg_color || params?.bg_color,
    ink: params?.text_color,
    primary: params?.link_color || params?.button_color,
    button: params?.button_color,
    on: params?.button_text_color,
    hint: params?.hint_color,
  };
  for (const [name, color] of Object.entries(colors)) {
    if (/^#[a-f\d]{6}$/i.test(color)) style.setProperty("--" + name, color);
    else style.removeProperty("--" + name);
  }
  document.documentElement.toggleAttribute("data-telegram-colors", !!params);
}

export function haptic(success = false) {
  try {
    if (!telegram?.HapticFeedback)
      return navigator.vibrate?.(success ? [25, 35, 50] : 16);
    if (success) telegram?.HapticFeedback?.notificationOccurred("success");
    else telegram?.HapticFeedback?.selectionChanged();
  } catch {
    // A bridge failure must not turn a successful save into a retry.
  }
}
